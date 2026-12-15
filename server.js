import express from "express";
import { exec } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAccounts } from "./auth/index.js";
import { IMAGE_ID, imageMime } from "./images.js";
import { createSpace, createSpaces } from "./space.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5180;
// Chỉ nghe trên máy này. Đặt HOST=0.0.0.0 nếu muốn máy khác trong mạng LAN truy cập
// (lưu ý: ở chế độ máy cá nhân app không có đăng nhập, ai vào được cũng sửa được bản vẽ).
const HOST = process.env.HOST || "127.0.0.1";
const DIST_DIR = path.join(ROOT, "dist");
const EXT = ".excalidraw";

const keepRaw = Number(process.env.KEEP_VERSIONS || 50);
const KEEP = Number.isInteger(keepRaw) && keepRaw >= 0 ? keepRaw : 50;

// AUTH=1: chế độ tài khoản (nhiều người, mỗi người một không gian riêng trong DATA_DIR).
// Không đặt: chế độ máy cá nhân như trước, một thư mục DRAWINGS_DIR, không đăng nhập.
const ACCOUNTS = /^(1|true|yes|on)$/i.test(process.env.AUTH || "");

let PUBLIC_URL = null;
if (ACCOUNTS) {
  try {
    const url = new URL(process.env.PUBLIC_URL || "");
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("bad protocol");
    PUBLIC_URL = url.origin;
  } catch {
    console.error("AUTH=1 needs PUBLIC_URL, for example PUBLIC_URL=https://distit.dpvinh.store");
    process.exit(1);
  }
}
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const DRAWINGS_DIR = path.resolve(process.env.DRAWINGS_DIR || path.join(ROOT, "drawings"));

const quotaRaw = Number(process.env.USER_QUOTA_MB || 500);
const QUOTA_MB = Number.isFinite(quotaRaw) && quotaRaw > 0 ? quotaRaw : 500;
// Hạn mức chỉ áp dụng ở chế độ tài khoản.
const QUOTA = ACCOUNTS ? Math.floor(QUOTA_MB * 1024 * 1024) : 0;

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const MAX_DEPTH = 10;
// Thư mục ở gốc drawings mà app tự dùng, không cho đặt trùng tên.
const RESERVED_DIRS = new Set(["library-files"]);

// Mỗi phần của đường dẫn trở thành tên file/thư mục, nên chặn mọi thứ có thể thoát khỏi
// thư mục drawings hoặc không hợp lệ trên Windows. Tên bắt đầu bằng dấu chấm bị chặn,
// nên .trash không bao giờ lộ ra.
function cleanSegment(raw) {
  const name = raw.normalize("NFC").trim();
  if (!name || name.length > 120) return null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return null;
  if (name.startsWith(".") || name.endsWith(".")) return null;
  if (RESERVED.test(name)) return null;
  return name;
}

// Bản vẽ và thư mục được gọi bằng đường dẫn tương đối dùng "/", ví dụ "DevOps/Kafka/Topic".
function cleanPath(raw) {
  if (typeof raw !== "string") return null;
  const parts = raw.split("/").map(cleanSegment);
  if (!parts.length || parts.length > MAX_DEPTH || parts.some((p) => !p)) return null;
  if (RESERVED_DIRS.has(parts[0].toLowerCase())) return null;
  return parts.join("/");
}

// Ghi ra file tạm rồi đổi tên, để mất điện giữa chừng không làm hỏng bản vẽ cũ.
async function writeDrawing(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
}

// Hạn mức dung lượng: trả về số byte sẽ tăng thêm nếu ghi "text" đè lên "file", hoặc null
// nếu vượt hạn mức (khi đó đã trả 413). Ghi xong thì gọi req.space.grow(số byte đó).
async function roomFor(req, res, file, text) {
  if (!QUOTA) return 0;
  const old = existsSync(file) ? (await stat(file)).size : 0;
  const delta = Buffer.byteLength(text, "utf8") - old;
  if (delta > 0 && (await req.space.usage()) + delta > QUOTA) {
    res.status(413).json({ error: `Your storage is full (${QUOTA_MB} MB).` });
    return null;
  }
  return delta;
}

const app = express();

// Không cho trang khác nhúng Distit vào khung (iframe) để lừa người dùng bấm (clickjacking).
app.use((_req, res, next) => {
  res.set("X-Frame-Options", "DENY");
  res.set("Content-Security-Policy", "frame-ancestors 'none'");
  next();
});

