import { useRef, useState } from "react";
import * as api from "./api.js";

const AUTH_ERRORS = {
  google_failed: "Google sign-in didn't work. Try again.",
  disabled: "This account is disabled.",
  unverified: "Your Google email isn't verified.",
};

// Lỗi đăng nhập Google được server gửi về qua ?authError=..., đọc một lần rồi xóa khỏi URL.
function takeAuthError() {
  const params = new URLSearchParams(location.search);
  const code = params.get("authError");
  if (!code) return "";
  params.delete("authError");
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
  return AUTH_ERRORS[code] || AUTH_ERRORS.google_failed;
}

const readTheme = () => {
  try {
    return localStorage.getItem("excalidraw-host:theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
};

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

// overlay: App vẫn còn mở bên dưới (hết phiên giữa chừng), nên phủ kín lên trên nó.
// onGuest: có thì hiện nút dùng không cần tài khoản (không hiện khi đang phủ lên App đã mở).
export default function Login({ google, notice, overlay, onSignedIn, onGuest }) {
  const [mode, setMode] = useState("signin");
  const [error, setError] = useState(() => takeAuthError() || notice || "");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [theme] = useState(readTheme);
  const signUp = mode === "signup";

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const form = new FormData(e.currentTarget);
    const body = { email: String(form.get("email")).trim(), password: String(form.get("password")) };
    if (signUp) {
      const name = String(form.get("name") || "").trim();
      if (name) body.name = name;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await (signUp ? api.signUp(body) : api.logIn(body));
      await onSignedIn();
    } catch (err) {
      setError(err.message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const switchMode = () => {
    setMode(signUp ? "signin" : "signup");
    setError("");
  };

  return (
    <div
      className={`app ${theme} auth-screen ${overlay ? "auth-overlay" : ""}`}
      // Không để phím bấm hay dán lọt xuống Excalidraw đang mở bên dưới.
      onKeyDown={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
      onCopy={(e) => e.stopPropagation()}
      onCut={(e) => e.stopPropagation()}
    >
      <div className="auth-card">
        <div className="auth-brand">
          <img src="/favicon.svg" width="28" height="28" alt="" />
          <span>Distit</span>
        </div>
        <p className="auth-subtitle">{signUp ? "Create your account" : "Sign in to your drawings"}</p>

        {google && (
          <>
            <button type="button" className="auth-google" onClick={() => (location.href = "/auth/google")}>
              <GoogleMark />
              Continue with Google
            </button>
            <div className="auth-divider">
              <span>or</span>
            </div>
          </>
        )}

        <form className="auth-form" onSubmit={submit}>
          {signUp && (
            <label className="auth-field">
              <span>Name</span>
              <input name="name" type="text" autoComplete="name" maxLength={120} />
            </label>
          )}
          <label className="auth-field">
            <span>Email</span>
            <input name="email" type="email" autoComplete="email" required autoFocus />
          </label>
          <label className="auth-field">
            <span>Password</span>
            <input
              name="password"
              type="password"
              autoComplete={signUp ? "new-password" : "current-password"}
              minLength={signUp ? 8 : undefined}
              required
            />
            {signUp && <small className="auth-hint">At least 8 characters</small>}
          </label>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="auth-submit" disabled={pending}>
            {signUp ? (pending ? "Creating account…" : "Create account") : pending ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="auth-foot">
          {signUp ? "Have an account? " : "New here? "}
          <button type="button" className="auth-link" onClick={switchMode}>
            {signUp ? "Sign in" : "Create an account"}
          </button>
        </p>

        {onGuest && (
          <div className="auth-guest">
            <button type="button" className="auth-guest-button" onClick={onGuest}>
              Use without an account
            </button>
            <small>Your drawings stay in this browser only.</small>
          </div>
        )}
      </div>
    </div>
  );
}
