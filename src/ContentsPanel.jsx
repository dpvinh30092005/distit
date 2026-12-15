import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listSlides } from "./slides.js";
import { MAX_LEVEL, anchorFromSelection, listEntries, newChapter, withEntryOrder, withToc } from "./toc.js";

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
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")
    return false;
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

// Sửa tên và mô tả của một chương. Enter ở ô tên (hay Ctrl+Enter ở ô mô tả) hoặc bấm ra ngoài là
// lưu, Esc là bỏ.
function ChapterEdit({ entry, onSave, onCancel }) {
  const form = useRef(null);
  const over = useRef(false);
  const finish = (save) => {
    if (over.current) return;
    over.current = true;
    if (save) onSave(form.current.elements.title.value, form.current.elements.desc.value);
    else onCancel();
  };
  return (
    <form
      ref={form}
      className="toc-chapter-edit"
      onSubmit={(e) => {
        e.preventDefault();
        finish(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) finish(true);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        } else if (e.key === "Enter" && (e.target.name === "title" || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          finish(true);
        }
      }}
    >
      <input
        name="title"
        className="toc-edit"
        defaultValue={entry.custom ? entry.title : ""}
        placeholder="Chapter name"
        autoFocus
        maxLength={80}
        aria-label="Chapter name"
      />
      <textarea
        name="desc"
        className="toc-edit"
        defaultValue={entry.description}
        placeholder="A few words about this chapter (optional)"
        rows={2}
        maxLength={300}
        aria-label="Chapter description"
      />
    </form>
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
  // Chọn nhiều mục như cây thư mục trong IDE: Shift+bấm chọn cả đoạn, Ctrl+bấm thêm / bớt từng mục.
  // Trống = không chọn nhiều; bấm thường chỉ bay tới mục và nhớ mục đó làm mốc cho Shift.
  const [sel, setSel] = useState(() => new Set());
  const selAnchor = useRef(null);
  // Đang kéo: { ids, i, x, y } (i = vị trí mục đang cầm). Chỗ thả: { j, target, kind, level, depth, by }.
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
        .map((e) =>
          [e.id, e.title, e.description, e.level, e.number, e.hasChildren, (e.bounds || []).map(Math.round)].join(),
        )
        .join("|");
      if (next !== sig) {
        sig = next;
        setEntries(list);
      }
      const pin = pinned.current;
      const sections = list.filter((e) => e.bounds && !e.isChapter);
      setActive(pin.id && list.some((e) => e.id === pin.id) ? pin.id : activeEntry(sections, s, insetOf(s)));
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

  // Mục đã bỏ đi (hay Ctrl+Z mất) thì cũng bỏ khỏi vùng chọn.
  useEffect(() => {
    setSel((old) => {
      const next = new Set([...old].filter((id) => entries.some((e) => e.id === id)));
      return next.size === old.size ? old : next;
    });
  }, [entries]);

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
      if (!entry.bounds) return; // chương chưa có mục nào: không có chỗ để bay tới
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

  // Mục mới luôn nằm ngoài cùng (bậc 1, không thuộc chương nào): đặt ngay trước chương đầu tiên,
  // vì mọi mục đứng sau một chương đều thuộc chương đó. Muốn đưa vào chương thì kéo vào.
  const addLoose = (changes) => {
    const at = entries.findIndex((e) => e.isChapter);
    const ids = entries.map((e) => e.id);
    ids.splice(at < 0 ? ids.length : at, 0, ...changes.keys());
    update(withEntryOrder(withToc(xapi.getSceneElementsIncludingDeleted(), changes), ids));
  };

  const add = () => {
    if (!pick) return;
    if (pick.existing) {
      setFresh(pick.anchor.id);
      return;
    }
    const toc = { level: 1, order: 0, ...(pick.span.length ? { span: pick.span } : {}) };
    try {
      addLoose(new Map([[pick.anchor.id, toc]]));
      setFresh(pick.anchor.id);
    } catch (err) {
      onError(err.message);
    }
  };

  const addFrames = () => addLoose(new Map(freeFrames.map((f) => [f.id, { level: 1, order: 0 }])));

  // Thêm chương ở cuối mục lục rồi mở ô đặt tên. Kéo mục vào chương để xếp chúng vào đó.
  const addChapter = () => {
    const all = xapi.getSceneElementsIncludingDeleted();
    const marker = newChapter(all, entries.length);
    update([...all, marker]);
    setFresh(marker.id);
    setEditing(marker.id);
  };

  const saveChapter = (entry, title, description) => {
    setEditing(null);
    const t = title.trim();
    const d = description.trim();
    if (t === (entry.custom ? entry.title : "") && d === entry.description) return;
    const el = xapi.getSceneElements().find((e) => e.id === entry.id);
    if (!el) return;
    const { title: _t, description: _d, ...toc } = el.customData?.toc || {};
    const next = { ...toc, ...(t ? { title: t } : {}), ...(d ? { description: d } : {}) };
    update(withToc(xapi.getSceneElementsIncludingDeleted(), new Map([[entry.id, next]])));
  };

  // Bỏ các mục khỏi mục lục (hình trên bản vẽ vẫn còn). Chương thì xoá luôn điểm ẩn giữ nó;
  // các mục trong chương ở lại, nhập vào chương phía trên.
  const removeIds = (ids) => {
    const chapters = new Set(entries.filter((e) => e.isChapter && ids.includes(e.id)).map((e) => e.id));
    const changes = new Map(ids.filter((id) => !chapters.has(id)).map((id) => [id, null]));
    const els = withToc(xapi.getSceneElementsIncludingDeleted(), changes);
    update(els.map((e) => (chapters.has(e.id) ? newElementWith(e, { isDeleted: true }) : e)));
    setSel(new Set());
  };
  const remove = (entry) => removeIds(sel.has(entry.id) ? [...sel] : [entry.id]);

  // Đổi cấp cả mục lẫn các mục con của nó.
  const shift = (i, by) => {
    if (entries[i].isChapter) return;
    const [a, b] = blockOf(entries, i);
    const block = entries.slice(a, b);
    if (by > 0 && (i === 0 || entries[i].level > entries[i - 1].level || block.some((e) => e.level >= MAX_LEVEL)))
      return;
    if (by < 0 && entries[i].level <= 1) return;
    const levels = Object.fromEntries(block.map((e) => [e.id, e.level + by]));
    save(entries, levels);
  };

  // Chuyển các mục ids (mỗi mục kèm mục con của nó) tới khe gap (0..n) của danh sách list, giữ thứ
  // tự giữa chúng. level: cấp mới của từng mục được chuyển; không có thì cộng thêm by cấp. Mục con giữ
  // nguyên khoảng cách cấp với mục cha; chương luôn ở bậc chương. gap null: giữ chỗ, chỉ đổi cấp.
  const moveGroup = (list, ids, gap, level, by = 0) => {
    const roots = ids
      .map((id) => list.findIndex((e) => e.id === id))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);
    const blocks = [];
    for (const i of roots) if (!blocks.some(([a, b]) => i >= a && i < b)) blocks.push(blockOf(list, i));
    if (!blocks.length || (gap != null && blocks.some(([a, b]) => gap > a && gap < b))) return false;
    const moving = new Set();
    const levels = {};
    for (const [a, b] of blocks) {
      const d = level != null ? level - list[a].level : by;
      for (let k = a; k < b; k++) {
        moving.add(list[k].id);
        if (!list[k].isChapter) levels[list[k].id] = Math.max(1, Math.min(list[k].level + d, MAX_LEVEL));
      }
    }
    let order = list;
    if (gap != null) {
      const block = list.filter((e) => moving.has(e.id));
      order = list.filter((e) => !moving.has(e.id));
      order.splice(gap - list.slice(0, gap).filter((e) => moving.has(e.id)).length, 0, ...block);
    }
    const same =
      order.every((e, k) => e.id === list[k].id) &&
      list.every((e) => levels[e.id] === undefined || levels[e.id] === e.level);
    if (same) return false;
    save(order, levels);
    return true;
  };

  // Thả các mục ids vào chỗ spot. Tính lại vị trí trên danh sách đọc ngay lúc thả, theo id chứ không
  // theo số thứ tự lúc bắt đầu kéo, để không ghi đè một thay đổi vừa xảy ra.
  const dropMove = (ids, spot) => {
    const list = listEntries(xapi.getSceneElements());
    if (spot.kind === "self") {
      if (moveGroup(list, ids, null, null, spot.by)) setFresh(ids[0]);
      return;
    }
    const j = list.findIndex((e) => e.id === spot.target);
    if (j < 0) return;
    const gap = spot.kind === "before" ? j : spot.kind === "first" ? j + 1 : blockOf(list, j)[1];
    if (moveGroup(list, ids, gap, spot.level)) setFresh(ids[0]);
  };

  // Chỗ thả khi con trỏ ở (x, y), kiểu Notion: nửa giữa một mục = thành mục con của nó; mép trên
  // hay mép dưới = chen trước hay sau nó, cùng cấp; ở mép dưới kéo sang trái thì lùi ra cấp ngoài;
  // trên chính nó thì kéo sang trái / phải để ra ngoài / vào trong một cấp.
  const dropAt = (ids, from, x, y, x0) => {
    const list = entriesRef.current;
    const rows = [...(listRef.current?.querySelectorAll(".toc-row[data-index]") || [])];
    if (!rows.length) return null;
    const row = rows.find((r) => y < r.getBoundingClientRect().bottom) || rows.at(-1);
    const j = Number(row.dataset.index);
    const r = row.getBoundingClientRect();
    const k = (y - r.top) / r.height;
    const t = list[j];
    const me = list[from];
    const blocks = ids
      .map((id) => list.findIndex((e) => e.id === id))
      .filter((n) => n >= 0)
      .map((n) => blockOf(list, n));
    const inside = blocks.some(([a, b]) => j >= a && j < b);
    // Hàng cuối đang hiện của một khối (khối thu gọn thì là chính hàng đầu).
    const lastShown = (a) => {
      const [, b] = blockOf(list, a);
      const shown = rows.map((el) => Number(el.dataset.index)).filter((n) => n >= a && n < b);
      return shown.at(-1) ?? a;
    };

    // Kéo chương: chỉ chen giữa các chương, không vào trong mục nào.
    if (me.isChapter) {
      if (inside) return null;
      const c = t.isChapter ? j : list.findIndex((e) => e.id === t.chapter);
      if (t.isChapter && k < 0.5) return { j, target: t.id, kind: "before", level: 0, depth: 0 };
      if (c < 0) {
        // Mục chưa thuộc chương nào: chen trước hay sau cả khối cấp 1 chứa nó. Chen trước thì
        // khối đó (và các mục rời phía sau) vào chương này.
        let top = j;
        while (top > 0 && list[top].level > 1) top--;
        if (top === j && k < 0.5) return { j, target: t.id, kind: "before", level: 0, depth: 0 };
        return { j: lastShown(top), target: list[top].id, kind: "after", level: 0, depth: 0 };
      }
      return { j: lastShown(c), target: list[c].id, kind: "after", level: 0, depth: 0 };
    }

    // Độ thụt của vạch báo: mục trong chương thụt thêm một bậc.
    const depthOf = (level, chapterId) => level - 1 + (chapterId ? 1 : 0);
    const chapterOf = (e) => (e ? (e.isChapter ? e.id : e.chapter) : null);
    // Cấp theo quãng kéo ngang tính từ chỗ bắt đầu cầm: mỗi 16px sang trái là ra ngoài một cấp,
    // sang phải là vào trong. Cầm ở chữ hay ở số đều như nhau.
    const dx = Math.round((x - x0) / 16);
    if (inside) {
      // Rê trên chính nó (hay mục con của nó): giữ chỗ, chỉ đổi cấp theo chiều ngang. Nhờ vậy mục
      // con cuối cùng, nằm cuối danh sách, vẫn kéo sang trái ra khỏi mục cha được.
      const prev = list[from - 1];
      const most = Math.min(prev ? prev.level + 1 : 1, MAX_LEVEL);
      const level = Math.max(1, Math.min(me.level + dx, most));
      return { j: from, target: me.id, kind: "self", level, by: level - me.level, depth: depthOf(level, me.chapter) };
    }
    const open = openedRef.current.has(t.id);
    const at = { j, target: t.id };
    if (k < 0.28) {
      // Chen trước một chương: mục về cuối chương phía trên (hay ra ngoài nếu chưa có chương nào).
      const level = t.isChapter ? 1 : t.level;
      return { ...at, kind: "before", level, depth: depthOf(level, t.isChapter ? chapterOf(list[j - 1]) : t.chapter) };
    }
    if (k <= 0.72 && t.level < MAX_LEVEL) return { ...at, kind: "into", level: t.level + 1, depth: 0 };
    if (t.hasChildren && open) {
      return { ...at, kind: "first", level: t.level + 1, depth: depthOf(t.level + 1, chapterOf(t)) };
    }
    // Mặc định ngang hàng với mục ở trên (hay vào cuối chương nếu đó là chương); kéo thêm sang trái
    // thì lùi ra ngoài.
    const level = Math.max(1, t.level + Math.min(0, dx));
    return { ...at, kind: "after", level, depth: depthOf(level, chapterOf(t)) };
  };

  // Kéo bằng chuột: nhấn rồi rê quá 4px. Cảm ứng: giữ yên khoảng nửa giây rồi kéo, để vuốt vẫn cuộn được.
  const startDrag = (e, i) => {
    if (e.button !== 0 || editing) return;
    const id = entries[i].id;
    // Cầm một mục đang được chọn cùng mục khác thì kéo cả nhóm (cùng loại: chương với chương,
    // mục với mục), theo thứ tự trong danh sách.
    const kind = entries[i].isChapter;
    const ids =
      sel.has(id) && sel.size > 1
        ? entries.filter((x) => sel.has(x.id) && x.isChapter === kind).map((x) => x.id)
        : [id];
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
      setDrag({ ids, i, x, y });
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
      spot = dropAt(ids, i, ev.clientX, ev.clientY, x0);
      setDrag({ ids, i, x: ev.clientX, y: ev.clientY });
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
      if (s) dropMove(ids, s);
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
    // Lên trên mục liền trước cùng cấp hoặc cấp cao hơn. Chương chỉ đổi chỗ với chương.
    let j = i - 1;
    while (j > 0 && entries[j].level > entries[i].level) j--;
    if (j < 0 || (entries[i].isChapter && !entries[j].isChapter)) return;
    moveGroup(entries, [entries[i].id], j);
  };
  const moveDown = (i) => {
    const [, b] = blockOf(entries, i);
    if (b >= entries.length) return;
    moveGroup(entries, [entries[i].id], blockOf(entries, b)[1]);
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

  const shownIds = () => entries.filter((x) => !hidden(x)).map((x) => x.id);
  // Bấm một mục: Shift chọn cả đoạn từ mục bấm trước tới đây, Ctrl (⌘) thêm / bớt mục này,
  // bấm thường thì bay tới (chương thì tới mục đầu tiên của nó) và bỏ chọn nhiều.
  const clickRow = (e, entry) => {
    if (justDragged.current) return;
    const many = e.ctrlKey || e.metaKey;
    if (e.shiftKey) {
      const shown = shownIds();
      const a = shown.indexOf(selAnchor.current);
      const b = shown.indexOf(entry.id);
      const range = a < 0 ? [entry.id] : shown.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel((old) => new Set(many ? [...old, ...range] : range));
      if (a < 0) selAnchor.current = entry.id;
      return;
    }
    if (many) {
      setSel((old) => {
        const next = new Set(old.size || !selAnchor.current ? old : [selAnchor.current]);
        if (!next.delete(entry.id)) next.add(entry.id);
        return next;
      });
      selAnchor.current = entry.id;
      return;
    }
    setSel(new Set());
    selAnchor.current = entry.id;
    if (entry.isChapter && !entry.bounds) toggle(entry.id);
    else jump(entry);
  };
  // Các mục mà phím tắt tác động: cả nhóm đang chọn nếu mục đang đứng nằm trong đó.
  const targetsOf = (entry) => (sel.has(entry.id) ? entries.filter((x) => sel.has(x.id)).map((x) => x.id) : [entry.id]);

  const focusRow = (id) => listRef.current?.querySelector(`[data-id="${CSS.escape(id)}"] .toc-link`)?.focus();

  const onRowKey = (e, i) => {
    const entry = entries[i];
    const visible = entries.filter((x) => !hidden(x));
    const v = visible.indexOf(entry);
    const many = sel.has(entry.id) && sel.size > 1;
    if (e.altKey && e.key === "ArrowUp") moveUp(i);
    else if (e.altKey && e.key === "ArrowDown") moveDown(i);
    else if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft") && many)
      moveGroup(entries, targetsOf(entry), null, null, e.key === "ArrowRight" ? 1 : -1);
    else if (e.altKey && e.key === "ArrowRight") shift(i, 1);
    else if (e.altKey && e.key === "ArrowLeft") shift(i, -1);
    else if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // Shift+mũi tên: nới vùng chọn như trong cây thư mục.
      const next = visible[v + (e.key === "ArrowUp" ? -1 : 1)];
      if (!next) return e.preventDefault();
      // Mốc là mục đang đứng, trừ khi đang nới tiếp một vùng chọn có sẵn chứa nó.
      if (!sel.has(entry.id) || !visible.some((x) => x.id === selAnchor.current)) selAnchor.current = entry.id;
      const a = visible.findIndex((x) => x.id === selAnchor.current);
      const b = visible.indexOf(next);
      setSel(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)));
      focusRow(next.id);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") setSel(new Set(visible.map((x) => x.id)));
    else if (e.key === "ArrowRight" && entry.hasChildren && !opened.has(entry.id)) toggle(entry.id, true);
    else if (e.key === "ArrowLeft" && entry.hasChildren && opened.has(entry.id)) toggle(entry.id, false);
    else if (e.key === "ArrowLeft" && entry.parent) focusRow(entry.parent);
    else if (e.key === "ArrowUp" && v > 0) {
      selAnchor.current = visible[v - 1].id;
      focusRow(visible[v - 1].id);
    } else if (e.key === "ArrowDown" && v < visible.length - 1) {
      selAnchor.current = visible[v + 1].id;
      focusRow(visible[v + 1].id);
    } else if (e.key === "F2") setEditing(entry.id);
    else if (e.key === "Delete" || e.key === "Backspace") remove(entry);
    else if (e.key === "Escape" && sel.size) setSel(new Set());
    else return;
    e.preventDefault();
  };

  const addLabel = pick?.existing ? "Show in contents" : "Add selection";
  // Các mục đang được kéo, kể cả mục con của chúng: hiện mờ.
  const moving = new Set();
  for (const id of drag?.ids || []) {
    const n = entries.findIndex((x) => x.id === id);
    if (n < 0) continue;
    const [a, b] = blockOf(entries, n);
    for (let k = a; k < b; k++) moving.add(entries[k].id);
  }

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
        <button
          className="toc-add-chapter"
          onClick={addChapter}
          title="Add a chapter: a heading in the contents only, with an optional description. Drag sections onto it to put them inside."
        >
          + Chapter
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
              entry.isChapter ? "chapter" : `lvl-${entry.level}`,
              entry.depth > 0 ? "nested" : "",
              shownActive === entry.id ? "active" : "",
              sel.has(entry.id) ? "selected" : "",
              fresh === entry.id ? "fresh" : "",
              drag && moving.has(entry.id) ? "dragging" : "",
              drop?.j === i && drop.kind === "into" ? "drop-into" : "",
            ].join(" ");
            // Vạch báo chỗ thả: thụt vào đúng cấp mà mục sẽ nằm.
            const line =
              drop && drop.kind !== "into" && drop.j === i ? (
                <span
                  className={`toc-drop-line ${drop.kind === "before" ? "before" : "after"}`}
                  style={{ left: 8 + drop.depth * 16 + 18 }}
                  aria-hidden="true"
                />
              ) : null;
            return (
              <li
                key={entry.id}
                data-id={entry.id}
                className={cls}
                style={{ "--lvl": entry.depth }}
                role="treeitem"
                aria-level={entry.depth + 1}
                aria-selected={sel.size ? sel.has(entry.id) : undefined}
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
                {editing === entry.id && entry.isChapter ? (
                  <ChapterEdit
                    entry={entry}
                    onSave={(title, description) => saveChapter(entry, title, description)}
                    onCancel={() => setEditing(null)}
                  />
                ) : editing === entry.id ? (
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
                    onClick={(e) => clickRow(e, entry)}
                    onDoubleClick={(e) => !e.shiftKey && !e.ctrlKey && !e.metaKey && setEditing(entry.id)}
                    onKeyDown={(e) => onRowKey(e, i)}
                    title={
                      entry.isChapter
                        ? `${entry.title}${entry.description ? `\n${entry.description}` : ""}\nClick to go to its first section · double-click to edit`
                        : `${entry.title}\nClick to go there · Shift / Ctrl+click to select several · double-click to rename · drag onto another section to nest it`
                    }
                  >
                    {entry.isChapter ? (
                      <>
                        <span className="toc-title">{entry.title}</span>
                        {entry.description && <span className="toc-desc">{entry.description}</span>}
                      </>
                    ) : (
                      <>
                        <span className="toc-num">{entry.number}</span>
                        <span className="toc-title">{entry.title}</span>
                      </>
                    )}
                  </button>
                )}
                {editing !== entry.id && (
                  <span className="toc-tools">
                    <button
                      className="icon"
                      onClick={() => setEditing(entry.id)}
                      title={entry.isChapter ? "Edit name and description (F2)" : "Rename (F2)"}
                      aria-label={`${entry.isChapter ? "Edit" : "Rename"} ${entry.title}`}
                    >
                      ✎
                    </button>
                    <button
                      className="icon danger"
                      onClick={() => remove(entry)}
                      title={
                        sel.has(entry.id) && sel.size > 1
                          ? `Remove the ${sel.size} selected from the contents (the drawing stays)`
                          : entry.isChapter
                            ? "Remove the chapter (its sections stay)"
                            : "Remove from the contents (the drawing stays)"
                      }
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
          {sel.size > 1 ? (
            <span className="toc-selected">
              <strong>{sel.size} selected</strong> · drag to move them together · Delete to remove · Esc to clear
            </span>
          ) : (
            <span>
              Drag onto a section to nest it, between sections to reorder · Shift / Ctrl+click to select several
            </span>
          )}
        </footer>
      )}

      {drag &&
        createPortal(
          <div className="toc-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
            {drag.ids.length > 1 ? (
              <>
                <span className="toc-num">{drag.ids.length}</span>
                {entries[drag.i]?.isChapter ? "chapters" : "sections"}
              </>
            ) : (
              <>
                {!entries[drag.i]?.isChapter && <span className="toc-num">{entries[drag.i]?.number}</span>}
                {entries[drag.i]?.title}
              </>
            )}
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
