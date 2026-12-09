import { useEffect, useMemo, useRef, useState } from "react";
import { renderSlide, slideLinks } from "./slides.js";

const HIDE_AFTER = 2500;
const LASER_LIFE = 600;

// Trình chiếu toàn màn hình. scene là ảnh chụp bản vẽ lúc bắt đầu, nên không phụ thuộc khung nhìn.
export default function Presenter({ slides, scene, start, dark, onClose }) {
  const root = useRef(null);
  const stage = useRef(null);
  const laserCanvas = useRef(null);
  const trail = useRef([]);
  const cache = useRef(new Map());
  const [index, setIndex] = useState(start);
  const [size, setSize] = useState(null);
  const [barShown, setBarShown] = useState(true);
  const [laser, setLaser] = useState(false);
  const [blank, setBlank] = useState(false);
  const [failed, setFailed] = useState("");
  const slide = slides[index];
  const close = useRef(onClose);
  close.current = onClose;

  const go = (n) => {
    setBlank(false);
    setIndex((i) => Math.max(0, Math.min(slides.length - 1, typeof n === "function" ? n(i) : n)));
  };

  // Xin toàn màn hình; trình duyệt không cho thì chiếu phủ kín cửa sổ. Thoát toàn màn hình
  // (Esc, F11) là thoát trình chiếu.
  useEffect(() => {
    const el = root.current;
    let entered = false;
    el.focus();
    el.requestFullscreen?.().catch(() => {});
    const onFullscreen = () => {
      if (document.fullscreenElement === el) entered = true;
      else if (entered) close.current();
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const el = root.current;
    let last = "";
    const measure = () => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      if (`${next.width}x${next.height}` === last) return;
      last = `${next.width}x${next.height}`;
      cache.current.clear();
      setSize(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      // Không phím nào được lọt xuống bản vẽ bên dưới.
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const onButton = e.target.closest?.("button, a") && (e.key === " " || e.key === "Enter");
      const run = {
        ArrowRight: () => go((i) => i + 1),
        ArrowDown: () => go((i) => i + 1),
        PageDown: () => go((i) => i + 1),
        " ": () => go((i) => i + 1),
        Enter: () => go((i) => i + 1),
        ArrowLeft: () => go((i) => i - 1),
        ArrowUp: () => go((i) => i - 1),
        PageUp: () => go((i) => i - 1),
        Backspace: () => go((i) => i - 1),
        Home: () => go(0),
        End: () => go(slides.length - 1),
        l: () => setLaser((v) => !v),
        b: () => setBlank((v) => !v),
        Escape: () => close.current(),
      }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run || onButton) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides.length]);

  // Khung của slide trên màn hình.
  const box = useMemo(() => {
    if (!size?.width || !size.height) return null;
    const k = Math.min(size.width / slide.width, size.height / slide.height);
    return { width: Math.round(slide.width * k), height: Math.round(slide.height * k) };
  }, [size, slide]);

  // Vẽ slide đang chiếu, rồi vẽ sẵn slide kế bên để chuyển cho nhanh.
  useEffect(() => {
    if (!box) return;
    let live = true;
    const dpr = window.devicePixelRatio || 1;
    const draw = (i) => {
      const s = slides[i];
      if (!s) return null;
      if (!cache.current.has(i)) {
        const job = renderSlide(s, scene, { maxWidth: size.width * dpr, maxHeight: size.height * dpr, dark });
        cache.current.set(i, job);
        job.catch(() => cache.current.delete(i));
      }
      return cache.current.get(i);
    };
    (async () => {
      try {
        const canvas = await draw(index);
        if (!live) return;
        stage.current.replaceChildren(canvas);
        setFailed("");
        for (const i of [...cache.current.keys()]) if (Math.abs(i - index) > 2) cache.current.delete(i);
        await draw(index + 1);
        await draw(index - 1);
      } catch (err) {
        if (live) setFailed(err.message);
      }
    })();
    return () => {
      live = false;
    };
  }, [box, size, index, slides, scene, dark]);

  // Thanh nút tự ẩn khi chuột đứng yên.
  const hideTimer = useRef(null);
  const touched = useRef(false);
  const wake = () => {
    setBarShown(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setBarShown(false), HIDE_AFTER);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(hideTimer.current);
  }, []);

  // Bút laser: vệt đỏ theo chuột, mờ dần.
  useEffect(() => {
    if (!laser || !size) return;
    const canvas = laserCanvas.current;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#ff2d2d";
    ctx.fillStyle = "#ff2d2d";
    let frame;
    const paint = () => {
      const now = performance.now();
      const pts = trail.current;
      while (pts.length > 1 && now - pts[0].t > LASER_LIFE) pts.shift();
      ctx.clearRect(0, 0, size.width, size.height);
      for (let i = 1; i < pts.length; i++) {
        const left = Math.max(0, 1 - (now - pts[i].t) / LASER_LIFE);
        ctx.globalAlpha = left;
        ctx.lineWidth = 2 + 5 * left;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      const tip = pts.at(-1);
      if (tip) {
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(paint);
    };
    paint();
    return () => {
      cancelAnimationFrame(frame);
      trail.current = [];
    };
  }, [laser, size]);

  const links = useMemo(() => slideLinks(slide, scene.elements), [slide, scene]);
  const pct = (n) => `${n * 100}%`;

  const button = (label, text, onClick, extra = {}) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
        // Bấm xong trả bàn phím về slide, kẻo phím cách lại bấm nút này.
        root.current.focus();
      }}
      {...extra}
    >
      {text}
    </button>
  );

  return (
    <div
      ref={root}
      tabIndex={-1}
      className={`presenter ${laser ? "laser" : ""} ${barShown ? "" : "idle"}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Presentation, slide ${index + 1} of ${slides.length}`}
      style={{ background: dark ? "#121212" : scene.appState.viewBackgroundColor }}
      onPointerMove={(e) => {
        wake();
        if (laser) trail.current.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      }}
      // Màn hình cảm ứng không có chuột phải: chạm phần ba bên trái để lùi, chỗ khác để tới.
      onPointerDown={(e) => {
        touched.current = e.pointerType !== "mouse";
        wake();
      }}
      onClick={(e) => go((i) => (touched.current && e.clientX < window.innerWidth / 3 ? i - 1 : i + 1))}
      onContextMenu={(e) => {
        e.preventDefault();
        go((i) => i - 1);
      }}
    >
      {box && (
        <div className="presenter-slide" style={box}>
          <div ref={stage} className="presenter-stage" />
          {!blank &&
            links.map((l) => {
              const style = { left: pct(l.left), top: pct(l.top), width: pct(l.width), height: pct(l.height) };
              return l.embed ? (
                <iframe key={l.id} src={l.embed} style={style} title="Video" allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
              ) : (
                <a
                  key={l.id}
                  href={l.link}
                  style={style}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={l.link}
                  title={l.link}
                  onClick={(e) => e.stopPropagation()}
                />
              );
            })}
        </div>
      )}
      {failed && <p className="presenter-error">Could not draw this slide: {failed}</p>}
      {blank && <div className="presenter-blank" />}
      {laser && <canvas ref={laserCanvas} className="presenter-laser" />}
      <div className="presenter-bar" onClick={(e) => e.stopPropagation()}>
        {button("Previous slide (←)", "‹", () => go((i) => i - 1), { disabled: index === 0 })}
        <span>
          {index + 1} / {slides.length}
        </span>
        {button("Next slide (→)", "›", () => go((i) => i + 1), { disabled: index === slides.length - 1 })}
        {button("Laser pointer (L)", "Laser", () => setLaser((v) => !v), { "aria-pressed": laser })}
        {button("Black screen (B)", "Black", () => setBlank((v) => !v), { "aria-pressed": blank })}
        {button("End the presentation (Esc)", "End", () => onClose())}
      </div>
    </div>
  );
}
