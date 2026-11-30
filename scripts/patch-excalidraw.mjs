// Excalidraw 0.18 chặn việc thêm ảnh vào thư viện ("Support for adding images to the
// library coming soon!") vì item thư viện chỉ lưu phần tử, không lưu file ảnh.
// App này tự lưu file ảnh của thư viện ở server (drawings/library-files), nên ta:
//   1. bỏ "image" khỏi danh sách loại bị chặn,
//   2. cho ô xem trước trong thư viện lấy ảnh từ window.__EXCALIDRAW_LIBRARY_FILES__.
// Ngoài ra nâng giới hạn cỡ của ảnh được thêm vào.
// Chạy tự động sau npm install và trước khi build. Chạy nhiều lần cũng không sao.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "node_modules/@excalidraw/excalidraw/dist");
const FILES = "(typeof window!=='undefined'&&window.__EXCALIDRAW_LIBRARY_FILES__)||null";

const patches = [
  // Ảnh thêm vào bị thu về 1440px và tối đa 4MB. App lưu trên đĩa nên cho tới 4096px và 20MB.
  {
    file: "prod/chunk-K2UTITRG.js",
    from: "OE=1440,AE=4*1024*1024",
    to: "OE=4096,AE=20*1024*1024",
  },
  {
    file: "dev/chunk-4FTI6OG3.js",
    from: "var DEFAULT_MAX_IMAGE_WIDTH_OR_HEIGHT = 1440;\nvar MAX_ALLOWED_FILE_BYTES = 4 * 1024 * 1024;",
    to: "var DEFAULT_MAX_IMAGE_WIDTH_OR_HEIGHT = 4096;\nvar MAX_ALLOWED_FILE_BYTES = 20 * 1024 * 1024;",
  },
  {
    file: "prod/chunk-K2UTITRG.js",
    from: 'new Set(["iframe","embeddable","image"])',
    to: 'new Set(["iframe","embeddable"])',
  },
  {
    file: "prod/index.js",
    from: "viewBackgroundColor:Ho.white},files:null,renderEmbeddables:!1",
    to: `viewBackgroundColor:Ho.white},files:${FILES},renderEmbeddables:!1`,
  },
  {
    file: "dev/chunk-4FTI6OG3.js",
    from: 'var LIBRARY_DISABLED_TYPES = /* @__PURE__ */ new Set([\n  "iframe",\n  "embeddable",\n  "image"\n]);',
    to: 'var LIBRARY_DISABLED_TYPES = /* @__PURE__ */ new Set([\n  "iframe",\n  "embeddable"\n]);',
  },
  {
    file: "dev/index.js",
    from: "      viewBackgroundColor: COLOR_PALETTE.white\n    },\n    files: null,\n    renderEmbeddables: false,",
    to: `      viewBackgroundColor: COLOR_PALETTE.white\n    },\n    files: ${FILES},\n    renderEmbeddables: false,`,
  },
];

let failed = false;
for (const p of patches) {
  const file = path.join(dist, p.file);
  const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (src.includes(p.to)) continue; // đã vá rồi
  const count = src.split(p.from).length - 1;
  if (count !== 1) {
    console.error(`[patch-excalidraw] Không tìm thấy đúng 1 chỗ cần vá trong ${p.file} (thấy ${count}). Có thể phiên bản Excalidraw đã đổi.`);
    failed = true;
    continue;
  }
  writeFileSync(file, src.replace(p.from, p.to), "utf8");
  console.log(`[patch-excalidraw] Đã vá ${p.file}`);
}
if (failed) process.exit(1);
