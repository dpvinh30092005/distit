// Chế độ khách: mọi thứ lưu ngay trong trình duyệt (IndexedDB), không gửi lên server.
// Các hàm ở đây có cùng tên, cùng kết quả và cùng thông báo lỗi với API của server
// (server.js, versions.js, search.js), để api.js chỉ việc đổi chỗ gọi.

const DB_NAME = "distit-guest";
const KEEP = 50; // số bản cũ tối đa mỗi bản vẽ, như KEEP_VERSIONS mặc định của server
const GAP = 5 * 60_000;
const IDLE = 10 * 60_000;
const DAY = 24 * 3600_000;
const MAX_DEPTH = 10;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const RESERVED_DIRS = new Set(["library-files"]);

let opening = null;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("drawings", { keyPath: "name" }); // { name, text, updatedAt, size }
      d.createObjectStore("folders", { keyPath: "path" });
      d.createObjectStore("versions", { keyPath: ["name", "at"] }).createIndex("name", "name");
      d.createObjectStore("trash", { autoIncrement: true }); // bản vẽ đã xóa, phòng khi cần lấy lại
      d.createObjectStore("kv"); // "library": thư viện hình
      d.createObjectStore("libraryFiles", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const fail = (message) => {
  throw new Error(message);
};

const storageError = (err) =>
  err?.name === "QuotaExceededError"
    ? new Error("This browser has no room left for your drawings. Delete some, or sign in to save them on the server.")
    : err;

// Chạy fn trong một transaction; xong (đã ghi hẳn) mới trả kết quả. Bên trong fn chỉ được
// chờ các request IndexedDB, chờ thứ khác thì transaction tự đóng giữa chừng.
async function tx(names, mode, fn) {
  const t = (await db()).transaction(names, mode);
  const stores = Object.fromEntries(names.map((n) => [n, t.objectStore(n)]));
  const finished = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onabort = () => reject(t.error || new Error("Could not save in this browser"));
    t.onerror = () => reject(t.error);
  });
  let result;
  try {
    result = await fn(stores);
  } catch (err) {
    try {
      t.abort();
    } catch {
      // đã tự hủy
    }
    finished.catch(() => {});
    throw storageError(err);
  }
  try {
    await finished;
  } catch (err) {
    throw storageError(err);
  }
  return result;
}

// Cùng luật đặt tên như server (cleanSegment/cleanPath), để bản vẽ của khách chuyển lên
// tài khoản sau này vẫn hợp lệ.
function cleanSegment(raw) {
  const name = raw.normalize("NFC").trim();
  if (!name || name.length > 120) return null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return null;
  if (name.startsWith(".") || name.endsWith(".")) return null;
  if (RESERVED.test(name)) return null;
  return name;
}

function cleanPath(raw) {
  if (typeof raw !== "string") return null;
  const parts = raw.split("/").map(cleanSegment);
  if (!parts.length || parts.length > MAX_DEPTH || parts.some((p) => !p)) return null;
  if (RESERVED_DIRS.has(parts[0].toLowerCase())) return null;
  return parts.join("/");
}

const drawingName = (raw) => cleanPath(raw) || fail("Invalid drawing name");
const folderName = (raw) => cleanPath(raw) || fail("Invalid folder name");
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const under = (p, folder) => p.startsWith(`${folder}/`);
const textOf = (body) => (typeof body === "string" ? body : JSON.stringify(body));

const folderExists = async (folders, p) => !p || !!(await done(folders.get(p)));

// Như mkdir -p: tạo thư mục p cùng mọi thư mục cha.
async function makeFolders(folders, p) {
  const parts = p ? p.split("/") : [];
  for (let i = 1; i <= parts.length; i++) await done(folders.put({ path: parts.slice(0, i).join("/") }));
}

// ---- Lịch sử phiên bản (giống versions.js) ----

async function versionIds(versions, name) {
  const keys = await done(versions.index("name").getAllKeys(name));
  return keys.map((k) => k[1]).sort((a, b) => b - a);
}

async function prune(versions, name) {
  const days = new Set();
  let kept = 0;
  for (const at of await versionIds(versions, name)) {
    const day = new Date(at).toDateString();
    const old = Date.now() - at > DAY;
    if (kept >= KEEP || (old && days.has(day))) {
      await done(versions.delete([name, at]));
      continue;
    }
    if (old) days.add(day);
    kept++;
  }
}

// Giữ lại nội dung đang có của bản vẽ trước khi ghi đè. force: giữ ngay, không chờ 5 phút.
async function keepVersion(versions, current, force = false) {
  const at = current.updatedAt;
  const ids = await versionIds(versions, current.name);
  if (ids.includes(at)) return;
  const due = !ids.length || at - ids[0] >= GAP || Date.now() - at >= IDLE;
  if (!force && !due) return;
  await done(versions.put({ name: current.name, at, text: current.text }));
  await prune(versions, current.name);
}