if (ACCOUNTS) {
  app.set("trust proxy", "loopback"); // Caddy chạy cùng máy, đứng trước server
  const google =
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
      : null;
  const accounts = await createAccounts({
    dataDir: DATA_DIR,
    publicUrl: PUBLIC_URL,
    google,
    spaces: createSpaces({ dir: path.join(DATA_DIR, "users"), keep: KEEP, ext: EXT }),
    deletedDir: path.join(DATA_DIR, "deleted"),
  });
  accounts.mount(app);
  // Kiểm tra đăng nhập trước khi đọc body, để người lạ không bắt server đọc cả trăm MB.
  // /bg-assets (model tách nền, công khai trên CDN) để ngỏ cho khách dùng không cần tài khoản.
  app.use("/api", accounts.requireUser);
  app.use(express.json({ limit: "100mb" }));
  accounts.mountAdmin(app);
} else {
  await mkdir(DRAWINGS_DIR, { recursive: true });
  const local = createSpace({ root: DRAWINGS_DIR, keep: KEEP, ext: EXT });
  app.use(express.json({ limit: "500mb" }));
  app.get("/api/auth/me", (_req, res) => res.json({ mode: "local" }));
  app.use("/api", (req, _res, next) => {
    req.space = local;
    next();
  });
}

app.param("name", (req, res, next, raw) => {
  const name = cleanPath(raw);
  if (!name) return res.status(400).json({ error: "Invalid drawing name" });
  req.drawing = name;
  next();
});

app.param("folder", (req, res, next, raw) => {
  const folder = cleanPath(raw);
  if (!folder) return res.status(400).json({ error: "Invalid folder name" });
  req.folder = folder;
  next();
});

// Duyệt cả cây thư mục. Trả về cả thư mục rỗng để cột trái hiện được chúng.
async function walk(dir, prefix, out) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!prefix && RESERVED_DIRS.has(e.name.toLowerCase())) continue;
      out.folders.push(rel);
      await walk(path.join(dir, e.name), rel, out);
    } else if (e.isFile() && e.name.endsWith(EXT)) {
      const info = await stat(path.join(dir, e.name));
      out.drawings.push({ name: rel.slice(0, -EXT.length), updatedAt: info.mtimeMs, size: info.size });
    }
  }
}

// Mọi route bên dưới làm việc trong req.space: không gian của người đang đăng nhập (chế độ
// tài khoản) hoặc DRAWINGS_DIR (chế độ máy cá nhân).
app.get("/api/drawings", async (req, res) => {
  const out = { folders: [], drawings: [] };
  await walk(req.space.root, "", out);
  out.drawings.sort((a, b) => b.updatedAt - a.updatedAt);
  // Chế độ tài khoản không lộ đường dẫn trên server.
  res.json(ACCOUNTS ? out : { dir: req.space.root, ...out });
});

// Chế độ tài khoản giữ ảnh riêng trong .images (xem images.js): bản vẽ gửi đi và lưu xuống không
// kèm ảnh, trình duyệt tải từng ảnh một lần qua /api/images. Chế độ máy cá nhân giữ ảnh ngay
// trong file .excalidraw như cũ, để file vẫn mở được trên excalidraw.com.
const SPLIT_IMAGES = ACCOUNTS;

app.get("/api/drawings/:name", async (req, res) => {
  const { space } = req;
  const file = space.fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Drawing not found" });
  let text = await readFile(file, "utf8");
  // Bản vẽ còn ảnh nhúng (bản cũ, hay file chép vào): chuyển ảnh ra kho một lần và ghi lại
  // file gọn hơn, giữ nguyên thời điểm sửa để danh sách không đổi thứ tự.
  if (SPLIT_IMAGES && text.includes('"dataURL"')) {
    const data = JSON.parse(text);
    const { moved, bytes } = await space.images.takeInline(data);
    if (moved) {
      const { mtime } = await stat(file);
      text = JSON.stringify(data);
      await writeDrawing(file, text);
      await utimes(file, mtime, mtime);
      space.grow(bytes);
    }
  }
  res.type("json").send(text);
});

