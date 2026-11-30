// Slide = frame của Excalidraw. Bản vẽ không có frame nào thì cả bản vẽ là một slide.
import { exportToCanvas, getCommonBounds, newElementWith, restoreElements } from "@excalidraw/excalidraw";

const RATIO = 16 / 9;
const PADDING = 40;
const EMBED = new Set(["embeddable", "iframe"]);

const isFrame = (e) => !e.isDeleted && (e.type === "frame" || e.type === "magicframe");

// Thứ tự đọc: từng hàng từ trên xuống, trong hàng từ trái sang. Frame có tâm nằm trong khoảng cao
// của frame đầu hàng thì cùng hàng.
function readingOrder(frames) {
  const left = [...frames].sort((a, b) => a.y - b.y);
  const out = [];
  while (left.length) {
    const first = left[0];
    const row = left.filter((f) => f.y + f.height / 2 < first.y + first.height);
    if (!row.includes(first)) row.push(first);
    row.sort((a, b) => a.x - b.x);
    out.push(...row);
    for (const f of row) left.splice(left.indexOf(f), 1);
  }
  return out;
}

const orderOf = (e) => (Number.isFinite(e.customData?.slide) ? e.customData.slide : Infinity);

// Frame đã xếp tay thì theo số thứ tự đã lưu, frame mới chưa có số thì nằm cuối.
const sortedFrames = (elements) =>
  readingOrder(elements.filter(isFrame))
    .map((f, i) => ({ f, i, o: orderOf(f) }))
    .sort((a, b) => (a.o === b.o ? a.i - b.i : a.o - b.o))
    .map(({ f }) => f);

// [{ id, name, x, y, width, height, frame }]. frame = null: cả bản vẽ.
export function listSlides(elements) {
  const alive = elements.filter((e) => !e.isDeleted);
  const frames = sortedFrames(alive);
  if (frames.length) {
    return frames.map((f, i) => ({
      id: f.id,
      name: f.name || `Slide ${i + 1}`,
      x: f.x,
      y: f.y,
      width: f.width,
      height: f.height,
      frame: f,
    }));
  }
  if (!alive.length) return [];
  const [x1, y1, x2, y2] = getCommonBounds(alive);
  return [
    {
      id: "all",
      name: "Whole drawing",
      x: x1 - PADDING,
      y: y1 - PADDING,
      width: x2 - x1 + PADDING * 2,
      height: y2 - y1 + PADDING * 2,
      frame: null,
    },
  ];
}

// Vẽ một slide ra canvas vừa khít trong khung maxWidth × maxHeight.
export function renderSlide(slide, { elements, appState, files }, { maxWidth, maxHeight, dark = false }) {
  return exportToCanvas({
    elements: elements.filter((e) => !e.isDeleted),
    files,
    appState: {
      exportBackground: true,
      viewBackgroundColor: appState.viewBackgroundColor,
      exportWithDarkMode: dark,
    },
    exportPadding: slide.frame ? 0 : PADDING,
    exportingFrame: slide.frame,
    getDimensions: (width, height) => {
      const scale = Math.min(maxWidth / width, maxHeight / height);
      return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
    },
  });
}

const http = (link) => (/^https?:\/\//i.test(link || "") ? link : null);

const overlaps = (e, s) => e.x < s.x + s.width && e.x + e.width > s.x && e.y < s.y + s.height && e.y + e.height > s.y;

// Link và video trong slide, vị trí tính theo phần của slide (0..1).
export function slideLinks(slide, elements, { clip = false } = {}) {
  return elements
    .filter((e) => !e.isDeleted && http(e.link) && overlaps(e, slide) && (!e.frameId || !slide.frame || e.frameId === slide.id))
    .map((e) => {
      const embed = EMBED.has(e.type) ? embedUrl(e.link) : null;
      // Video giữ nguyên cỡ (khung chiếu tự cắt); vùng bấm của link thì cắt theo mép slide.
      const cut = (n) => (embed && !clip ? n : Math.max(0, Math.min(1, n)));
      const left = cut((e.x - slide.x) / slide.width);
      const top = cut((e.y - slide.y) / slide.height);
      return {
        id: e.id,
        link: e.link,
        embed,
        left,
        top,
        width: cut((e.x + e.width - slide.x) / slide.width) - left,
        height: cut((e.y + e.height - slide.y) / slide.height) - top,
      };
    });
}

function embedUrl(link) {
  const yt = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(link);
  if (yt) {
    const t = /[?&](?:t|start)=(\d+)/.exec(link)?.[1];
    return `https://www.youtube.com/embed/${yt[1]}${t ? `?start=${t}` : ""}`;
  }
  const vimeo = /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)/i.exec(link);
  return vimeo ? `https://player.vimeo.com/video/${vimeo[1]}` : null;
}