async function moveVersions(versions, from, to) {
  const all = await done(versions.index("name").getAll(from));
  for (const v of all) {
    await done(versions.delete([from, v.at]));
    await done(versions.put({ ...v, name: to }));
  }
}

async function dropVersions(versions, name) {
  for (const at of await versionIds(versions, name)) await done(versions.delete([name, at]));
}

// ---- Bản vẽ và thư mục ----

export async function listDrawings() {
  return tx(["drawings", "folders"], "readonly", async ({ drawings, folders }) => {
    const all = await done(drawings.getAll());
    const dirs = await done(folders.getAllKeys());
    return {
      folders: dirs.sort((a, b) => a.localeCompare(b)),
      drawings: all
        .map(({ name, updatedAt, size }) => ({ name, updatedAt, size }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    };
  });
}

export async function loadDrawing(raw) {
  const name = drawingName(raw);
  const d = await tx(["drawings"], "readonly", ({ drawings }) => done(drawings.get(name)));
  if (!d) fail("Drawing not found");
  return JSON.parse(d.text);
}

async function write(raw, body, create) {
  const name = drawingName(raw);
  const text = textOf(body);
  const savedAt = Date.now();
  await tx(["drawings", "folders", "versions"], "readwrite", async ({ drawings, folders, versions }) => {
    const current = await done(drawings.get(name));
    if (create) {
      if (current) fail("A drawing with that name already exists");
      await makeFolders(folders, parentOf(name));
    } else if (!(await folderExists(folders, parentOf(name)))) {
      // Lưu đến muộn sau khi thư mục đã bị đổi tên hay xóa: báo lỗi, không tạo lại thư mục cũ.
      fail("The folder of this drawing no longer exists");
    }
    if (current) await keepVersion(versions, current);
    await done(drawings.put({ name, text, updatedAt: savedAt, size: text.length }));
  });
  return { ok: true, savedAt };
}

export const saveDrawing = (name, body) => write(name, body, false);
export const createDrawing = (name, body) => write(name, body, true);

export async function renameDrawing(raw, rawTo) {
  const name = drawingName(raw);
  const to = cleanPath(rawTo) || fail("Invalid new name");
  await tx(["drawings", "folders", "versions"], "readwrite", async ({ drawings, folders, versions }) => {
    const d = (await done(drawings.get(name))) || fail("Drawing not found");
    if (to === name) return;
    if (await done(drawings.get(to))) fail("A drawing with that name already exists there");
    await makeFolders(folders, parentOf(to));
    await done(drawings.delete(name));
    await done(drawings.put({ ...d, name: to }));
    await moveVersions(versions, name, to);
  });
  return { ok: true, name: to };
}

export async function trashDrawing(raw) {
  const name = drawingName(raw);
  await tx(["drawings", "versions", "trash"], "readwrite", async ({ drawings, versions, trash }) => {
    const d = (await done(drawings.get(name))) || fail("Drawing not found");
    await done(drawings.delete(name));
    await done(trash.add({ ...d, deletedAt: Date.now() }));
    await dropVersions(versions, name);
  });
  return { ok: true };
}

export async function createFolder(raw) {
  const path = folderName(raw);
  await tx(["folders"], "readwrite", async ({ folders }) => {
    if (await done(folders.get(path))) fail("A folder with that name already exists");
    await makeFolders(folders, path);
  });
  return { ok: true, path };
}

export async function renameFolder(raw, rawTo) {
  const from = folderName(raw);
  const to = folderName(rawTo);
  await tx(["drawings", "folders", "versions"], "readwrite", async ({ drawings, folders, versions }) => {
    if (!(await done(folders.get(from)))) fail("Folder not found");
    if (to === from || under(to, from)) fail("Cannot move a folder into itself");
    if (await done(folders.get(to))) fail("A folder with that name already exists there");
    await makeFolders(folders, parentOf(to));
    const moved = (p) => to + p.slice(from.length);
    for (const p of await done(folders.getAllKeys())) {
      if (p !== from && !under(p, from)) continue;
      await done(folders.delete(p));
      await done(folders.put({ path: moved(p) }));
    }
    for (const d of await done(drawings.getAll())) {
      if (!under(d.name, from)) continue;
      await done(drawings.delete(d.name));
      await done(drawings.put({ ...d, name: moved(d.name) }));
      await moveVersions(versions, d.name, moved(d.name));
    }
  });
  return { ok: true, path: to };
}

export async function trashFolder(raw) {
  const path = folderName(raw);
  await tx(["drawings", "folders", "versions", "trash"], "readwrite", async (s) => {
    if (!(await done(s.folders.get(path)))) fail("Folder not found");
    for (const p of await done(s.folders.getAllKeys())) {
      if (p === path || under(p, path)) await done(s.folders.delete(p));
    }
    for (const d of await done(s.drawings.getAll())) {
      if (!under(d.name, path)) continue;
      await done(s.drawings.delete(d.name));
      await done(s.trash.add({ ...d, deletedAt: Date.now() }));
      await dropVersions(s.versions, d.name);
    }
  });
  return { ok: true };
}

// ---- Phiên bản ----

export async function listVersions(raw) {
  const name = drawingName(raw);
  return { versions: await tx(["versions"], "readonly", ({ versions }) => versionIds(versions, name)) };
}

export async function loadVersion(raw, at) {
  const name = drawingName(raw);
  const v = await tx(["versions"], "readonly", ({ versions }) => done(versions.get([name, Number(at)])));
  if (!v) fail("Version not found");
  return JSON.parse(v.text);
}

export async function restoreVersion(raw, at) {
  const name = drawingName(raw);
  await tx(["drawings", "versions"], "readwrite", async ({ drawings, versions }) => {
    const v = await done(versions.get([name, Number(at)]));
    const current = await done(drawings.get(name));
    if (!v || !current) fail("Version not found");
    // Giữ bản hiện tại trước, nên khôi phục nhầm vẫn quay lại được.
    await keepVersion(versions, current, true);
    await done(drawings.put({ name, text: v.text, updatedAt: Date.now(), size: v.text.length }));
  });
  return { ok: true };
}

// ---- Tìm kiếm (giống search.js) ----

const fold = (text) =>
  Array.from(text, (c) => {
    const f = c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace("đ", "d");
    return f.length === c.length ? f : c;
  }).join("");
const tidy = (text) => text.normalize("NFC").replace(/\s+/g, " ").trim();

function textsOf(d) {
  try {
    return (JSON.parse(d.text).elements || []).flatMap((e) => {
      if (e.isDeleted) return [];
      const raw = e.type === "text" ? e.originalText || e.text : e.type === "frame" ? e.name : "";
      const text = tidy(raw || "");
      return text ? [{ id: e.id, text, folded: fold(text) }] : [];
    });
  } catch {
    return [];
  }
}

export async function searchDrawings(query, signal) {
  const q = fold(tidy(String(query || "")));
  if (!q) return { results: [] };
  const all = await tx(["drawings"], "readonly", ({ drawings }) => done(drawings.getAll()));
  all.sort((a, b) => b.updatedAt - a.updatedAt);
  const results = [];
  for (const d of all) {
    if (signal?.aborted) throw new DOMException("Search cancelled", "AbortError");
    const hits = textsOf(d).filter((t) => t.folded.includes(q));
    const base = d.name.slice(d.name.lastIndexOf("/") + 1);
    if (!hits.length && !fold(tidy(base)).includes(q)) continue;
    const matches = hits.slice(0, 5).map((t) => {
      const at = t.folded.indexOf(q);
      const from = Math.max(0, at - 30);
      const end = at + q.length;
      return {
        id: t.id,
        before: (from ? "…" : "") + t.text.slice(from, at),
        match: t.text.slice(at, end),
        after: t.text.slice(end, end + 60) + (t.text.length > end + 60 ? "…" : ""),
      };
    });
    results.push({ name: d.name, total: hits.length, matches });
    if (results.length >= 50) break;
  }
  return { results };
}

// ---- Thư viện hình ----

export async function loadLibrary() {
  const text = await tx(["kv"], "readonly", ({ kv }) => done(kv.get("library")));
  return text ? JSON.parse(text) : { libraryItems: [] };
}

export async function saveLibrary(body) {
  await tx(["kv"], "readwrite", ({ kv }) => done(kv.put(textOf(body), "library")));
  return { ok: true };
}

export async function loadLibraryFiles() {
  const all = await tx(["libraryFiles"], "readonly", ({ libraryFiles }) => done(libraryFiles.getAll()));
  return Object.fromEntries(all.filter((f) => f.id && f.dataURL).map((f) => [f.id, f]));
}

export async function saveLibraryFile(file) {
  const { id, dataURL, mimeType, created } = file || {};
  if (!/^[\w-]{1,120}$/.test(id || "") || typeof dataURL !== "string" || !dataURL.startsWith("data:")) {
    fail("Invalid image file");
  }
  await tx(["libraryFiles"], "readwrite", ({ libraryFiles }) =>
    done(libraryFiles.put({ id, mimeType, dataURL, created: created || Date.now() })),
  );
  return { ok: true };
}

// Xin trình duyệt đừng tự xóa dữ liệu này khi thiếu chỗ (không phải trình duyệt nào cũng đồng ý).
export async function keepStorage() {
  try {
    return (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}
