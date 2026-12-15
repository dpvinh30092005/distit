// Kho tài khoản và phiên đăng nhập: vài chục người dùng nên chỉ cần file JSON trong DATA_DIR.
// Mọi thứ nằm trong bộ nhớ; mỗi lần đổi thì ghi lại cả file (ghi file tạm rồi đổi tên),
// các lần ghi cùng một file được xếp hàng để không giẫm lên nhau.
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const SESSION_MS = 30 * 24 * 3600_000;
const SEEN_EVERY = 60_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

// Email luôn được cắt khoảng trắng và viết thường trước khi so sánh hay lưu.
export function normEmail(raw) {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

async function load(file, fallback) {
  if (!existsSync(file)) return fallback;
  // File hỏng thì dừng hẳn, không được âm thầm coi như chưa có ai.
  return JSON.parse(await readFile(file, "utf8"));
}

// Trả về hàm save(): ghi nội dung mới nhất của snapshot(). Gọi nhiều lần khi một lần ghi
// đang chờ đến lượt thì chỉ ghi một lần (lúc đó nó đã lấy bản mới nhất).
function writer(file, snapshot) {
  let chain = Promise.resolve();
  let queued = null;
  return function save() {
    if (queued) return queued;
    const run = chain.then(async () => {
      queued = null;
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(snapshot(), null, 2), { encoding: "utf8", mode: 0o600 });
      await rename(tmp, file);
    });
    queued = run;
    chain = run.catch((err) => console.error(`Could not save ${path.basename(file)}:`, err.message));
    return run;
  };
}

export async function createStore(dir) {
  await mkdir(dir, { recursive: true });
  const usersFile = path.join(dir, "users.json");
  const sessionsFile = path.join(dir, "sessions.json");
  const users = (await load(usersFile, { users: [] })).users;
  // Chỉ lưu sha256 của token: lộ file này cũng không dùng được để đăng nhập.
  const sessions = new Map(Object.entries((await load(sessionsFile, { sessions: {} })).sessions));
  const saveUsers = writer(usersFile, () => ({ users }));
  const saveSessions = writer(sessionsFile, () => ({ sessions: Object.fromEntries(sessions) }));

  const byId = (id) => users.find((u) => u.id === id) || null;
  const byEmail = (email) => users.find((u) => u.email === email) || null;
  const byGoogleSub = (sub) => users.find((u) => u.googleSub === sub) || null;

  // Dọn phiên hết hạn hoặc của người đã bị xóa.
  function sweep() {
    const now = Date.now();
    let changed = false;
    for (const [hash, s] of sessions) {
      if (s.expiresAt <= now || !byId(s.userId)) {
        sessions.delete(hash);
        changed = true;
      }
    }
    if (changed) saveSessions();
  }
  sweep();
  setInterval(sweep, 3600_000).unref();

  function newId() {
    let id;
    do id = randomBytes(10).toString("hex");
    while (byId(id));
    return id;
  }

  function dropSessionsOf(userId) {
    let changed = false;
    for (const [hash, s] of sessions) {
      if (s.userId === userId) {
        sessions.delete(hash);
        changed = true;
      }
    }
    return changed ? saveSessions() : Promise.resolve();
  }

  return {
    users: () => users,
    byId,
    byEmail,
    byGoogleSub,

    // Trả về null nếu email đã có người dùng. Tài khoản đầu tiên là admin. Kiểm tra và thêm
    // diễn ra liền một mạch (không có await ở giữa), nên hai lần đăng ký cùng lúc không thể
    // cùng thành admin hay cùng lấy một email.
    async createUser({ email, name, passwordHash, googleSub }) {
      if (byEmail(email)) return null;
      const now = Date.now();
      const user = {
        id: newId(),
        email,
        name,
        role: users.length ? "user" : "admin",
        disabled: false,
        ...(passwordHash && { passwordHash }),
        ...(googleSub && { googleSub }),
        createdAt: now,
        lastSeenAt: now,
      };
      users.push(user);
      try {
        await saveUsers();
      } catch (err) {
        users.splice(users.indexOf(user), 1);
        throw err;
      }
      return user;
    },

    async updateUser(id, patch) {
      const user = byId(id);
      if (!user) return null;
      Object.assign(user, patch);
      if (patch.disabled) await dropSessionsOf(id);
      await saveUsers();
      return user;
    },

    async deleteUser(id) {
      const i = users.findIndex((u) => u.id === id);
      if (i < 0) return;
      users.splice(i, 1);
      await dropSessionsOf(id);
      await saveUsers();
    },

    // Tạo phiên mới, trả về token (chỉ nằm trong cookie của người dùng).
    async createSession(userId) {
      const token = randomBytes(32).toString("base64url");
      sessions.set(sha256(token), { userId, expiresAt: Date.now() + SESSION_MS });
      await saveSessions();
      return token;
    },

    // Người dùng của token, hoặc null. Không lọc tài khoản bị khóa: nơi gọi tự quyết.
    sessionUser(token) {
      const hash = sha256(token);
      const s = sessions.get(hash);
      if (!s) return null;
      const user = byId(s.userId);
      const now = Date.now();
      if (s.expiresAt <= now || !user) {
        sessions.delete(hash);
        saveSessions();
        return null;
      }
      // Cập nhật "lần cuối thấy" tối đa mỗi phút một lần, đỡ ghi file liên tục.
      if (now - (user.lastSeenAt || 0) >= SEEN_EVERY) {
        user.lastSeenAt = now;
        saveUsers();
      }
      return user;
    },

    dropSession(token) {
      if (sessions.delete(sha256(token))) return saveSessions();
      return Promise.resolve();
    },

    dropSessionsOf,
  };
}
