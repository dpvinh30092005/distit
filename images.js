// Ảnh của bản vẽ, để riêng khỏi file .excalidraw (chế độ tài khoản): <root>/.images/<id>.<đuôi>.
// Excalidraw đặt id ảnh theo nội dung, nên mỗi ảnh chỉ cần tải lên một lần, dùng lại ở mọi bản
// vẽ của cùng người, và trình duyệt giữ lại được mãi (không bao giờ ghi đè một id đã có).
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const IMAGE_ID = /^[\w-]{1,120}$/;

// Đúng các loại ảnh Excalidraw nhận.
const EXT_OF = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/avif": "avif",
  "image/jfif": "jfif",
};
const MIME_OF = Object.fromEntries(Object.entries(EXT_OF).map(([mime, ext]) => [ext, mime]));

export const imageMime = (raw) => {
  const mime = String(raw || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return EXT_OF[mime] ? mime : null;
};

function decode(dataURL) {
  const m = /^data:([^;,]+)((?:;[^;,]*)*?)(;base64)?,/.exec(typeof dataURL === "string" ? dataURL : "");
  const mime = m && imageMime(m[1]);
  if (!mime) return null;
  const body = dataURL.slice(m[0].length);
  try {
    return { mime, buf: m[3] ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body)) };
  } catch {
    return null;
  }
}

export function createImages(dir) {
  // Ảnh đã có: { file, mime }, hoặc null.
  function find(id) {
    if (!IMAGE_ID.test(id)) return null;
    for (const [ext, mime] of Object.entries(MIME_OF)) {
      const file = path.join(dir, `${id}.${ext}`);
      if (existsSync(file)) return { file, mime };
    }
    return null;
  }

  // Ghi ảnh mới; id đã có thì giữ nguyên bản cũ. Trả về số byte vừa ghi thêm.
  async function put(id, mime, buf) {
    if (!IMAGE_ID.test(id) || !EXT_OF[mime] || find(id)) return 0;
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${id}.${EXT_OF[mime]}`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, buf);
    await rename(tmp, file);
    return buf.length;
  }

  // Bản vẽ cũ (hay file chép từ excalidraw.com) có ảnh nhúng trong "files": chuyển chúng vào kho
  // và bỏ khỏi obj.files. Ảnh không đọc được thì để nguyên trong bản vẽ.
  // Trả về { moved: số ảnh đã chuyển, bytes: số byte ghi thêm vào kho }.
  async function takeInline(obj) {
    const files = obj && typeof obj === "object" ? obj.files : null;
    if (!files || typeof files !== "object") return { moved: 0, bytes: 0 };
    let moved = 0;
    let bytes = 0;
    for (const [id, f] of Object.entries(files)) {
      const data = IMAGE_ID.test(id) && decode(f?.dataURL);
      if (!data) continue;
      bytes += await put(id, data.mime, data.buf);
      delete files[id];
      moved++;
    }
    return { moved, bytes };
  }

  return { dir, find, put, takeInline };
}
