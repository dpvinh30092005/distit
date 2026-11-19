// Chép font của Excalidraw vào public/fonts để app chạy được khi không có mạng
// (mặc định Excalidraw tải font từ CDN).
import { cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");
const to = path.join(root, "public/fonts");

await rm(to, { recursive: true, force: true });
await cp(from, to, { recursive: true });
console.log(`Đã chép font vào ${path.relative(root, to)}`);
