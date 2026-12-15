// Mấy tiện ích nhỏ cho HTTP: đọc cookie (khỏi thêm cookie-parser) và giới hạn số lần thử.

export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

// Đếm số lần trong một khoảng thời gian trượt, giữ trong bộ nhớ (khởi động lại là xóa sạch).
export function createLimiter({ max, windowMs }) {
  const hits = new Map();
  const recent = (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };
  setInterval(() => {
    for (const key of [...hits.keys()]) recent(key);
  }, windowMs).unref();
  return {
    blocked: (key) => recent(key).length >= max,
    hit(key) {
      const list = recent(key);
      list.push(Date.now());
      hits.set(key, list);
    },
    clear: (key) => hits.delete(key),
  };
}
