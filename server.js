import express from "express";
import { exec } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sameEntry } from "./paths.js";
import { createSearch } from "./search.js";
import { createVersions } from "./versions.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5180;
// Chỉ nghe trên máy này. Đặt HOST=0.0.0.0 nếu muốn máy khác trong mạng LAN truy cập
// (lưu ý: app không có đăng nhập, ai vào được cũng sửa được bản vẽ).
const HOST = process.env.HOST || "127.0.0.1";
const DRAWINGS_DIR = path.resolve(process.env.DRAWINGS_DIR || path.join(ROOT, "drawings"));
const TRASH_DIR = path.join(DRAWINGS_DIR, ".trash");
const LIBRARY_FILE = path.join(DRAWINGS_DIR, "library.excalidrawlib");
const DIST_DIR = path.join(ROOT, "dist");
const EXT = ".excalidraw";

await mkdir(DRAWINGS_DIR, { recursive: true });

const keepRaw = Number(process.env.KEEP_VERSIONS || 50);
const versions = createVersions({
  root: path.join(DRAWINGS_DIR, ".versions"),
  trash: TRASH_DIR,
  keep: Number.isInteger(keepRaw) && keepRaw >= 0 ? keepRaw : 50,
  ext: EXT,
});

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

const parentOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const baseOf = (rel) => rel.slice(rel.lastIndexOf("/") + 1);
const dirOf = (rel) => path.join(DRAWINGS_DIR, ...rel.split("/"));
const fileOf = (rel) => dirOf(rel) + EXT;
// "to" đã có người ở chưa? Đổi tên chỉ khác hoa thường trên Windows/macOS thì "to" chính là
// "from", không tính là trùng; trên Linux thì đó là hai bản vẽ khác nhau và phải chặn.
const taken = async (from, to) => existsSync(to) && !(await sameEntry(from, to));
// child nằm trong folder? Khác hoa thường chỉ tính là trong khi hệ điều hành coi là cùng chỗ.
async function isInside(child, folder) {
  const head = child.slice(0, folder.length);
  if (child[folder.length] !== "/" || head.toLowerCase() !== folder.toLowerCase()) return false;
  return head === folder || sameEntry(dirOf(head), dirOf(folder));
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

// Xóa = chuyển vào drawings/.trash (giữ nguyên cây thư mục), để còn lấy lại được.
async function moveToTrash(src, rel, ext = "") {
  const dest = path.join(TRASH_DIR, ...parentOf(rel).split("/").filter(Boolean));
  await mkdir(dest, { recursive: true });
  await rename(src, path.join(dest, `${baseOf(rel)} (${stamp()})${ext}`));
}

// Ghi ra file tạm rồi đổi tên, để mất điện giữa chừng không làm hỏng bản vẽ cũ.
async function writeDrawing(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
}

const search = createSearch(fileOf);

const app = express();
app.use(express.json({ limit: "500mb" }));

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

app.get("/api/drawings", async (_req, res) => {
  const out = { folders: [], drawings: [] };
  await walk(DRAWINGS_DIR, "", out);
  out.drawings.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ dir: DRAWINGS_DIR, ...out });
});

app.get("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Drawing not found" });
  res.type("json").send(await readFile(file, "utf8"));
});

app.put("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  // ?create=1: tạo mới, không được ghi đè bản vẽ đang có.
  if (req.query.create) {
    if (existsSync(file)) return res.status(409).json({ error: "A drawing with that name already exists" });
    await mkdir(path.dirname(file), { recursive: true });
  } else if (!existsSync(path.dirname(file))) {
    // Lưu thường thì không tạo thư mục: nếu thư mục vừa bị đổi tên hay xóa, một lần lưu
    // đến muộn sẽ báo lỗi thay vì tạo lại thư mục cũ.
    return res.status(404).json({ error: "The folder of this drawing no longer exists" });
  }
  // Không giữ được bản cũ (ví dụ đầy đĩa) thì vẫn phải lưu bản mới.
  await versions.save(req.drawing, file).catch((err) => console.error("Could not keep a version:", err.message));
  await writeDrawing(file, JSON.stringify(req.body, null, 2));
  res.json({ ok: true, savedAt: Date.now() });
});

app.get("/api/drawings/:name/versions", async (req, res) => {
  res.json({ versions: await versions.list(req.drawing) });
});

app.get("/api/drawings/:name/versions/:at", async (req, res) => {
  const text = await versions.read(req.drawing, req.params.at);
  if (text === null) return res.status(404).json({ error: "Version not found" });
  res.type("json").send(text);
});

// Khôi phục bản cũ. Bản hiện tại được giữ lại trước, nên khôi phục nhầm vẫn quay lại được.
app.post("/api/drawings/:name/versions/:at/restore", async (req, res) => {
  const file = fileOf(req.drawing);
  const text = await versions.read(req.drawing, req.params.at);
  if (text === null || !existsSync(file)) return res.status(404).json({ error: "Version not found" });
  await versions.save(req.drawing, file, true);
  await writeDrawing(file, text);
  res.json({ ok: true });
});

