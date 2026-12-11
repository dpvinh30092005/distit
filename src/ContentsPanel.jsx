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
  const [entries, setEntries] = useState([]);
  const [active, setActive] = useState(null);
  const [pick, setPick] = useState(null);
  const [freeFrames, setFreeFrames] = useState([]);
  // Mục đang xổ ra. Mặc định trống: mở bảng hay tải lại trang chỉ thấy các mục ngoài cùng,
  // bấm mũi tên (hoặc nút xổ hết) để xem mục con.
  const [opened, setOpened] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  // Đang kéo: { i, x, y } (i = vị trí mục trong danh sách). Chỗ sẽ thả: { j, kind, gap, level }.
  const [drag, setDrag] = useState(null);
  const [drop, setDrop] = useState(null);
  const [pulse, setPulse] = useState(null);
  const [fresh, setFresh] = useState(null);
  // Màn hình hẹp (điện thoại): bảng che gần hết bản vẽ, nên bấm một mục thì bảng trượt đi
  // cho thấy chỗ vừa tới, rồi tự đóng.
  const [away, setAway] = useState(false);
  // Bản vẽ vừa mở còn đang nạp: chưa nói "chưa có mục nào" vội, chờ bản vẽ báo đổi lần đầu.
  const [ready, setReady] = useState(false);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const openedRef = useRef(opened);
  openedRef.current = opened;
  // Vừa kéo xong thì cú click đi kèm không tính là bấm để bay tới mục.
  const justDragged = useRef(false);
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
    // null: chưa đọc lần nào, nên lần đọc đầu luôn ghi lại danh sách, kể cả khi bản vẽ mới
    // không có mục nào (chuỗi rỗng). Không thì mục lục của bản vẽ trước nằm lại.
    let sig = null;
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
    const offChange = xapi.onChange(() => {
      setReady(true);
      later();
    });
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

  // Mục vừa thêm hay vừa chuyển nằm trong mục đang thu gọn thì xổ các mục cha ra để thấy nó.
  useEffect(() => {
    if (!fresh) return;
    const up = new Map(entries.map((e) => [e.id, e.parent]));
    const need = [];
    for (let p = up.get(fresh); p; p = up.get(p)) if (!openedRef.current.has(p)) need.push(p);
    if (need.length) setOpened((old) => new Set([...old, ...need]));
  }, [fresh, entries]);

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

  // Chuyển một mục (kèm mục con) tới khe gap (0..n), đặt nó ở cấp level; các mục con giữ nguyên
  // khoảng cách cấp với nó. list: danh sách mới nhất, đọc thẳng từ bản vẽ.
  const moveTo = (i, gap, level, list = entries) => {
    const [a, b] = blockOf(list, i);
    if (gap > a && gap < b) return;
    const block = list.slice(a, b);
    const by = (level ?? list[i].level) - list[i].level;
    if ((gap === a || gap === b) && !by) return;
    const levels = Object.fromEntries(block.map((e) => [e.id, Math.max(1, Math.min(e.level + by, MAX_LEVEL))]));
    const rest = [...list.slice(0, a), ...list.slice(b)];
    const at = gap > a ? gap - block.length : gap;
    rest.splice(at, 0, ...block);
    save(rest, levels);
  };

  // Thả mục id vào chỗ spot. Tính lại vị trí trên danh sách đọc ngay lúc thả, theo id chứ không
  // theo số thứ tự lúc bắt đầu kéo, để không ghi đè một thay đổi vừa xảy ra.
  const dropMove = (id, spot) => {
    const list = listEntries(xapi.getSceneElements());
    const i = list.findIndex((e) => e.id === id);
    const j = list.findIndex((e) => e.id === spot.target);
    if (i < 0 || j < 0) return;
    const [a, b] = blockOf(list, i);
    if (spot.kind === "self") {
      moveTo(i, a, spot.level, list);
      setFresh(id);
      return;
    }
    if (j >= a && j < b) return;
    const gap = spot.kind === "before" ? j : spot.kind === "first" ? j + 1 : blockOf(list, j)[1];
    moveTo(i, gap, spot.level, list);
    setFresh(id);
  };

  // Chỗ thả khi con trỏ ở (x, y), kiểu Notion: nửa giữa một mục = thành mục con của nó; mép trên
  // hay mép dưới = chen trước hay sau nó, cùng cấp; ở mép dưới kéo sang trái thì lùi ra cấp ngoài;
  // trên chính nó thì kéo sang trái / phải để ra ngoài / vào trong một cấp.
  const dropAt = (from, x, y, x0) => {
    const list = entriesRef.current;
    const rows = [...(listRef.current?.querySelectorAll(".toc-row[data-index]") || [])];
    if (!rows.length) return null;
    let row = rows.find((r) => y < r.getBoundingClientRect().bottom) || rows.at(-1);
    const j = Number(row.dataset.index);
    const r = row.getBoundingClientRect();
    const [a, b] = blockOf(list, from);
    // Cấp theo quãng kéo ngang tính từ chỗ bắt đầu cầm: mỗi 16px sang trái là ra ngoài một cấp,
    // sang phải là vào trong. Cầm ở chữ hay ở số đều như nhau.
    const byX = list[a].level + Math.round((x - x0) / 16);
    if (j >= a && j < b) {
      // Rê trên chính nó (hay mục con của nó): giữ chỗ, chỉ đổi cấp theo chiều ngang. Nhờ vậy mục
      // con cuối cùng, nằm cuối danh sách, vẫn kéo sang trái ra khỏi mục cha được.
      const prev = list[a - 1];
      const most = Math.min(prev ? prev.level + 1 : 1, MAX_LEVEL);
      return { j: a, target: list[a].id, kind: "self", level: Math.max(1, Math.min(byX, most)) };
    }
    const t = list[j];
    const open = openedRef.current.has(t.id);
    const k = (y - r.top) / r.height;
    const canNest = t.level < MAX_LEVEL;
    const at = { j, target: t.id };
    if (k < 0.28) return { ...at, kind: "before", level: t.level };
    if (k <= 0.72 && canNest) return { ...at, kind: "into", level: t.level + 1 };
    if (t.hasChildren && open) return { ...at, kind: "first", level: t.level + 1 };
    // Mặc định ngang hàng với mục ở trên; kéo thêm sang trái thì lùi ra ngoài.
    const out = t.level + Math.min(0, Math.round((x - x0) / 16));
    return { ...at, kind: "after", level: Math.max(1, out) };
  };

  // Kéo bằng chuột: nhấn rồi rê quá 4px. Cảm ứng: giữ yên khoảng nửa giây rồi kéo, để vuốt vẫn cuộn được.
  const startDrag = (e, i) => {
    if (e.button !== 0 || editing) return;
    const id = entries[i].id;
    if (e.target.closest(".toc-tools, .toc-twist, input")) return;
    const touch = e.pointerType !== "mouse";
    const x0 = e.clientX;
    const y0 = e.clientY;
    let on = false;
    let spot = null;
    let timer = 0;
    const begin = (x, y) => {
      on = true;
      justDragged.current = true;
      setDrag({ i, x, y });
      if (touch) navigator.vibrate?.(10);
    };
    const move = (ev) => {
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0);
      if (!on) {
        if (touch) {
          if (far > 8) stop(); // vuốt để cuộn
          return;
        }
        if (far < 4) return;
        begin(ev.clientX, ev.clientY);
      }
      // Gần mép trên/dưới danh sách thì tự cuộn.
      const box = listRef.current?.getBoundingClientRect();
      if (box && ev.clientY < box.top + 24) listRef.current.scrollTop -= 8;
      if (box && ev.clientY > box.bottom - 24) listRef.current.scrollTop += 8;
      spot = dropAt(i, ev.clientX, ev.clientY, x0);
      setDrag({ i, x: ev.clientX, y: ev.clientY });
      setDrop(spot);
    };
    const noScroll = (ev) => {
      if (on) ev.preventDefault();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", esc, true);
      window.removeEventListener("touchmove", noScroll);
      setDrag(null);
      setDrop(null);
      // Cú click sinh ra ngay sau khi thả thì bỏ qua.
      setTimeout(() => (justDragged.current = false), 0);
    };
    const up = () => {
      const s = on && spot;
      stop();
      if (s) dropMove(id, s);
    };
    const esc = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    if (touch) timer = setTimeout(() => begin(x0, y0), 450);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("touchmove", noScroll, { passive: false });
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

  const toggle = (id, open = !opened.has(id)) =>
    setOpened((old) => {
      const next = new Set(old);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const parents = entries.filter((e) => e.hasChildren);
  const allOpen = parents.length > 0 && parents.every((e) => opened.has(e.id));
  const toggleAll = () => setOpened(allOpen ? new Set() : new Set(parents.map((e) => e.id)));

  const parentOf = new Map(entries.map((e) => [e.id, e.parent]));
  const hidden = (e) => {
    for (let p = e.parent; p; p = parentOf.get(p)) if (!opened.has(p)) return true;
    return false;
  };
  // Mục đang xem nằm trong mục đang thu gọn thì tô mục cha.
  let shownActive = active;
  for (let p = active && parentOf.get(active); p; p = parentOf.get(p)) if (!opened.has(p)) shownActive = p;

  const focusRow = (id) => listRef.current?.querySelector(`[data-id="${CSS.escape(id)}"] .toc-link`)?.focus();

  const onRowKey = (e, i) => {
    const entry = entries[i];
    const visible = entries.filter((x) => !hidden(x));
    const v = visible.indexOf(entry);
    if (e.altKey && e.key === "ArrowUp") moveUp(i);
    else if (e.altKey && e.key === "ArrowDown") moveDown(i);
    else if (e.altKey && e.key === "ArrowRight") shift(i, 1);
    else if (e.altKey && e.key === "ArrowLeft") shift(i, -1);
    else if (e.key === "ArrowRight" && entry.hasChildren && !opened.has(entry.id)) toggle(entry.id, true);
    else if (e.key === "ArrowLeft" && entry.hasChildren && opened.has(entry.id)) toggle(entry.id, false);
    else if (e.key === "ArrowLeft" && entry.parent) focusRow(entry.parent);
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
      className={`slides-panel contents-panel ${away ? "away" : ""} ${drag ? "is-dragging" : ""}`}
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
        <span className="toc-head-tools">
          {parents.length > 0 && (
            <button
              className="icon"
              onClick={toggleAll}
              title={allOpen ? "Collapse all" : "Expand all"}
              aria-label={allOpen ? "Collapse all sections" : "Expand all sections"}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  d={allOpen ? "M4 8l4-4 4 4M4 13l4-4 4 4" : "M4 3l4 4 4-4M4 8l4 4 4-4"}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          <button className="icon" onClick={onClose} title="Close" aria-label="Close the contents">
            ✕
          </button>
        </span>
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

      {entries.length === 0 && !ready ? (
        <div className="toc-list" aria-busy="true" />
      ) : entries.length === 0 ? (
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
            const isOpen = opened.has(entry.id);
            const cls = [
              "toc-row",
              `lvl-${entry.level}`,
              shownActive === entry.id ? "active" : "",
              fresh === entry.id ? "fresh" : "",
              drag?.i === i ? "dragging" : "",
              drop?.j === i && drop.kind === "into" ? "drop-into" : "",
            ].join(" ");
            // Vạch báo chỗ thả: thụt vào đúng cấp mà mục sẽ nằm.
            const line =
              drop && drop.kind !== "into" && drop.j === i ? (
                <span
                  className={`toc-drop-line ${drop.kind === "before" ? "before" : "after"}`}
                  style={{ left: 8 + (drop.level - 1) * 16 + 18 }}
                  aria-hidden="true"
                />
              ) : null;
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
                data-index={i}
                onPointerDown={(e) => startDrag(e, i)}
              >
                {line}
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
                    onClick={() => !justDragged.current && jump(entry)}
                    onDoubleClick={() => setEditing(entry.id)}
                    onKeyDown={(e) => onRowKey(e, i)}
                    title={`${entry.title}\nClick to go there · double-click to rename · drag onto another section to nest it`}
                  >
                    <span className="toc-num">{entry.number}</span>
                    <span className="toc-title">{entry.title}</span>
                  </button>
                )}
                {editing !== entry.id && (
                  <span className="toc-tools">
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
          <span>
            Drag onto a section to nest it, between sections to reorder · names follow the text on the drawing
          </span>
        </footer>
      )}

      {drag &&
        createPortal(
          <div className="toc-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
            <span className="toc-num">{entries[drag.i]?.number}</span>
            {entries[drag.i]?.title}
          </div>,
          document.body,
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
