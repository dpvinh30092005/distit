import express from "express";
import { exec } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Tên bản vẽ trở thành tên file, nên chặn mọi thứ có thể thoát khỏi thư mục drawings
// hoặc không hợp lệ trên Windows.
function cleanName(raw) {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").trim();
  if (!name || name.length > 120) return null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return null;
  if (name.startsWith(".") || name.endsWith(".")) return null;
  if (RESERVED.test(name)) return null;
  return name;
}

function fileOf(name) {
  return path.join(DRAWINGS_DIR, name + EXT);
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

const app = express();
app.use(express.json({ limit: "500mb" }));

app.param("name", (req, res, next, raw) => {
  const name = cleanName(raw);
  if (!name) return res.status(400).json({ error: "Tên bản vẽ không hợp lệ" });
  req.drawing = name;
  next();
});

app.get("/api/drawings", async (_req, res) => {
  const entries = await readdir(DRAWINGS_DIR, { withFileTypes: true });
  const drawings = await Promise.all(
    entries
      .filter((e) => e.isFile() && e.name.endsWith(EXT))
      .map(async (e) => {
        const info = await stat(path.join(DRAWINGS_DIR, e.name));
        return { name: e.name.slice(0, -EXT.length), updatedAt: info.mtimeMs, size: info.size };
      }),
  );
  drawings.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ dir: DRAWINGS_DIR, drawings });
});

app.get("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Không tìm thấy bản vẽ" });
  res.type("json").send(await readFile(file, "utf8"));
});

app.put("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  // ?create=1: tạo mới, không được ghi đè bản vẽ đang có.
  if (req.query.create && existsSync(file)) {
    return res.status(409).json({ error: "Đã có bản vẽ trùng tên" });
  }
  // Ghi ra file tạm rồi đổi tên, để mất điện giữa chừng không làm hỏng bản vẽ cũ.
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(req.body, null, 2), "utf8");
  await rename(tmp, file);
  res.json({ ok: true, savedAt: Date.now() });
});

app.post("/api/drawings/:name/rename", async (req, res) => {
  const to = cleanName(req.body?.to);
  if (!to) return res.status(400).json({ error: "Tên mới không hợp lệ" });
  const from = fileOf(req.drawing);
  if (!existsSync(from)) return res.status(404).json({ error: "Không tìm thấy bản vẽ" });
  // Windows không phân biệt hoa thường, nên đổi "a" thành "A" vẫn là cùng một file.
  const sameFile = to.toLowerCase() === req.drawing.toLowerCase();
  if (!sameFile && existsSync(fileOf(to))) {
    return res.status(409).json({ error: "Đã có bản vẽ trùng tên" });
  }
  await rename(from, fileOf(to));
  res.json({ ok: true, name: to });
});

// Xóa = chuyển vào drawings/.trash, không xóa hẳn, để còn lấy lại được.
app.delete("/api/drawings/:name", async (req, res) => {
  const file = fileOf(req.drawing);
  if (!existsSync(file)) return res.status(404).json({ error: "Không tìm thấy bản vẽ" });
  await mkdir(TRASH_DIR, { recursive: true });
  await rename(file, path.join(TRASH_DIR, `${req.drawing} (${stamp()})${EXT}`));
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
    return res.status(400).json({ error: "File ảnh không hợp lệ" });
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
    return res.status(400).json({ error: "Đường dẫn không hợp lệ" });
  }
  const file = path.join(BG_CACHE, rel);
  res.type(BG_TYPES[path.extname(rel)] || "application/octet-stream");
  if (!existsSync(file)) {
    const upstream = await fetch(BG_CDN + rel);
    if (!upstream.ok) return res.status(upstream.status).json({ error: `CDN trả về ${upstream.status}` });
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, Buffer.from(await upstream.arrayBuffer()));
    await rename(tmp, file);
  }
  res.sendFile(file, { dotfiles: "allow" }); // thư mục .cache bắt đầu bằng dấu chấm
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Không có API này" }));

if (existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(DIST_DIR, "index.html")));
} else {
  app.get(/.*/, (_req, res) =>
    res.status(503).type("text").send("Chưa build giao diện. Hãy chạy: npm run build"),
  );
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Lỗi máy chủ" });
});

const URL_LOCAL = `http://localhost:${PORT}`;

// start.bat đặt OPEN_BROWSER=1 để mở trình duyệt sau khi server đã sẵn sàng.
function openBrowser() {
  if (!process.env.OPEN_BROWSER) return;
  const cmd = process.platform === "win32" ? "start \"\"" : process.platform === "darwin" ? "open" : "xdg-open";
  exec(`${cmd} ${URL_LOCAL}`);
}

const server = app.listen(PORT, HOST, () => {
  console.log(`Distit đang chạy tại ${URL_LOCAL}`);
  console.log(`Bản vẽ được lưu ở: ${DRAWINGS_DIR}`);
  openBrowser();
});

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`Cổng ${PORT} đang được dùng. Có thể server đã chạy sẵn, hãy mở ${URL_LOCAL}`);
  openBrowser();
  process.exitCode = 1;
});
