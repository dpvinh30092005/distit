// Lịch sử phiên bản của bản vẽ, giữ ngay trên đĩa.
// Trước khi ghi đè, bản đang có được nén vào <root>/<đường dẫn>.excalidraw/<mtime>.json.gz.
// Đang vẽ liên tục thì 5 phút giữ một bản; nghỉ hơn 10 phút rồi vẽ lại thì luôn giữ bản trước đó.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { sameEntry } from "./paths.js";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const GAP = 5 * 60_000;
const IDLE = 10 * 60_000;
const DAY = 24 * 3600_000;
const FILE = /^(\d{10,16})\.json\.gz$/;

// root: thư mục .versions, trash: thư mục .trash, keep: số bản tối đa mỗi bản vẽ (0 = không giữ).
export function createVersions({ root, trash, keep, ext }) {
  // Đuôi .excalidraw để lịch sử của bản vẽ "A/b" không lẫn với thư mục "A/b".
  const drawingDir = (rel) => path.join(root, ...`${rel}${ext}`.split("/"));
  const folderDir = (rel) => path.join(root, ...rel.split("/"));
  const fileFor = (rel, at) => path.join(drawingDir(rel), `${at}.json.gz`);

  // Các bản cũ, mới nhất trước. Mỗi bản gọi bằng thời điểm nó được lưu (ms).
  async function list(rel) {
    const dir = drawingDir(rel);
    if (!existsSync(dir)) return [];
    const ids = (await readdir(dir)).map((n) => FILE.exec(n)?.[1]).filter(Boolean);
    return ids.map(Number).sort((a, b) => b - a);
  }

  // Tỉa bớt: 24 giờ gần nhất giữ hết, cũ hơn thì mỗi ngày một bản (bản cuối ngày).
  async function prune(rel) {
    const days = new Set();
    let kept = 0;
    for (const at of await list(rel)) {
      const day = new Date(at).toDateString();
      const old = Date.now() - at > DAY;
      if (kept >= keep || (old && days.has(day))) {
        await rm(fileFor(rel, at), { force: true });
        continue;
      }
      if (old) days.add(day);
      kept++;
    }
  }

  // Giữ lại nội dung đang có của file. force: giữ ngay, không chờ đủ 5 phút.
  async function save(rel, file, force = false) {
    if (!keep || !existsSync(file)) return;
    const at = Math.round((await stat(file)).mtimeMs);
    const ids = await list(rel);
    if (ids.includes(at)) return;
    const due = !ids.length || at - ids[0] >= GAP || Date.now() - at >= IDLE;
    if (!force && !due) return;
    await mkdir(drawingDir(rel), { recursive: true });
    const dest = fileFor(rel, at);
    const tmp = `${dest}.${process.pid}.tmp`;
    await writeFile(tmp, await gzip(await readFile(file)));
    await rename(tmp, dest);
    await prune(rel);
  }

  async function read(rel, at) {
    if (!/^\d{10,16}$/.test(at)) return null;
    const file = fileFor(rel, at);
    return existsSync(file) ? (await gunzip(await readFile(file))).toString("utf8") : null;
  }

  // Bản cũ đi theo bản vẽ khi đổi tên, chuyển chỗ hay vào thùng rác. Lỗi ở đây không được làm
  // hỏng việc chính: file bản vẽ đã dời xong rồi.
  async function move(from, to) {
    try {
      if (from === to || !existsSync(from)) return;
      // Còn sót lịch sử của một bản vẽ cũ trùng tên (bị xóa ngoài app) thì dẹp sang thùng rác.
      if (existsSync(to) && !(await sameEntry(from, to))) await toTrash(to);
      await mkdir(path.dirname(to), { recursive: true });
      await rename(from, to);
    } catch (err) {
      console.error("Could not move the version history:", err.message);
    }
  }
  const toTrash = (dir) =>
    move(dir, path.join(trash, ".versions", `${path.relative(root, dir)} (${Date.now()})`));

  return {
    list,
    save,
    read,
    moveDrawing: (from, to) => move(drawingDir(from), drawingDir(to)),
    moveFolder: (from, to) => move(folderDir(from), folderDir(to)),
    trashDrawing: (rel) => toTrash(drawingDir(rel)),
    trashFolder: (rel) => toTrash(folderDir(rel)),
  };
}