app.put("/api/drawings/:name", async (req, res) => {
  const { space } = req;
  const file = space.fileOf(req.drawing);
  // ?create=1: tạo mới, không được ghi đè bản vẽ đang có.
  if (req.query.create) {
    if (existsSync(file)) return res.status(409).json({ error: "A drawing with that name already exists" });
  } else if (!existsSync(path.dirname(file))) {
    // Lưu thường thì không tạo thư mục: nếu thư mục vừa bị đổi tên hay xóa, một lần lưu
    // đến muộn sẽ báo lỗi thay vì tạo lại thư mục cũ.
    return res.status(404).json({ error: "The folder of this drawing no longer exists" });
  }
  // Trình duyệt cũ (chưa tải lại trang sau khi cập nhật) có thể vẫn gửi kèm ảnh: chuyển ra kho.
  if (SPLIT_IMAGES) space.grow((await space.images.takeInline(req.body)).bytes);
  // Ghi gọn, không thụt dòng: file nhỏ hơn và ghi nhanh hơn.
  const text = JSON.stringify(req.body);
  const delta = await roomFor(req, res, file, text);
  if (delta === null) return;
  if (req.query.create) await mkdir(path.dirname(file), { recursive: true });
  // Không giữ được bản cũ (ví dụ đầy đĩa) thì vẫn phải lưu bản mới.
  await space.versions.save(req.drawing, file).catch((err) => console.error("Could not keep a version:", err.message));
  await writeDrawing(file, text);
  space.grow(delta);
  res.json({ ok: true, savedAt: Date.now() });
});

app.get("/api/drawings/:name/versions", async (req, res) => {
  res.json({ versions: await req.space.versions.list(req.drawing) });
});

app.get("/api/drawings/:name/versions/:at", async (req, res) => {
  const text = await req.space.versions.read(req.drawing, req.params.at);
  if (text === null) return res.status(404).json({ error: "Version not found" });
  res.type("json").send(text);
});

// Khôi phục bản cũ. Bản hiện tại được giữ lại trước, nên khôi phục nhầm vẫn quay lại được.
app.post("/api/drawings/:name/versions/:at/restore", async (req, res) => {
  const { space } = req;
  const file = space.fileOf(req.drawing);
  let text = await space.versions.read(req.drawing, req.params.at);
  if (text === null || !existsSync(file)) return res.status(404).json({ error: "Version not found" });
  if (SPLIT_IMAGES && text.includes('"dataURL"')) {
    const data = JSON.parse(text);
    space.grow((await space.images.takeInline(data)).bytes);
    text = JSON.stringify(data);
  }
  const delta = await roomFor(req, res, file, text);
  if (delta === null) return;
  await space.versions.save(req.drawing, file, true);
  await writeDrawing(file, text);
  space.grow(delta);
  res.json({ ok: true });
});

// Ảnh của bản vẽ (chế độ tài khoản). id do Excalidraw đặt theo nội dung ảnh và không bao giờ
// bị ghi đè, nên trình duyệt được giữ lại lâu dài. HEAD cho biết ảnh đã có chưa.
app.get("/api/images/:id", (req, res) => {
  const found = req.space.images.find(req.params.id);
  if (!found) return res.status(404).json({ error: "Image not found" });
  res.set({
    "Cache-Control": "private, max-age=31536000, immutable",
    // Ảnh SVG mở thẳng trên trang này không được chạy script.
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  res.type(found.mime);
  res.sendFile(found.file, { dotfiles: "allow" });
});

app.put("/api/images/:id", express.raw({ type: () => true, limit: "25mb" }), async (req, res) => {
  const { id } = req.params;
  const mime = imageMime(req.get("content-type"));
  if (!IMAGE_ID.test(id) || !mime || !Buffer.isBuffer(req.body) || !req.body.length) {
    return res.status(400).json({ error: "Invalid image" });
  }
  const { images } = req.space;
  if (!images.find(id)) {
    if (QUOTA && (await req.space.usage()) + req.body.length > QUOTA) {
      return res.status(413).json({ error: `Your storage is full (${QUOTA_MB} MB).` });
    }
    req.space.grow(await images.put(id, mime, req.body));
  }
  res.json({ ok: true });
});

app.get("/api/search", async (req, res) => {
  const out = { folders: [], drawings: [] };
  await walk(req.space.root, "", out);
  out.drawings.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ results: await req.space.search(String(req.query.q || ""), out.drawings) });
});