// Ghi thứ tự mới (danh sách id) vào các frame.
export function withOrder(elements, ids) {
  const at = new Map(ids.map((id, i) => [id, i]));
  return elements.map((e) =>
    at.has(e.id) && e.customData?.slide !== at.get(e.id)
      ? newElementWith(e, { customData: { ...e.customData, slide: at.get(e.id) } })
      : e,
  );
}

// Bỏ slide: chỉ bỏ khung, nội dung bên trong ở lại.
export const withoutSlide = (elements, id) =>
  elements.map((e) => {
    if (e.id === id) return newElementWith(e, { isDeleted: true });
    return e.frameId === id ? newElementWith(e, { frameId: null }) : e;
  });

const inside = (e, box) => {
  const [x1, y1, x2, y2] = getCommonBounds([e]);
  return x1 >= box.x && y1 >= box.y && x2 <= box.x + box.width && y2 <= box.y + box.height;
};

// Thêm slide 16:9 quanh các hình đang chọn; không chọn gì thì quanh chỗ đang nhìn.
// Trả về { elements, id } hoặc ném lỗi.
export function addSlide(elements, appState) {
  const alive = elements.filter((e) => !e.isDeleted);
  const frames = sortedFrames(alive);
  // Đang chọn khung (như khung vừa thêm) thì coi như không chọn gì.
  const picked = alive.filter((e) => appState.selectedElementIds[e.id] && !isFrame(e));
  let box;
  if (picked.length) {
    if (picked.some((e) => e.frameId)) throw new Error("Some of the selected shapes are already on a slide.");
    const ids = new Set(picked.map((e) => e.id));
    const all = alive.filter((e) => ids.has(e.id) || ids.has(e.containerId));
    const [x1, y1, x2, y2] = getCommonBounds(all);
    let width = x2 - x1 + PADDING * 2;
    let height = y2 - y1 + PADDING * 2;
    if (width / height < RATIO) width = height * RATIO;
    else height = width / RATIO;
    box = { x: (x1 + x2 - width) / 2, y: (y1 + y2 - height) / 2, width, height };
  } else {
    const z = appState.zoom.value;
    const vw = appState.width / z;
    const vh = appState.height / z;
    const width = Math.min(vw * 0.8, vh * 0.75 * RATIO);
    const height = width / RATIO;
    box = { x: vw / 2 - appState.scrollX - width / 2, y: vh / 2 - appState.scrollY - height / 2, width, height };
  }

  const [frame] = restoreElements([{ type: "frame", ...box, name: `Slide ${frames.length + 1}` }], null);

  // Hình nằm trọn trong khung thì thuộc về khung (kéo khung là kéo theo). Nhóm thì phải trọn cả
  // nhóm; chữ trong hình thì theo hình. Hình chỉ chạm vào khung vẫn hiện trên slide.
  const free = alive.filter((e) => !isFrame(e) && !e.frameId);
  const out = new Set(free.filter((e) => !inside(e, box)).map((e) => e.id));
  const brokenGroups = new Set(
    alive.filter((e) => out.has(e.id) || e.frameId).map((e) => e.groupIds?.at(-1)).filter(Boolean),
  );
  const members = new Set(
    free.filter((e) => !out.has(e.id) && !brokenGroups.has(e.groupIds?.at(-1))).map((e) => e.id),
  );
  for (const e of free) {
    if (!e.containerId) continue;
    if (members.has(e.containerId)) members.add(e.id);
    else members.delete(e.id);
  }

  const next = [];
  let last = -1;
  elements.forEach((e, i) => {
    if (members.has(e.id)) last = i;
    next.push(members.has(e.id) ? newElementWith(e, { frameId: frame.id }) : e);
  });
  // Khung đứng ngay sau hình cuối cùng của nó, đúng thứ tự Excalidraw dùng.
  next.splice(last < 0 ? next.length : last + 1, 0, frame);
  // Slide mới luôn xuống cuối, không chen vào giữa theo vị trí.
  return { elements: withOrder(next, [...frames.map((f) => f.id), frame.id]), id: frame.id };
}
