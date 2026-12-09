import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listSlides } from "./slides.js";
import { MAX_LEVEL, anchorFromSelection, listEntries, withEntryOrder, withToc } from "./toc.js";

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;

// Mục nào đang được xem: mục chứa tâm khung nhìn (chọn mục nhỏ nhất), không thì mục lộ ra nhiều nhất.
function activeEntry(entries, s, inset) {
  const z = s.zoom.value;
  const vx1 = -s.scrollX;
  const vy1 = -s.scrollY;
  const vx2 = vx1 + Math.max(s.width - inset, 1) / z;
  const vy2 = vy1 + s.height / z;
  const cx = (vx1 + vx2) / 2;
  const cy = (vy1 + vy2) / 2;
  let best = null;
  let bestScore = 0;
  for (const e of entries) {
    const [x1, y1, x2, y2] = e.bounds;
    const w = Math.max(0, Math.min(x2, vx2) - Math.max(x1, vx1));
    const h = Math.max(0, Math.min(y2, vy2) - Math.max(y1, vy1));
    if (!w || !h) continue;
    const area = Math.max((x2 - x1) * (y2 - y1), 1);
    const contains = cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
    // Chứa tâm luôn thắng; giữa các mục chứa tâm, mục nhỏ hơn (cụ thể hơn) thắng.
    const score = contains
      ? 2 + 1 / (1 + area)
      : (w * h) / Math.min(area, (vx2 - vx1) * (vy2 - vy1)) - Math.hypot(cx - (x1 + x2) / 2, cy - (y1 + y2) / 2) * 1e-9;
    if (score > bestScore) {
      bestScore = score;
      best = e.id;
    }
  }
  return best;
}

// Bay khung nhìn tới một mục: xa thì lùi ra một chút giữa đường rồi tiến vào, như bản đồ.
// Khung (slide) thì vừa khít màn hình; tiêu đề thì giữ mức phóng, đặt gần mép trên như Word.
// inset: phần bên phải bị bảng mục lục che, không tính là chỗ trống để đặt mục vào.
function flyTo(xapi, entry, inset, done) {
  const s = xapi.getAppState();
  const W = s.width;
  const Wv = Math.max(W - inset, W * 0.4);
  const H = s.height;
  const [x1, y1, x2, y2] = entry.bounds;
  const bw = Math.max(x2 - x1, 1);
  const bh = Math.max(y2 - y1, 1);
  const fit = Math.min((Wv * 0.85) / bw, (H * 0.8) / bh);
  const z0 = s.zoom.value;
  // Đang xem thu nhỏ quá thì phóng về 100% cho đọc được chữ, không thì giữ mức phóng đang dùng.
  let z1 = entry.frame ? fit : Math.min(z0 < 0.75 ? 1 : z0, fit);
  z1 = Math.min(Math.max(z1, MIN_ZOOM), MAX_ZOOM);
  const top = entry.frame || bh * z1 > H * 0.6 ? (H - bh * z1) / 2 : H * 0.18;
  // Điểm của bản vẽ nằm ở giữa màn hình, trước và sau.
  const c0 = { x: W / (2 * z0) - s.scrollX, y: H / (2 * z0) - s.scrollY };
  const c1 = { x: (x1 + x2) / 2 + (W - Wv) / (2 * z1), y: y1 - top / z1 + H / (2 * z1) };
  const set = (c, z) =>
    xapi.updateScene({
      appState: { zoom: { value: z }, scrollX: W / (2 * z) - c.x, scrollY: H / (2 * z) - c.y },
      captureUpdate: CaptureUpdateAction.NEVER,
    });

  // Khoảng cách tính theo số màn hình, đo ở mức phóng nhỏ hơn.
  const dist = (Math.hypot(c1.x - c0.x, c1.y - c0.y) * Math.min(z0, z1)) / Math.max(W, H);
  if (reducedMotion() || document.hidden || dist < 0.002) {
    set(c1, z1);
    done();
    return () => {};
  }
  const dip = Math.min(dist * 0.5, 1.6);
  const duration = Math.min(380 + dist * 140, 950);
  const start = performance.now();
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(frame);
    clearTimeout(guard);
    set(c1, z1);
    done();
  };
  let frame = requestAnimationFrame(function step(now) {
    const t = Math.min((now - start) / duration, 1);
    if (t >= 1) return finish();
    const k = ease(t);
    const z = (z0 * (z1 / z0) ** k) / (1 + dip * Math.sin(Math.PI * k));
    set({ x: c0.x + (c1.x - c0.x) * k, y: c0.y + (c1.y - c0.y) * k }, Math.max(z, MIN_ZOOM));
    frame = requestAnimationFrame(step);
  });
  // Trình duyệt ngừng vẽ khung hình (tab bị ẩn giữa chừng): vẫn tới nơi đúng hẹn.
  const guard = setTimeout(finish, duration + 250);
  return () => {
    finished = true;
    cancelAnimationFrame(frame);
    clearTimeout(guard);
  };
}

// Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) ngoài khung vẽ: bấm hộ nút Undo / Redo của Excalidraw, vì nó chỉ
// nghe phím khi con trỏ nằm trong khung vẽ. Trả về true nếu đã xử lý.
function undoRedo(e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.tagName === "INPUT") return false;
  const key = e.key.toLowerCase();
  const which = key === "y" || (key === "z" && e.shiftKey) ? "Redo" : key === "z" ? "Undo" : null;
  if (!which) return false;
  e.preventDefault();
  document.querySelector(`.excalidraw button[aria-label="${which}"]`)?.click();
  return true;
}

// Một mục cùng các mục con của nó: [đầu, cuối) trong danh sách.
const blockOf = (entries, i) => {
  let end = i + 1;
  while (end < entries.length && entries[end].level > entries[i].level) end++;
  return [i, end];
};

function ListIcon() {
  return (
    <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">
      <rect
        x="6"
        y="8"
        width="36"
        height="32"
        rx="6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        opacity="0.35"
      />
      <path d="M13 17h10M17 24h14M17 31h11" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="13" cy="24" r="1.6" fill="currentColor" />
      <circle cx="13" cy="31" r="1.6" fill="currentColor" />
    </svg>
  );
}

// Mục lục ở mép phải bản vẽ: thêm hình đang chọn, chia cấp, đánh số, bấm để bay tới.
export default function ContentsPanel({ xapi, onClose, onError }) {
  const [entries, setEntries] = useState(() => listEntries(xapi.getSceneElements()));
  const [active, setActive] = useState(null);
  const [pick, setPick] = useState(null);
  const [freeFrames, setFreeFrames] = useState([]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [drag, setDrag] = useState(null);
  const [drop, setDrop] = useState(null); // { i, after }
  const [pulse, setPulse] = useState(null);
  const [fresh, setFresh] = useState(null);
  // Màn hình hẹp (điện thoại): bảng che gần hết bản vẽ, nên bấm một mục thì bảng trượt đi
  // cho thấy chỗ vừa tới, rồi tự đóng.
  const [away, setAway] = useState(false);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const listRef = useRef(null);
  const panelRef = useRef(null);
  const stopFly = useRef(() => {});
  // Vừa bấm một mục thì mục đó là mục đang xem, cho tới khi người dùng tự kéo khung nhìn.
  const pinned = useRef({ id: null, until: Infinity });

  // Bề ngang khung vẽ bị bảng này che ở bên phải.
  const insetOf = (s) => {
    const r = panelRef.current?.getBoundingClientRect();
    return r ? Math.max(0, s.offsetLeft + s.width - r.left + 12) : 0;
  };

  // Theo dõi bản vẽ và khung nhìn, gom các lần đổi trong một khung hình làm một.
  useEffect(() => {
    let raf = 0;
    let sig = "";
    const read = () => {
      raf = 0;
      const elements = xapi.getSceneElements();
      const s = xapi.getAppState();
      const list = listEntries(elements);
      const next = list
        .map((e) => [e.id, e.title, e.level, e.number, e.hasChildren, e.bounds.map(Math.round)].join())
        .join("|");
      if (next !== sig) {
        sig = next;
        setEntries(list);
      }
      const pin = pinned.current;
      setActive(pin.id && list.some((e) => e.id === pin.id) ? pin.id : activeEntry(list, s, insetOf(s)));
      const p = anchorFromSelection(elements, s);
      setPick((old) => (old?.anchor.id === p?.anchor.id && old?.existing === p?.existing ? old : p));
      const marked = new Set(list.map((e) => e.id));
      const frames = listSlides(elements).filter((f) => f.frame && !marked.has(f.id));
      setFreeFrames((old) => (old.map((f) => f.id).join() === frames.map((f) => f.id).join() ? old : frames));
    };
    const later = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    const scrolled = () => {
      if (performance.now() > pinned.current.until) pinned.current = { id: null, until: Infinity };
      later();
    };
    read();
    const offChange = xapi.onChange(later);
    const offScroll = xapi.onScrollChange(scrolled);
    return () => {
      cancelAnimationFrame(raf);
      stopFly.current();
      offChange();
      offScroll();
    };
  }, [xapi]);

  // Bấm một nút trong bảng mà nút đó tắt đi (như ‹ khi đã ở cấp 1) thì con trỏ rơi ra ngoài trang;
  // Ctrl+Z lúc đó vẫn phải hoàn tác được việc vừa làm.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target === document.body) undoRedo(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!pulse) return;
    const t = setTimeout(() => {
      setPulse(null);
      if (away) onClose();
    }, 1400);
    return () => clearTimeout(t);
  }, [pulse, away, onClose]);

  useEffect(() => {
    if (!fresh) return;
    listRef.current
      ?.querySelector(`[data-id="${CSS.escape(fresh)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFresh(null), 1200);
    return () => clearTimeout(t);
  }, [fresh]);

  const update = (elements) => xapi.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });

  // Ghi lại thứ tự và cấp của mọi mục (cấp ghi đúng như đang hiện, để file khớp với màn hình).
  const save = (list, levels = {}) => {
    const patch = {};
    for (const e of list) patch[e.id] = { level: levels[e.id] ?? e.level };
    update(
      withEntryOrder(
        xapi.getSceneElementsIncludingDeleted(),
        list.map((e) => e.id),
        patch,
      ),
    );
  };

  const jump = useCallback(
    (entry) => {
      stopFly.current();
      setPulse(null);
      pinned.current = { id: entry.id, until: Infinity };
      setActive(entry.id);
      const narrow = window.innerWidth < 640;
      setAway(narrow);
      stopFly.current = flyTo(xapi, entry, narrow ? 0 : insetOf(xapi.getAppState()), () => {
        pinned.current = { id: entry.id, until: performance.now() + 200 };
        const s = xapi.getAppState();
        const z = s.zoom.value;
        const [x1, y1, x2, y2] = entry.bounds;
        const pad = 8;
        setPulse({
          id: `${entry.id}-${Date.now()}`,
          left: s.offsetLeft + (x1 + s.scrollX) * z - pad,
          top: s.offsetTop + (y1 + s.scrollY) * z - pad,
          width: (x2 - x1) * z + pad * 2,
          height: (y2 - y1) * z + pad * 2,
        });
      });
    },
    [xapi],
  );

  const add = () => {
    if (!pick) return;
    if (pick.existing) {
      setFresh(pick.anchor.id);
      return;
    }
    const last = entries.at(-1);
    const level = pick.anchor.type === "frame" ? 1 : last?.level || 1;
    const toc = { level, order: entries.length, ...(pick.span.length ? { span: pick.span } : {}) };
    try {
      update(withToc(xapi.getSceneElementsIncludingDeleted(), new Map([[pick.anchor.id, toc]])));
      setFresh(pick.anchor.id);
    } catch (err) {
      onError(err.message);
    }
  };

  const addFrames = () => {
    const changes = new Map(freeFrames.map((f, i) => [f.id, { level: 1, order: entries.length + i }]));
    update(withToc(xapi.getSceneElementsIncludingDeleted(), changes));
  };

  const remove = (entry) => update(withToc(xapi.getSceneElementsIncludingDeleted(), new Map([[entry.id, null]])));

  // Đổi cấp cả mục lẫn các mục con của nó.
  const shift = (i, by) => {
    const [a, b] = blockOf(entries, i);
    const block = entries.slice(a, b);
    if (by > 0 && (i === 0 || entries[i].level > entries[i - 1].level || block.some((e) => e.level >= MAX_LEVEL)))
      return;
    if (by < 0 && entries[i].level <= 1) return;
    const levels = Object.fromEntries(block.map((e) => [e.id, e.level + by]));
    save(entries, levels);
  };

  // Chuyển một mục (kèm mục con) tới khe gap (0..n, tính trên danh sách cũ).
  const moveTo = (i, gap) => {
    const [a, b] = blockOf(entries, i);
    if (gap >= a && gap <= b) return;
    const block = entries.slice(a, b);
    const rest = [...entries.slice(0, a), ...entries.slice(b)];
    const at = gap > a ? gap - block.length : gap;
    rest.splice(at, 0, ...block);
    save(rest);
  };

  const moveUp = (i) => {
    // Lên trên mục liền trước cùng cấp hoặc cấp cao hơn.
    let j = i - 1;
    while (j > 0 && entries[j].level > entries[i].level) j--;
    if (j >= 0) moveTo(i, j);
  };
  const moveDown = (i) => {
    const [, b] = blockOf(entries, i);
    if (b >= entries.length) return;
    moveTo(i, blockOf(entries, b)[1]);
  };

  const rename = (entry, value) => {
    setEditing(null);
    const title = value.trim();
    if (title === entry.title && entry.custom) return;
    if (!entry.custom && (!title || title === entry.title)) return;
    const el = xapi.getSceneElements().find((e) => e.id === entry.id);
    const { title: _t, ...toc } = el?.customData?.toc || {};
    update(withToc(xapi.getSceneElementsIncludingDeleted(), new Map([[entry.id, title ? { ...toc, title } : toc]])));
  };

  const toggle = (id) =>
    setCollapsed((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const parentOf = new Map(entries.map((e) => [e.id, e.parent]));
  const hidden = (e) => {
    for (let p = e.parent; p; p = parentOf.get(p)) if (collapsed.has(p)) return true;
    return false;
  };
  // Mục đang xem nằm trong mục đang thu gọn thì tô mục cha.
  let shownActive = active;
  for (let p = active && parentOf.get(active); p; p = parentOf.get(p)) if (collapsed.has(p)) shownActive = p;

  const focusRow = (id) => listRef.current?.querySelector(`[data-id="${CSS.escape(id)}"] .toc-link`)?.focus();

  const onRowKey = (e, i) => {
    const entry = entries[i];
    const visible = entries.filter((x) => !hidden(x));
    const v = visible.indexOf(entry);
    if (e.altKey && e.key === "ArrowUp") moveUp(i);
    else if (e.altKey && e.key === "ArrowDown") moveDown(i);
    else if (e.altKey && e.key === "ArrowRight") shift(i, 1);
    else if (e.altKey && e.key === "ArrowLeft") shift(i, -1);
    else if (e.key === "ArrowUp" && v > 0) focusRow(visible[v - 1].id);
    else if (e.key === "ArrowDown" && v < visible.length - 1) focusRow(visible[v + 1].id);
    else if (e.key === "F2") setEditing(entry.id);
    else if (e.key === "Delete") remove(entry);
    else return;
    e.preventDefault();
  };

  const addLabel = pick?.existing ? "Show in contents" : "Add selection";

  return (
    <section
      ref={panelRef}
      className={`slides-panel contents-panel ${away ? "away" : ""}`}
      aria-label="Contents"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      // Phím gõ trong bảng không lọt xuống bản vẽ (chữ R sẽ chọn công cụ hình chữ nhật), trừ
      // Ctrl+Z / Ctrl+Y để hoàn tác ngay việc vừa làm trong mục lục.
      onKeyDown={(e) => {
        e.stopPropagation();
        undoRedo(e);
      }}
    >
      <header>
        <strong>
          Contents
          {entries.length > 0 && <span className="toc-count">{entries.length}</span>}
        </strong>
        <button className="icon" onClick={onClose} title="Close" aria-label="Close the contents">
          ✕
        </button>
      </header>
      <div className="slides-actions">
        <button
          className="primary"
          disabled={!pick}
          onClick={add}
          title={
            pick
              ? "Add the selected shape, text, group or frame as a section"
              : "Select a heading, shape, group or frame on the drawing first"
          }
        >
          {pick?.existing ? "↳ " : "+ "}
          {addLabel}
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="toc-empty">
          <ListIcon />
          <p>
            <strong>No sections yet.</strong> Select a heading, a group or a frame on the drawing and click{" "}
            <em>Add selection</em>. Then click a section here to fly to it.
          </p>
          {freeFrames.length > 0 && (
            <button onClick={addFrames}>
              Add {freeFrames.length === 1 ? "the frame" : `all ${freeFrames.length} frames`}
            </button>
          )}
        </div>
      ) : (
        <ol className="toc-list" ref={listRef} role="tree" aria-label="Sections">
          {entries.map((entry, i) => {
            if (hidden(entry)) return null;
            const isOpen = !collapsed.has(entry.id);
            const cls = [
              "toc-row",
              `lvl-${entry.level}`,
              shownActive === entry.id ? "active" : "",
              fresh === entry.id ? "fresh" : "",
              drag === i ? "dragging" : "",
              drop?.i === i ? (drop.after ? "drop-after" : "drop-before") : "",
            ].join(" ");
            return (
              <li
                key={entry.id}
                data-id={entry.id}
                className={cls}
                style={{ "--lvl": entry.level - 1 }}
                role="treeitem"
                aria-level={entry.level}
                aria-expanded={entry.hasChildren ? isOpen : undefined}
                aria-current={shownActive === entry.id ? "location" : undefined}
                draggable={editing !== entry.id}
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-distit-toc", entry.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDrag(i);
                }}
                onDragOver={(e) => {
                  if (drag === null) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY > r.top + r.height / 2;
                  if (drop?.i !== i || drop?.after !== after) setDrop({ i, after });
                }}
                onDrop={(e) => {
                  if (drag === null) return;
                  e.preventDefault();
                  // Thả dưới một mục đang thu gọn thì xuống sau cả các mục con ẩn của nó.
                  const gap = drop?.after ? (isOpen ? i + 1 : blockOf(entries, i)[1]) : i;
                  moveTo(drag, gap);
                  setDrag(null);
                  setDrop(null);
                }}
                onDragEnd={() => {
                  setDrag(null);
                  setDrop(null);
                }}
              >
                {entry.hasChildren ? (
                  <button
                    className={`toc-twist ${isOpen ? "open" : ""}`}
                    onClick={() => toggle(entry.id)}
                    aria-label={isOpen ? `Collapse ${entry.title}` : `Expand ${entry.title}`}
                    tabIndex={-1}
                  >
                    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                      <path
                        d="M6 4l4 4-4 4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                ) : (
                  <span className="toc-twist" />
                )}
                {editing === entry.id ? (
                  <input
                    className="toc-edit"
                    defaultValue={entry.title}
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    // Esc thì bỏ, không lưu tên đang gõ dở.
                    onBlur={(e) => (e.target.dataset.cancel ? setEditing(null) : rename(entry, e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.target.blur();
                      if (e.key === "Escape") {
                        e.target.dataset.cancel = "1";
                        e.target.blur();
                      }
                    }}
                    aria-label="Section name (leave empty to use the text on the drawing)"
                  />
                ) : (
                  <button
                    className="toc-link"
                    onClick={() => jump(entry)}
                    onDoubleClick={() => setEditing(entry.id)}
                    onKeyDown={(e) => onRowKey(e, i)}
                    title={`${entry.title}\nClick to go there, double-click to rename, drag to move`}
                  >
                    <span className="toc-num">{entry.number}</span>
                    <span className="toc-title">{entry.title}</span>
                  </button>
                )}
                {editing !== entry.id && (
                  <span className="toc-tools">
                    <button
                      className="icon"
                      disabled={entry.level <= 1}
                      onClick={() => shift(i, -1)}
                      title="Raise one level (Alt+←)"
                      aria-label={`Raise ${entry.title} one level`}
                    >
                      ‹
                    </button>
                    <button
                      className="icon"
                      disabled={i === 0 || entry.level > entries[i - 1].level || entry.level >= MAX_LEVEL}
                      onClick={() => shift(i, 1)}
                      title="Lower one level, under the section above (Alt+→)"
                      aria-label={`Lower ${entry.title} one level`}
                    >
                      ›
                    </button>
                    <button
                      className="icon"
                      onClick={() => setEditing(entry.id)}
                      title="Rename (F2)"
                      aria-label={`Rename ${entry.title}`}
                    >
                      ✎
                    </button>
                    <button
                      className="icon danger"
                      onClick={() => remove(entry)}
                      title="Remove from the contents (the drawing stays)"
                      aria-label={`Remove ${entry.title} from the contents`}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {entries.length > 0 && (
        <footer className="toc-hint">
          {freeFrames.length > 0 && (
            <button className="toc-more" onClick={addFrames}>
              + Add {freeFrames.length === 1 ? "1 frame" : `${freeFrames.length} frames`} not in the contents
            </button>
          )}
          <span>Drag to reorder · ‹ › change level · names follow the text on the drawing</span>
        </footer>
      )}

      {pulse &&
        // Gắn thẳng vào trang: bảng có thể đang trượt đi (mờ và dịch), vòng sáng thì không.
        createPortal(
          <div
            key={pulse.id}
            className="toc-pulse"
            style={{ left: pulse.left, top: pulse.top, width: pulse.width, height: pulse.height }}
            aria-hidden="true"
          />,
          document.body,
        )}
    </section>
  );
}
