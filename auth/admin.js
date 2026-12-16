// Trang quản trị: xem, khóa/mở, đổi quyền và xóa người dùng. Chỉ admin được gọi.
import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { stamp } from "../space.js";
import { ONLINE_MS } from "./presence.js";

const NOT_SELF = "You can't do that to your own account.";
const LAST_ADMIN = "There must always be at least one enabled admin.";

const DAY = 24 * 3600_000;

export function mountAdmin(app, { store, spaces, deletedDir, presence }) {
  app.use("/api/admin", (req, res, next) => {
    if (req.user?.role !== "admin") return res.status(403).json({ error: "Only an admin can do that." });
    next();
  });

  async function describe(user) {
    const { bytes, drawings } = await (await spaces.get(user.id)).measure();
    const providers = [];
    if (user.passwordHash) providers.push("password");
    if (user.googleSub) providers.push("google");
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      disabled: !!user.disabled,
      providers,
      createdAt: user.createdAt,
      lastSeenAt: user.lastSeenAt,
      drawings,
      bytes,
    };
  }

  // Số tài khoản có dùng app trong từng khoảng thời gian (theo lastSeenAt), và số khách.
  function stats() {
    const now = Date.now();
    const seenWithin = (ms) =>
      store.users().filter((u) => !u.disabled && Number.isFinite(u.lastSeenAt) && now - u.lastSeenAt <= ms).length;
    return {
      accounts: {
        total: store.users().length,
        online: seenWithin(ONLINE_MS),
        day: seenWithin(DAY),
        week: seenWithin(7 * DAY),
      },
      guests: presence.guestStats(),
    };
  }

  // Sau khi đổi (hoặc bỏ đi) tài khoản id thì còn admin nào đang hoạt động không?
  function adminLeft(id, after) {
    return store.users().some((u) => {
      const v = u.id === id ? after : u;
      return v && v.role === "admin" && !v.disabled;
    });
  }

  app.get("/api/admin/users", async (_req, res) => {
    const users = await Promise.all(store.users().map(describe));
    res.json({ users, totalBytes: users.reduce((sum, u) => sum + u.bytes, 0), stats: stats() });
  });

  app.patch("/api/admin/users/:id", async (req, res) => {
    const user = store.byId(req.params.id);
    if (!user) return res.status(404).json({ error: "No such user." });
    const { disabled, role } = req.body || {};
    if (disabled !== undefined && typeof disabled !== "boolean") {
      return res.status(400).json({ error: "disabled must be true or false." });
    }
    if (role !== undefined && role !== "admin" && role !== "user") {
      return res.status(400).json({ error: "role must be admin or user." });
    }
    const patch = {};
    if (disabled !== undefined) patch.disabled = disabled;
    if (role !== undefined) patch.role = role;
    if (user.id === req.user.id && (patch.disabled === true || patch.role === "user")) {
      return res.status(400).json({ error: NOT_SELF });
    }
    if (!adminLeft(user.id, { ...user, ...patch })) return res.status(400).json({ error: LAST_ADMIN });
    res.json({ user: await describe(await store.updateUser(user.id, patch)) });
  });

  // Không xóa hẳn: không gian của người đó được dời sang DATA_DIR/deleted/<id> (<thời điểm>)/.
  app.delete("/api/admin/users/:id", async (req, res) => {
    const user = store.byId(req.params.id);
    if (!user) return res.status(404).json({ error: "No such user." });
    if (user.id === req.user.id) return res.status(400).json({ error: NOT_SELF });
    if (!adminLeft(user.id, null)) return res.status(400).json({ error: LAST_ADMIN });
    // Cắt phiên trước để không còn yêu cầu nào ghi vào không gian đang dời đi.
    await store.dropSessionsOf(user.id);
    spaces.forget(user.id);
    const src = spaces.dirOf(user.id);
    if (existsSync(src)) {
      await mkdir(deletedDir, { recursive: true });
      await rename(src, path.join(deletedDir, `${user.id} (${stamp()})`));
    }
    await store.deleteUser(user.id);
    res.json({ ok: true });
  });
}
