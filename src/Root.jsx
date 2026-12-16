import { useCallback, useEffect, useState } from "react";
import App from "./App.jsx";
import Login from "./Login.jsx";
import * as api from "./api.js";
import * as guestStore from "./guestStore.js";

const NOTICES = {
  expired: "Your session ended. Sign in again.",
  disabled: "This account is disabled.",
};

// Khách: dùng không cần tài khoản, bản vẽ chỉ nằm trong trình duyệt này (guestStore.js).
// Lựa chọn được nhớ để lần sau mở trang là vào thẳng.
const GUEST_KEY = "distit:guest";
const GUEST = { id: "guest", name: "Guest", email: "", role: "user", guest: true };
const readGuest = () => {
  try {
    return localStorage.getItem(GUEST_KEY) === "1";
  } catch {
    return false;
  }
};
const writeGuest = (on) => {
  try {
    if (on) localStorage.setItem(GUEST_KEY, "1");
    else localStorage.removeItem(GUEST_KEY);
  } catch {
    // không có localStorage thì lần sau chọn lại
  }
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
  const [guest, setGuest] = useState(false);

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
    // Đang đăng nhập thì tài khoản được ưu tiên; chưa thì vào lại chế độ khách nếu đã chọn trước đó.
    const asGuest = accounts && !user && readGuest();
    if (user) writeGuest(false);
    api.setGuestMode(asGuest ? guestStore : null);
    setGuest(asGuest);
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

  const startGuest = useCallback(() => {
    writeGuest(true);
    api.setGuestMode(guestStore);
    api.countGuestStart();
    guestStore.keepStorage();
    setNotice("");
    setGuest(true);
  }, []);

  // Khách muốn đăng nhập: App đã ghi xong vào trình duyệt; bản vẽ vẫn ở đó cho lần sau.
  const leaveGuest = useCallback(() => {
    writeGuest(false);
    api.setGuestMode(null);
    setGuest(false);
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
  if (guest && !session) return <App key="guest" user={GUEST} onSignOut={leaveGuest} />;

  return (
    <>
      {appUser && <App key={appUser.id} user={session || appUser} onSignOut={signOut} />}
      {!session && (
        <Login
          google={!!me.google}
          notice={notice}
          overlay={!!appUser}
          onSignedIn={boot}
          onGuest={appUser ? null : startGuest}
        />
      )}
    </>
  );
}