// Đổi tên hoặc chuyển bản vẽ sang thư mục khác: "to" là đường dẫn mới đầy đủ.
app.post("/api/drawings/:name/rename", async (req, res) => {
  const { space } = req;
  const to = cleanPath(req.body?.to);
  if (!to) return res.status(400).json({ error: "Invalid new name" });
  const from = space.fileOf(req.drawing);
  if (!existsSync(from)) return res.status(404).json({ error: "Drawing not found" });
  if (await space.taken(from, space.fileOf(to))) {
    return res.status(409).json({ error: "A drawing with that name already exists there" });
  }
  await mkdir(path.dirname(space.fileOf(to)), { recursive: true });
  await rename(from, space.fileOf(to));
  await space.versions.moveDrawing(req.drawing, to);
  res.json({ ok: true, name: to });
});

app.delete("/api/drawings/:name", async (req, res) => {
  const { space } = req;
  const file = space.fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Drawing not found" });
  await space.moveToTrash(file, req.drawing, EXT);
  await space.versions.trashDrawing(req.drawing);
  res.json({ ok: true });
});

app.put("/api/folders/:folder", async (req, res) => {
  const dir = req.space.dirOf(req.folder);
  if (existsSync(dir)) return res.status(409).json({ error: "A folder with that name already exists" });
  await mkdir(dir, { recursive: true });
  res.json({ ok: true, path: req.folder });
});

// Đổi tên hoặc chuyển thư mục (cùng mọi thứ bên trong): "to" là đường dẫn mới đầy đủ.
app.post("/api/folders/:folder/rename", async (req, res) => {
  const { space } = req;
  const to = cleanPath(req.body?.to);
  if (!to) return res.status(400).json({ error: "Invalid folder name" });
  const from = space.dirOf(req.folder);
  if (!existsSync(from) || !(await stat(from)).isDirectory()) {
    return res.status(404).json({ error: "Folder not found" });
  }
  if (await space.isInside(to, req.folder)) {
    return res.status(400).json({ error: "Cannot move a folder into itself" });
  }
  if (await space.taken(from, space.dirOf(to))) {
    return res.status(409).json({ error: "A folder with that name already exists there" });
  }
  await mkdir(path.dirname(space.dirOf(to)), { recursive: true });
  await rename(from, space.dirOf(to));
  await space.versions.moveFolder(req.folder, to);
  res.json({ ok: true, path: to });
});

app.delete("/api/folders/:folder", async (req, res) => {
  const { space } = req;
  const dir = space.dirOf(req.folder);
  if (!existsSync(dir)) return res.status(404).json({ error: "Folder not found" });
  await space.moveToTrash(dir, req.folder);
  await space.versions.trashFolder(req.folder);
  res.json({ ok: true });
});

// Thư viện hình (library) dùng chung cho mọi bản vẽ (của cùng một người).
app.get("/api/library", async (req, res) => {
  const file = req.space.libraryFile;
  if (!existsSync(file)) return res.json({ libraryItems: [] });
  res.type("json").send(await readFile(file, "utf8"));
});

app.put("/api/library", async (req, res) => {
  const file = req.space.libraryFile;
  const text = JSON.stringify(req.body, null, 2);
  const delta = await roomFor(req, res, file, text);
  if (delta === null) return;
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
  req.space.grow(delta);
  res.json({ ok: true });
});

// File ảnh của các item trong thư viện hình. Excalidraw chỉ lưu phần tử trong thư viện,
// còn dữ liệu ảnh thì app tự giữ ở đây, mỗi ảnh 1 file JSON.
const FILE_ID = /^[\w-]{1,120}$/;

app.get("/api/library-files", async (req, res) => {
  const dir = req.space.libraryFilesDir;
  if (!existsSync(dir)) return res.json({});
  const names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  const files = {};
  for (const n of names) {
    try {
      const f = JSON.parse(await readFile(path.join(dir, n), "utf8"));
      if (f?.id && f?.dataURL) files[f.id] = f;
    } catch {
      // bỏ qua file hỏng, không làm hỏng cả thư viện
    }
  }
  res.json(files);
});

app.put("/api/library-files/:id", async (req, res) => {
  const { id } = req.params;
  const { dataURL, mimeType, created } = req.body || {};
  if (!FILE_ID.test(id) || typeof dataURL !== "string" || !dataURL.startsWith("data:")) {
    return res.status(400).json({ error: "Invalid image file" });
  }
  const dir = req.space.libraryFilesDir;
  const file = path.join(dir, `${id}.json`);
  const text = JSON.stringify({ id, mimeType, dataURL, created: created || Date.now() });
  const delta = await roomFor(req, res, file, text);
  if (delta === null) return;
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
  req.space.grow(delta);
  res.json({ ok: true });
});

