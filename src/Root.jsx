import { useCallback, useEffect, useState } from "react";
import App from "./App.jsx";
import Login from "./Login.jsx";
import * as api from "./api.js";

const NOTICES = {
  expired: "Your session ended. Sign in again.",
  disabled: "This account is disabled.",
};

// Hỏi server đang chạy chế độ nào trước khi vẽ app. Chế độ local giữ nguyên như trước;
// chế độ tài khoản thì chưa đăng nhập là màn hình đăng nhập.
export default function Root() {
  const [me, setMe] = useState(null);
  // session: người đang đăng nhập. appUser: người mà App đang mở cho, vẫn giữ App sống
  // dưới màn hình đăng nhập khi hết phiên, để thay đổi chưa lưu được ghi tiếp sau khi vào lại.
  const [session, setSession] = useState(null);
  const [appUser, setAppUser] = useState(null);
  const [notice, setNotice] = useState("");

  const boot = useCallback(async () => {
    let data;
    try {
      data = await api.getMe();
    } catch {
      // Server chưa có /api/auth/me (hay lỗi mạng): chạy như chế độ local.
      data = { mode: "local" };
    }
    const accounts = data.mode === "accounts";
    api.setAccountsMode(accounts);
    setMe(data);
    const user = accounts ? data.user || null : null;
    setSession(user);
    setAppUser((held) => (user ? (held?.id === user.id ? held : user) : held));
    if (user) setNotice("");
  }, []);

  useEffect(() => {
    boot();
  }, [boot]);

  useEffect(() => {
    api.onUnauthorized((reason) => {
      setSession(null);
      setNotice(NOTICES[reason] || NOTICES.expired);
      // Tài khoản bị khóa thì không còn gì để lưu tiếp, đóng App luôn.
      if (reason === "disabled") setAppUser(null);
    });
    return () => api.onUnauthorized(null);
  }, []);

  // App đã ghi xong thay đổi đang chờ trước khi gọi hàm này.
  const signOut = useCallback(async () => {
    try {
      await api.logOut();
    } catch {
      // Phiên đã mất sẵn thì coi như đã đăng xuất.
    }
    setSession(null);
    setAppUser(null);
    setNotice("");
  }, []);

  if (!me) return null;
  if (me.mode !== "accounts") return <App />;

  return (
    <>
      {appUser && <App key={appUser.id} user={session || appUser} onSignOut={signOut} />}
      {!session && <Login google={!!me.google} notice={notice} overlay={!!appUser} onSignedIn={boot} />}
    </>
  );
}
