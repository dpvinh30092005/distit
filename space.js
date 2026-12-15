// Một "không gian" là một thư mục bản vẽ với đúng bố cục của DRAWINGS_DIR: cây thư mục bản vẽ,
// .trash, .versions, .images, library.excalidrawlib và library-files. Chế độ máy cá nhân có đúng một
// không gian (DRAWINGS_DIR); chế độ tài khoản thì mỗi người một không gian riêng.
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { createImages } from "./images.js";
import { sameEntry } from "./paths.js";
import { createSearch } from "./search.js";
import { createVersions } from "./versions.js";

// Dung lượng đã dùng được nhớ lại và cộng dồn khi ghi; cứ chừng này thì đếm lại từ đĩa
// (bản cũ trong .versions được thêm/tỉa mà không báo về đây).
const RECOUNT = 5 * 60_000;

export function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

const parentOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const baseOf = (rel) => rel.slice(rel.lastIndexOf("/") + 1);

// Đếm tổng số byte của cả cây (kể cả .trash, .versions) và số bản vẽ đang thấy được
// (không tính những gì nằm trong thư mục bắt đầu bằng dấu chấm).
export async function measure(root, ext) {
  let bytes = 0;
  let drawings = 0;
  async function walk(dir, visible) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      const shown = visible && !e.name.startsWith(".");
      if (e.isDirectory()) await walk(p, shown);
      else if (e.isFile()) {
        try {
          bytes += (await stat(p)).size;
        } catch {
          // file vừa bị dời đi giữa chừng
        }
        if (shown && e.name.endsWith(ext)) drawings++;
      }
    }
  }
  await walk(root, true);
  return { bytes, drawings };
}

export function createSpace({ root, keep, ext }) {
  const trash = path.join(root, ".trash");
  const dirOf = (rel) => path.join(root, ...rel.split("/"));
  const fileOf = (rel) => dirOf(rel) + ext;

  // "to" đã có người ở chưa? Đổi tên chỉ khác hoa thường trên Windows/macOS thì "to" chính là
  // "from", không tính là trùng; trên Linux thì đó là hai bản vẽ khác nhau và phải chặn.
  const taken = async (from, to) => existsSync(to) && !(await sameEntry(from, to));

  // child nằm trong folder? Khác hoa thường chỉ tính là trong khi hệ điều hành coi là cùng chỗ.
  async function isInside(child, folder) {
    const head = child.slice(0, folder.length);
    if (child[folder.length] !== "/" || head.toLowerCase() !== folder.toLowerCase()) return false;
    return head === folder || sameEntry(dirOf(head), dirOf(folder));
  }

  // Xóa = chuyển vào .trash (giữ nguyên cây thư mục), để còn lấy lại được.
  async function moveToTrash(src, rel, suffix = "") {
    const dest = path.join(trash, ...parentOf(rel).split("/").filter(Boolean));
    await mkdir(dest, { recursive: true });
    await rename(src, path.join(dest, `${baseOf(rel)} (${stamp()})${suffix}`));
  }

  let used = null;
  let usedAt = 0;

  const space = {
    root,
    trash,
    libraryFile: path.join(root, "library.excalidrawlib"),
    libraryFilesDir: path.join(root, "library-files"),
    dirOf,
    fileOf,
    taken,
    isInside,
    moveToTrash,
    versions: createVersions({ root: path.join(root, ".versions"), trash, keep, ext }),
    images: createImages(path.join(root, ".images")),
    search: createSearch(fileOf),
    // Số byte đang dùng, lấy từ bộ nhớ nếu còn mới.
    async usage() {
      if (used === null || Date.now() - usedAt > RECOUNT) await space.measure();
      return used;
    },
    // Ghi xong thì cộng phần chênh lệch, khỏi phải duyệt lại cả cây.
    grow(delta) {
      if (used !== null) used = Math.max(0, used + delta);
    },
    async measure() {
      const m = await measure(root, ext);
      used = m.bytes;
      usedAt = Date.now();
      return m;
    },
  };
  return space;
}

// Không gian của từng người dùng: <dir>/<userId>/. Giữ sẵn trong bộ nhớ theo id.
export function createSpaces({ dir, keep, ext }) {
  const cache = new Map();
  const dirOf = (id) => {
    // id do kho tài khoản tự sinh (chữ số hex), chặn thêm cho chắc.
    if (!/^[a-f0-9]{8,64}$/.test(id)) throw new Error("Invalid user id");
    return path.join(dir, id);
  };
  return {
    dirOf,
    async get(id) {
      let entry = cache.get(id);
      if (!entry) {
        const space = createSpace({ root: dirOf(id), keep, ext });
        const ready = mkdir(space.root, { recursive: true }).catch((err) => {
          cache.delete(id); // lần sau thử lại
          throw err;
        });
        entry = { space, ready };
        cache.set(id, entry);
      }
      await entry.ready;
      return entry.space;
    },
    forget(id) {
      cache.delete(id);
    },
  };
}