// Model tách nền (@imgly/background-removal): lần đầu tải từ CDN của IMG.LY rồi giữ lại
// trong .cache, các lần sau phục vụ thẳng từ đĩa nên dùng được khi không có mạng.
const BG_VERSION = JSON.parse(
  await readFile(path.join(ROOT, "node_modules/@imgly/background-removal/package.json"), "utf8"),
).version;
const BG_CDN = `https://staticimgly.com/@imgly/background-removal-data/${BG_VERSION}/dist/`;
const BG_CACHE = path.join(ROOT, ".cache", "bg-removal", BG_VERSION);
const BG_TYPES = { ".json": "application/json", ".wasm": "application/wasm", ".mjs": "text/javascript" };

app.get("/bg-assets/*file", async (req, res) => {
  const rel = [].concat(req.params.file).join("/");
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(rel) || rel.split("/").includes("..")) {
    return res.status(400).json({ error: "Invalid path" });
  }
  const file = path.join(BG_CACHE, rel);
  res.type(BG_TYPES[path.extname(rel)] || "application/octet-stream");
  if (!existsSync(file)) {
    const upstream = await fetch(BG_CDN + rel);
    if (!upstream.ok) return res.status(upstream.status).json({ error: `CDN returned ${upstream.status}` });
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, Buffer.from(await upstream.arrayBuffer()));
    await rename(tmp, file);
  }
  res.sendFile(file, { dotfiles: "allow" }); // thư mục .cache bắt đầu bằng dấu chấm
});

app.use("/api", (_req, res) => res.status(404).json({ error: "No such API" }));

// Địa chỉ gốc của trang, dùng cho thẻ SEO (link xem trước, canonical) và sitemap.
const siteOrigin = (req) => PUBLIC_URL || `${req.protocol}://${req.get("host")}`;

// Chế độ máy cá nhân là đồ riêng, không cho máy tìm kiếm lập chỉ mục.
app.get("/robots.txt", (req, res) => {
  const lines = ACCOUNTS
    ? ["User-agent: *", "Allow: /", "Disallow: /api/", "Disallow: /auth/", "", `Sitemap: ${siteOrigin(req)}/sitemap.xml`]
    : ["User-agent: *", "Disallow: /"];
  res.type("text").send(lines.join("\n") + "\n");
});

app.get("/sitemap.xml", (req, res) => {
  const urls = ["/", "/privacy"].map((p) => `  <url><loc>${siteOrigin(req)}${p}</loc></url>`);
  res
    .type("application/xml")
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
});

if (existsSync(DIST_DIR)) {
  let indexHtml = null;
  const sendIndex = async (req, res) => {
    indexHtml ??= await readFile(path.join(DIST_DIR, "index.html"), "utf8");
    res.type("html").set("Cache-Control", "no-cache").send(indexHtml.replaceAll("__ORIGIN__", siteOrigin(req)));
  };
  app.get("/index.html", sendIndex);
  // extensions: /privacy trả về privacy.html (link chính sách khai báo với Google).
  // index: false để "/" đi qua sendIndex, nơi điền địa chỉ thật vào thẻ SEO.
  app.use(express.static(DIST_DIR, { extensions: ["html"], index: false }));
  app.get(/.*/, sendIndex);
} else {
  app.get(/.*/, (_req, res) =>
    res.status(503).type("text").send("The UI is not built yet. Run: npm run build"),
  );
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Server error" });
});

const URL_LOCAL = `http://localhost:${PORT}`;

// start.bat đặt OPEN_BROWSER=1 để mở trình duyệt sau khi server đã sẵn sàng.
function openBrowser() {
  if (!process.env.OPEN_BROWSER) return;
  const cmd = process.platform === "win32" ? "start \"\"" : process.platform === "darwin" ? "open" : "xdg-open";
  exec(`${cmd} ${URL_LOCAL}`);
}

const server = app.listen(PORT, HOST, () => {
  console.log(`Distit is running at ${URL_LOCAL}`);
  if (ACCOUNTS) {
    console.log(`Accounts mode for ${PUBLIC_URL}. Data is saved in: ${DATA_DIR}`);
    console.log(`Google sign-in: ${process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? "on" : "off"}`);
  } else {
    console.log(`Drawings are saved in: ${DRAWINGS_DIR}`);
  }
  openBrowser();
});

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`Port ${PORT} is in use. The server may already be running; open ${URL_LOCAL}`);
  openBrowser();
  process.exitCode = 1;
});
