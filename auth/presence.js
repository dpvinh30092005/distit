// Đếm người đang dùng và đã dùng app, cho trang quản trị. Không lưu gì nhận ra được một người khách:
// - Khách đang mở app: mỗi tab gửi một mã ngẫu nhiên chỉ có trong bộ nhớ của tab đó. Server giữ
//   các mã này trong bộ nhớ vài phút rồi quên; khởi động lại là sạch.
// - Khách đã dùng: chỉ một con số, tăng khi có người bấm "Use without an account".
// Tài khoản thì dựa vào lastSeenAt sẵn có trong kho tài khoản.
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const ONLINE_MS = 3 * 60_000;
const TAB_ID = /^[a-z0-9]{16,40}$/;
const MAX_TABS = 10_000;

export async function createPresence(dir) {
  const file = path.join(dir, "stats.json");
  const saved = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : {};
  let guestStarts = Number.isInteger(saved.guestStarts) ? saved.guestStarts : 0;
  const tabs = new Map(); // mã tab khách -> lần cuối thấy

  let writing = Promise.resolve();
  const save = () => {
    writing = writing
      .then(async () => {
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ guestStarts }), { encoding: "utf8", mode: 0o600 });
        await rename(tmp, file);
      })
      .catch((err) => console.error("Could not save stats.json:", err.message));
    return writing;
  };

  function forgetOld(now = Date.now()) {
    for (const [id, at] of tabs) if (now - at > ONLINE_MS) tabs.delete(id);
  }
  setInterval(forgetOld, ONLINE_MS).unref();

  return {
    isTabId: (id) => typeof id === "string" && TAB_ID.test(id),
    // Một tab khách vẫn đang mở. Trả về false nếu bị từ chối (quá nhiều tab lạ cùng lúc).
    seeGuestTab(id) {
      if (!tabs.has(id) && tabs.size >= MAX_TABS) {
        forgetOld();
        if (tabs.size >= MAX_TABS) return false;
      }
      tabs.set(id, Date.now());
      return true;
    },
    async guestStarted() {
      guestStarts++;
      await save();
    },
    guestStats() {
      forgetOld();
      return { online: tabs.size, started: guestStarts };
    },
  };
}