app.get("/api/search", async (req, res) => {
  const out = { folders: [], drawings: [] };
  await walk(DRAWINGS_DIR, "", out);
  out.drawings.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ results: await search(String(req.query.q || ""), out.drawings) });
});

// Đổi tên hoặc chuyển bản vẽ sang thư mục khác: "to" là đường dẫn mới đầy đủ.
app.post("/api/drawings/:name/rename", async (req, res) => {
  const to = cleanPath(req.body?.to);
  if (!to) return res.status(400).json({ error: "Invalid new name" });
  const from = fileOf(req.drawing);
  if (!existsSync(from)) return res.status(404).json({ error: "Drawing not found" });
  if (await taken(from, fileOf(to))) {
    return res.status(409).json({ error: "A drawing with that name already exists there" });
  }
  await mkdir(path.dirname(fileOf(to)), { recursive: true });
  await rename(from, fileOf(to));
  await versions.moveDrawing(req.drawing, to);
  res.json({ ok: true, name: to });
});

app.delete("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Drawing not found" });
  await moveToTrash(file, req.drawing, EXT);
  await versions.trashDrawing(req.drawing);
  res.json({ ok: true });
});

app.put("/api/folders/:folder", async (req, res) => {
  const dir = dirOf(req.folder);
  if (existsSync(dir)) return res.status(409).json({ error: "A folder with that name already exists" });
  await mkdir(dir, { recursive: true });
  res.json({ ok: true, path: req.folder });
});

// Đổi tên hoặc chuyển thư mục (cùng mọi thứ bên trong): "to" là đường dẫn mới đầy đủ.
app.post("/api/folders/:folder/rename", async (req, res) => {
  const to = cleanPath(req.body?.to);
  if (!to) return res.status(400).json({ error: "Invalid folder name" });
  const from = dirOf(req.folder);
  if (!existsSync(from) || !(await stat(from)).isDirectory()) {
    return res.status(404).json({ error: "Folder not found" });
  }
  if (await isInside(to, req.folder)) {
    return res.status(400).json({ error: "Cannot move a folder into itself" });
  }
  if (await taken(from, dirOf(to))) {
    return res.status(409).json({ error: "A folder with that name already exists there" });
  }
  await mkdir(path.dirname(dirOf(to)), { recursive: true });
  await rename(from, dirOf(to));
  await versions.moveFolder(req.folder, to);
  res.json({ ok: true, path: to });
});

app.delete("/api/folders/:folder", async (req, res) => {
  const dir = dirOf(req.folder);
  if (!existsSync(dir)) return res.status(404).json({ error: "Folder not found" });
  await moveToTrash(dir, req.folder);
  await versions.trashFolder(req.folder);
  res.json({ ok: true });
});

// Thư viện hình (library) dùng chung cho mọi bản vẽ.
app.get("/api/library", async (_req, res) => {
  if (!existsSync(LIBRARY_FILE)) return res.json({ libraryItems: [] });
  res.type("json").send(await readFile(LIBRARY_FILE, "utf8"));
});

app.put("/api/library", async (req, res) => {
  const tmp = `${LIBRARY_FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(req.body, null, 2), "utf8");
  await rename(tmp, LIBRARY_FILE);
  res.json({ ok: true });
});

// File ảnh của các item trong thư viện hình. Excalidraw chỉ lưu phần tử trong thư viện,
// còn dữ liệu ảnh thì app tự giữ ở đây, mỗi ảnh 1 file JSON.
const LIBRARY_FILES_DIR = path.join(DRAWINGS_DIR, "library-files");
const FILE_ID = /^[\w-]{1,120}$/;

app.get("/api/library-files", async (_req, res) => {
  if (!existsSync(LIBRARY_FILES_DIR)) return res.json({});
  const names = (await readdir(LIBRARY_FILES_DIR)).filter((n) => n.endsWith(".json"));
  const files = {};
  for (const n of names) {
    try {
      const f = JSON.parse(await readFile(path.join(LIBRARY_FILES_DIR, n), "utf8"));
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
  await mkdir(LIBRARY_FILES_DIR, { recursive: true });
  const file = path.join(LIBRARY_FILES_DIR, `${id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ id, mimeType, dataURL, created: created || Date.now() }), "utf8");
  await rename(tmp, file);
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

if (existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(DIST_DIR, "index.html")));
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
  console.log(`Drawings are saved in: ${DRAWINGS_DIR}`);
  openBrowser();
});

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`Port ${PORT} is in use. The server may already be running; open ${URL_LOCAL}`);
  openBrowser();
  process.exitCode = 1;
});
