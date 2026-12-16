// Chế độ tài khoản (AUTH=1): đăng ký/đăng nhập bằng email + mật khẩu hoặc Google, phiên
// đăng nhập bằng cookie, chặn yêu cầu từ trang khác, và gắn không gian riêng cho từng người.
import express from "express";
import { mountAdmin } from "./admin.js";
import { mountGoogle } from "./google.js";
import { createLimiter, readCookie } from "./http.js";
import { createPresence } from "./presence.js";
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from "./password.js";
import { createStore, normEmail, publicUser, SESSION_MS } from "./store.js";

const COOKIE = "distit_session";
const TOO_MANY = "Too many attempts. Try again in a few minutes.";
const WRONG = "Wrong email or password.";
const DISABLED = "This account is disabled.";

// publicUrl: origin dạng "https://distit.dpvinh.store". google: { clientId, clientSecret } hoặc null.
export async function createAccounts({ dataDir, publicUrl, google, spaces, deletedDir }) {
  const store = await createStore(dataDir);
  const presence = await createPresence(dataDir);
  const origin = new URL(publicUrl).origin;
  const secure = new URL(publicUrl).protocol === "https:";
  const cookieOpts = { httpOnly: true, sameSite: "lax", secure, path: "/" };

  const loginByIp = createLimiter({ max: 10, windowMs: 15 * 60_000 });
  const loginByEmail = createLimiter({ max: 10, windowMs: 15 * 60_000 });
  const signupByIp = createLimiter({ max: 5, windowMs: 3600_000 });
  const pingByIp = createLimiter({ max: 600, windowMs: 15 * 60_000 });
  const guestByIp = createLimiter({ max: 10, windowMs: 3600_000 });

  async function startSession(res, user) {
    const token = await store.createSession(user.id);
    res.cookie(COOKIE, token, { ...cookieOpts, maxAge: SESSION_MS });
  }

  function currentUser(req) {
    const token = readCookie(req, COOKIE);
    return token ? store.sessionUser(token) : null;
  }

  // Phần công khai: chặn khác origin, các route /api/auth/* và /auth/*.
  function mount(app) {
    // Yêu cầu thay đổi dữ liệu mà đến từ trang khác (Origin khác PUBLIC_URL) thì từ chối.
    app.use(["/api", "/auth"], (req, res, next) => {
      if (req.method === "GET" || req.method === "HEAD") return next();
      const from = req.headers.origin;
      if (from && from !== origin) {
        return res.status(403).json({ error: "This request came from another site and was refused." });
      }
      next();
    });

    const json = express.json({ limit: "16kb" });

    app.get("/api/auth/me", (req, res) => {
      const user = currentUser(req);
      res.json({ mode: "accounts", google: !!google, user: user && !user.disabled ? publicUser(user) : null });
    });

    app.post("/api/auth/signup", json, async (req, res) => {
      const ip = req.ip;
      if (signupByIp.blocked(ip)) return res.status(429).json({ error: TOO_MANY });
      const { email: rawEmail, password, name: rawName } = req.body || {};
      const email = normEmail(rawEmail);
      if (!email) return res.status(400).json({ error: "Enter a valid email address." });
      if (typeof password !== "string" || password.length < PASSWORD_MIN) {
        return res.status(400).json({ error: `Password must be at least ${PASSWORD_MIN} characters.` });
      }
      if (password.length > PASSWORD_MAX) {
        return res.status(400).json({ error: `Password must be at most ${PASSWORD_MAX} characters.` });
      }
      const name = (typeof rawName === "string" && rawName.trim().slice(0, 100)) || email.split("@")[0];
      const exists = () => {
        signupByIp.hit(ip);
        return res.status(409).json({ error: "An account with that email already exists." });
      };
      if (store.byEmail(email)) return exists();
      const passwordHash = await hashPassword(password);
      const user = await store.createUser({ email, name, passwordHash });
      if (!user) return exists();
      signupByIp.hit(ip);
      await startSession(res, user);
      res.json({ user: publicUser(user) });
    });

    app.post("/api/auth/login", json, async (req, res) => {
      const ip = req.ip;
      const email = normEmail(req.body?.email);
      if (loginByIp.blocked(ip) || (email && loginByEmail.blocked(email))) {
        return res.status(429).json({ error: TOO_MANY });
      }
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      const user = email ? store.byEmail(email) : null;
      // Mật khẩu quá dài thì không băm (tránh tốn CPU), coi như sai.
      const ok = password.length <= PASSWORD_MAX && (await verifyPassword(password, user?.passwordHash));
      if (!ok || !user) {
        loginByIp.hit(ip);
        if (email) loginByEmail.hit(email);
        return res.status(401).json({ error: WRONG });
      }
      if (user.disabled) return res.status(403).json({ error: DISABLED });
      loginByEmail.clear(email);
      await startSession(res, user);
      res.json({ user: publicUser(user) });
    });

    // Tab đang mở báo "vẫn đang dùng" mỗi phút (xem presence.js). Người đã đăng nhập thì chính
    // việc đọc phiên đã cập nhật lastSeenAt; khách gửi kèm mã ngẫu nhiên của tab.
    app.post("/api/auth/ping", json, (req, res) => {
      const ip = req.ip;
      if (!pingByIp.blocked(ip)) {
        pingByIp.hit(ip);
        const user = currentUser(req);
        const tab = req.body?.tab;
        if (!user && presence.isTabId(tab)) presence.seeGuestTab(tab);
      }
      res.json({ ok: true });
    });

    // Có người vừa bấm "Use without an account": chỉ tăng bộ đếm, không lưu gì khác.
    app.post("/api/auth/guest", async (req, res) => {
      const ip = req.ip;
      if (!guestByIp.blocked(ip)) {
        guestByIp.hit(ip);
        await presence.guestStarted();
      }
      res.json({ ok: true });
    });

    app.post("/api/auth/logout", async (req, res) => {
      const token = readCookie(req, COOKIE);
      if (token) await store.dropSession(token);
      res.clearCookie(COOKIE, cookieOpts);
      res.json({ ok: true });
    });

    if (google) {
      mountGoogle(app, { ...google, publicUrl: origin, secure, store, startSession });
    }
    // Mọi đường dẫn /auth/* khác (kể cả /auth/google khi chưa cấu hình Google) là 404,
    // không rơi xuống trang giao diện.
    app.use("/auth", (_req, res) => res.status(404).json({ error: "Not found" }));
  }

  // Các API còn lại cần đăng nhập; gắn req.user và req.space (không gian của người đó).
  async function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: "Sign in required" });
    if (user.disabled) return res.status(403).json({ error: DISABLED });
    req.user = user;
    req.space = await spaces.get(user.id);
    next();
  }

  return {
    mount,
    requireUser,
    mountAdmin: (app) => mountAdmin(app, { store, spaces, deletedDir, presence }),
  };
}
