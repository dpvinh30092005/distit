import { CaptureUpdateAction, getSceneVersion } from "@excalidraw/excalidraw";
import { useEffect, useRef, useState } from "react";
import { addSlide, listSlides, renderSlide, withOrder, withoutSlide } from "./slides.js";

const THUMB = { maxWidth: 400, maxHeight: 400 };
const REDRAW_DELAY = 400;

const sceneOf = (xapi) => ({
  elements: xapi.getSceneElements(),
  appState: xapi.getAppState(),
  files: xapi.getFiles(),
});

// Bảng slide ở mép phải bản vẽ: thêm, xếp, trình chiếu, xuất file.
export default function SlidesPanel({ xapi, name, onPresent, onError, onClose }) {
  const [slides, setSlides] = useState(() => listSlides(xapi.getSceneElements()));
  const [thumbs, setThumbs] = useState({});
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [busy, setBusy] = useState("");
  const hasFrames = !!slides[0]?.frame;

  // Vẽ lại danh sách và ảnh nhỏ khi bản vẽ đổi, gom nhiều thay đổi liền nhau làm một.
  useEffect(() => {
    let run = 0;
    let timer;
    let seen = null;
    const redraw = async () => {
      const id = ++run;
      const scene = sceneOf(xapi);
      const list = listSlides(scene.elements);
      setSlides(list);
      const next = {};
      for (const s of list) {
        try {
          const canvas = await renderSlide(s, scene, THUMB);
          if (id !== run) return;
          next[s.id] = canvas.toDataURL("image/jpeg", 0.85);
        } catch {
          // Không vẽ được ảnh nhỏ thì chỉ hiện tên slide.
        }
        if (id !== run) return;
        setThumbs((old) => ({ ...old, ...next }));
      }
      setThumbs(next);
    };
    const check = () => {
      const now = [
        getSceneVersion(xapi.getSceneElements()),
        Object.keys(xapi.getFiles()).length,
        xapi.getAppState().viewBackgroundColor,
      ].join();
      if (now === seen) return;
      const first = seen === null;
      seen = now;
      clearTimeout(timer);
      timer = setTimeout(redraw, first ? 0 : REDRAW_DELAY);
    };
    check();
    const off = xapi.onChange(check);
    return () => {
      run++;
      clearTimeout(timer);
      off();
    };
  }, [xapi]);

  const update = (elements, appState) =>
    xapi.updateScene({ elements, appState, captureUpdate: CaptureUpdateAction.IMMEDIATELY });

  const add = () => {
    try {
      const { elements, id } = addSlide(xapi.getSceneElementsIncludingDeleted(), xapi.getAppState());
      update(elements, { selectedElementIds: { [id]: true }, selectedGroupIds: {} });
    } catch (err) {
      onError(err.message);
    }
  };

  const move = (from, to) => {
    if (from === to || to < 0 || to >= slides.length) return;
    const ids = slides.map((s) => s.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    update(withOrder(xapi.getSceneElementsIncludingDeleted(), ids));
  };

  const show = (slide) => {
    const all = xapi.getSceneElements();
    xapi.scrollToContent(slide.frame ? all.filter((e) => e.id === slide.id) : all, {
      fitToViewport: true,
      viewportZoomFactor: 0.8,
      animate: true,
    });
  };

  const exportAs = async (kind) => {
    setBusy("Preparing…");
    try {
      const mod = await import("./exportSlides.js");
      const scene = sceneOf(xapi);
      const run = kind === "pdf" ? mod.exportPDF : mod.exportPPTX;
      await run(listSlides(scene.elements), scene, name, (i, n) => setBusy(`Slide ${i} of ${n}…`));
    } catch (err) {
      onError(`Could not export: ${err.message}`);
    } finally {
      setBusy("");
    }
  };

  // Thả vào nửa trên hay nửa dưới của một slide để chen trước hay sau nó.
  const dropAt = useRef(0);

  return (
    <section
      className="slides-panel"
      aria-label="Slides"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <strong>Slides</strong>
        <button className="icon" onClick={onClose} title="Close" aria-label="Close the slides panel">
          ✕
        </button>
      </header>
      <div className="slides-actions">
        <button className="primary" disabled={!slides.length} onClick={() => onPresent(0)} title="Show the slides full screen">
          ▶ Present
        </button>
        <button onClick={add} title="Frame the selected shapes as a slide. With nothing selected, frame the middle of the view.">
          + Add slide
        </button>
      </div>
      {!hasFrames && (
        <p className="slides-hint">
          {slides.length
            ? "No slides yet, so the whole drawing counts as one. Select some shapes and click Add slide."
            : "This drawing is empty."}
        </p>
      )}
      <ol className="slides-list">
        {slides.map((s, i) => (
          <li
            key={s.id}
            className={over === i ? "drop" : ""}
            draggable={hasFrames}
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-distit-slide", s.id);
              e.dataTransfer.effectAllowed = "move";
              setDrag(i);
            }}
            onDragOver={(e) => {
              if (drag === null) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              const gap = e.clientY < r.top + r.height / 2 ? i : i + 1;
              dropAt.current = gap > drag ? gap - 1 : gap;
              setOver(i);
            }}
            onDrop={(e) => {
              if (drag === null) return;
              e.preventDefault();
              e.stopPropagation();
              move(drag, dropAt.current);
              setDrag(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
          >
            <button className="slide-thumb" onClick={() => show(s)} onDoubleClick={() => onPresent(i)} title="Click to show, double-click to present from here">
              {thumbs[s.id] ? <img src={thumbs[s.id]} alt="" draggable={false} /> : <span className="slide-blank" />}
            </button>
            <div className="slide-row">
              <span className="slide-name" title={s.name}>
                {hasFrames ? `${i + 1}. ` : ""}
                {s.name}
              </span>
              {hasFrames && (
                <>
                  <button className="icon" disabled={i === 0} onClick={() => move(i, i - 1)} title="Move up" aria-label={`Move ${s.name} up`}>
                    ↑
                  </button>
                  <button
                    className="icon"
                    disabled={i === slides.length - 1}
                    onClick={() => move(i, i + 1)}
                    title="Move down"
                    aria-label={`Move ${s.name} down`}
                  >
                    ↓
                  </button>
                  <button
                    className="icon danger"
                    onClick={() => update(withoutSlide(xapi.getSceneElementsIncludingDeleted(), s.id))}
                    title="Remove the slide frame (the shapes stay)"
                    aria-label={`Remove the frame of ${s.name}`}
                  >
                    ✕
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      <footer className="slides-actions">
        {busy ? (
          <span className="slides-busy" role="status">
            {busy}
          </span>
        ) : (
          <>
            <button disabled={!slides.length} onClick={() => exportAs("pdf")} title="Save the slides as a PDF">
              PDF
            </button>
            <button disabled={!slides.length} onClick={() => exportAs("pptx")} title="Save the slides for PowerPoint (each slide is a picture)">
              PowerPoint
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
