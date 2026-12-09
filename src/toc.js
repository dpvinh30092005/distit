// Mục lục của bản vẽ, giống ngăn Navigation của Word. Mỗi mục gắn vào một hình (lưu trong
// customData.toc của hình đó), nên kéo hình đi đâu thì mục lục nhảy theo, xoá hình thì mục mất,
// Ctrl+Z thì mục quay lại, và mục lục nằm luôn trong file .excalidraw.
//   customData.toc = { level: 1..3, order: số thứ tự, title?: tên tự đặt, span?: [id hình đi kèm] }
import { getCommonBounds, newElementWith } from "@excalidraw/excalidraw";

export const MAX_LEVEL = 3;
const TITLE_MAX = 80;

const isFrame = (e) => e.type === "frame" || e.type === "magicframe";
const firstLine = (s) =>
  (s || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean)
    ?.slice(0, TITLE_MAX) || "";
const textOf = (e) => (e.type === "text" ? firstLine(e.originalText ?? e.text) : "");
const NAMES = {
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  arrow: "Arrow",
  line: "Line",
  freedraw: "Drawing",
  image: "Image",
  embeddable: "Video",
  iframe: "Embed",
};

// Tên hiện trong mục lục khi chưa đặt tên: chữ to nhất của hình (hoặc của nhóm chứa nó), tên khung,
// hay loại hình. Sửa chữ trên bản vẽ là mục lục đổi theo, như tiêu đề trong Word.
function autoTitle(anchor, members, byId) {
  if (isFrame(anchor)) return anchor.name || "Frame";
  const texts = members
    .flatMap((e) => [e, ...(e.boundElements || []).map((b) => byId.get(b.id)).filter(Boolean)])
    .filter((e) => e.type === "text" && textOf(e));
  texts.sort((a, b) => (b.fontSize || 0) - (a.fontSize || 0) || a.y - b.y || a.x - b.x);
  return texts.length ? textOf(texts[0]) : NAMES[anchor.type] || "Untitled";
}

// Các hình làm thành một mục: hình gắn mục, cả nhóm của nó, chữ trong hình, và các hình đi kèm.
function membersOf(anchor, alive, byId) {
  const ids = new Set([anchor.id, ...(anchor.customData?.toc?.span || [])]);
  const group = anchor.groupIds?.at(-1);
  if (group) for (const e of alive) if (e.groupIds?.includes(group)) ids.add(e.id);
  for (const id of [...ids]) {
    const e = byId.get(id);
    for (const b of e?.boundElements || []) if (b.type === "text") ids.add(b.id);
  }
  return [...ids].map((id) => byId.get(id)).filter(Boolean);
}

// [{ id, title, custom, level, number, parent, hasChildren, members, bounds }] theo thứ tự đọc.
export function listEntries(elements) {
  const alive = elements.filter((e) => !e.isDeleted);
  const byId = new Map(alive.map((e) => [e.id, e]));
  const marked = alive
    .map((e, i) => ({ e, i, toc: e.customData?.toc }))
    .filter((x) => x.toc)
    .sort((a, b) => (a.toc.order ?? Infinity) - (b.toc.order ?? Infinity) || a.i - b.i);

  const counters = [];
  const stack = []; // mục cha gần nhất của từng cấp
  let prev = 0;
  return marked.map(({ e, toc }) => {
    // Không nhảy cóc cấp: mục đầu là cấp 1, mục sau sâu hơn mục trước nhiều nhất một cấp.
    const level = Math.max(1, Math.min(toc.level || 1, prev + 1, MAX_LEVEL));
    prev = level;
    counters.length = level;
    counters[level - 1] = (counters[level - 1] || 0) + 1;
    stack.length = level - 1;
    const parent = stack.at(-1) || null;
    const members = membersOf(e, alive, byId);
    const entry = {
      id: e.id,
      title: firstLine(toc.title) || autoTitle(e, members, byId),
      custom: !!firstLine(toc.title),
      level,
      number: counters.join("."),
      parent: parent?.id || null,
      hasChildren: false,
      frame: isFrame(e),
      members,
      bounds: getCommonBounds(members),
    };
    if (parent) parent.hasChildren = true;
    stack.push(entry);
    return entry;
  });
}

// Chọn hình để gắn mục từ những gì đang chọn. Trả về { anchor, span } hoặc null.
export function anchorFromSelection(elements, appState) {
  const alive = elements.filter((e) => !e.isDeleted);
  const picked = alive.filter((e) => appState.selectedElementIds?.[e.id]);
  if (!picked.length) return null;
  // Chữ nằm trong hình thì tính là hình chứa nó.
  const roots = [
    ...new Set(picked.map((e) => (e.containerId && alive.some((c) => c.id === e.containerId) ? e.containerId : e.id))),
  ].map((id) => alive.find((e) => e.id === id));
  // Đã có mục gắn vào một trong các hình đang chọn thì dùng lại.
  const already = roots.find((e) => e.customData?.toc);
  if (already) return { anchor: already, span: [], existing: true };
  if (roots.length === 1) return { anchor: roots[0], span: [] };
  // Chọn một khung cùng các hình trong nó: gắn vào khung.
  const frames = roots.filter(isFrame);
  if (frames.length === 1 && roots.every((e) => e === frames[0] || e.frameId === frames[0].id)) {
    return { anchor: frames[0], span: [] };
  }
  // Ưu tiên gắn vào chữ to nhất, như tiêu đề của phần đó.
  const best =
    [...roots].filter((e) => e.type === "text").sort((a, b) => (b.fontSize || 0) - (a.fontSize || 0))[0] || roots[0];
  // Cả lựa chọn là một nhóm thì nhóm đã đi kèm sẵn; không thì nhớ các hình còn lại.
  const group = best.groupIds?.at(-1);
  const sameGroup = group && roots.every((e) => e.groupIds?.includes(group));
  return { anchor: best, span: sameGroup ? [] : roots.filter((e) => e !== best).map((e) => e.id) };
}

// Đổi customData.toc của vài hình. changes: Map<id, toc | null> (null = bỏ khỏi mục lục).
export function withToc(elements, changes) {
  return elements.map((e) => {
    if (!changes.has(e.id)) return e;
    const toc = changes.get(e.id);
    const { toc: _old, ...rest } = e.customData || {};
    return newElementWith(e, { customData: toc ? { ...rest, toc } : rest });
  });
}

// Đánh lại số thứ tự theo danh sách id mới, giữ nguyên các thứ khác của mục.
export function withEntryOrder(elements, ids, patch = {}) {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const changes = new Map();
  ids.forEach((id, order) => {
    const toc = byId.get(id)?.customData?.toc;
    if (toc) changes.set(id, { ...toc, ...(patch[id] || {}), order });
  });
  return withToc(elements, changes);
}
