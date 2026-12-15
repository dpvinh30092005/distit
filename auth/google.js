// Đăng nhập bằng Google: OAuth authorization code + PKCE (S256). state và code_verifier được
// giữ trong một cookie HttpOnly ngắn hạn, chỉ gửi kèm các đường dẫn /auth/google.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readCookie } from "./http.js";
import { normEmail } from "./store.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const FLOW_COOKIE = "distit_oauth";
const FLOW_MS = 10 * 60_000;

const random = (n) => randomBytes(n).toString("base64url");

function sameText(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function mountGoogle(app, { clientId, clientSecret, publicUrl, secure, store, startSession }) {
  const redirectUri = `${publicUrl}/auth/google/callback`;
  const flowOpts = { httpOnly: true, sameSite: "lax", secure, path: "/auth/google" };

  app.get("/auth/google", (_req, res) => {
    const state = random(16);
    const verifier = random(32);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    res.cookie(FLOW_COOKIE, `${state}.${verifier}`, { ...flowOpts, maxAge: FLOW_MS });
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    res.redirect(302, url.href);
  });

  app.get("/auth/google/callback", async (req, res) => {
    const fail = (why) => res.redirect(302, `/?authError=${why}`);
    const saved = readCookie(req, FLOW_COOKIE) || "";
    res.clearCookie(FLOW_COOKIE, flowOpts);
    const [state, verifier] = saved.split(".");
    const { code, state: got } = req.query;
    if (!state || !verifier || typeof code !== "string" || typeof got !== "string" || !sameText(got, state)) {
      return fail("google_failed");
    }

    let profile;
    try {
      const tokenRes = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) throw new Error(`token endpoint returned ${tokenRes.status}`);
      const { access_token: accessToken } = await tokenRes.json();
      if (!accessToken) throw new Error("no access token");
      const infoRes = await fetch(USERINFO_URL, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!infoRes.ok) throw new Error(`userinfo endpoint returned ${infoRes.status}`);
      profile = await infoRes.json();
    } catch (err) {
      console.error("Google sign-in failed:", err.message);
      return fail("google_failed");
    }

    const sub = typeof profile?.sub === "string" ? profile.sub : null;
    const email = normEmail(profile?.email);
    if (!sub || !email) return fail("google_failed");
    if (profile.email_verified !== true && profile.email_verified !== "true") return fail("unverified");

    let user = store.byGoogleSub(sub);
    if (!user) {
      user = store.byEmail(email);
      // Email này đã gắn với một tài khoản Google khác: không tự nối, tránh chiếm tài khoản.
      if (user?.googleSub) return fail("google_failed");
    }
    if (user?.disabled) return fail("disabled");
    try {
      if (user && !user.googleSub) await store.updateUser(user.id, { googleSub: sub });
      if (!user) {
        const name = (typeof profile.name === "string" && profile.name.trim().slice(0, 100)) || email.split("@")[0];
        user = await store.createUser({ email, name, googleSub: sub });
        if (!user) return fail("google_failed");
      }
      await startSession(res, user);
    } catch (err) {
      console.error("Google sign-in failed:", err.message);
      return fail("google_failed");
    }
    res.redirect(302, "/");
  });
}
