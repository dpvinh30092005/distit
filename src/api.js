// Chế độ tài khoản: Root bật cờ này sau /api/auth/me. Khi đó 401 (hết phiên) hay 403
// (tài khoản bị khóa) đưa người dùng về màn hình đăng nhập qua một handler duy nhất.
let accounts = false;
let unauthorized = null;
export const setAccountsMode = (on) => {
  accounts = on;
};
export const onUnauthorized = (handler) => {
  unauthorized = handler;
};

// Chế độ khách: bản vẽ, thư mục, lịch sử và thư viện nằm trong trình duyệt (guestStore.js)
// thay vì trên server. Root bật/tắt cờ này; các hàm bên dưới tự đổi chỗ gọi.
let guest = null;
export const setGuestMode = (store) => {
  guest = store || null;
};
export const isGuest = () => !!guest;
const either =
  (fn, local) =>
  (...args) =>
    guest ? guest[fn](...args) : local(...args);

// Đăng nhập/đăng ký tự xử lý lỗi của mình; 403 ở trang quản trị là lỗi quyền, không phải bị khóa.
function signedOut(url, status) {
  if (!accounts || !unauthorized || url.startsWith("/api/auth/")) return;
  if (status === 401) unauthorized("expired");
  else if (status === 403 && !url.startsWith("/api/admin/")) unauthorized("disabled");
}

async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    signedOut(url, res.status);
    throw new Error(data.error || `Error ${res.status}`);
  }
  return data;
}

const json = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  // body có thể là chuỗi JSON đã serialize sẵn (từ Excalidraw) hoặc object thường.
  body: typeof body === "string" ? body : JSON.stringify(body),
});

// Đường dẫn "A/B/c" đi trong một đoạn URL ("A%2FB%2Fc"), server tự tách lại theo "/".
const url = (name) => `/api/drawings/${encodeURIComponent(name)}`;
const folderUrl = (folder) => `/api/folders/${encodeURIComponent(folder)}`;

export const listDrawings = either("listDrawings", () => request("/api/drawings"));
export const loadDrawing = either("loadDrawing", (name) => request(url(name)));
export const saveDrawing = either("saveDrawing", (name, body) => request(url(name), json("PUT", body)));
export const createDrawing = either("createDrawing", (name, body) =>
  request(`${url(name)}?create=1`, json("PUT", body)),
);
export const renameDrawing = either("renameDrawing", (name, to) =>
  request(`${url(name)}/rename`, json("POST", { to })),
);
export const trashDrawing = either("trashDrawing", (name) => request(url(name), { method: "DELETE" }));
export const createFolder = either("createFolder", (folder) => request(folderUrl(folder), { method: "PUT" }));
export const renameFolder = either("renameFolder", (folder, to) =>
  request(`${folderUrl(folder)}/rename`, json("POST", { to })),
);
export const trashFolder = either("trashFolder", (folder) => request(folderUrl(folder), { method: "DELETE" }));
export const loadLibrary = either("loadLibrary", () => request("/api/library"));
export const saveLibrary = either("saveLibrary", (body) => request("/api/library", json("PUT", body)));
export const loadLibraryFiles = either("loadLibraryFiles", () => request("/api/library-files"));
export const saveLibraryFile = either("saveLibraryFile", (file) =>
  request(`/api/library-files/${encodeURIComponent(file.id)}`, json("PUT", file)),
);
export const searchDrawings = either("searchDrawings", (q, signal) =>
  request(`/api/search?q=${encodeURIComponent(q)}`, { signal }),
);
export const listVersions = either("listVersions", (name) => request(`${url(name)}/versions`));
export const loadVersion = either("loadVersion", async (name, at) =>
  withImages(await request(`${url(name)}/versions/${at}`)),
);
export const restoreVersion = either("restoreVersion", (name, at) =>
  request(`${url(name)}/versions/${at}/restore`, { method: "POST" }),
);

// ---- Ảnh ----
// Chế độ tài khoản: ảnh không đi kèm bản vẽ mà nằm riêng trên server (images.js), mỗi ảnh tải
// lên một lần và trình duyệt giữ lại. Chế độ máy cá nhân và khách vẫn để ảnh trong bản vẽ.
export const imagesApart = () => accounts && !guest;

const imageUrl = (id) => `/api/images/${encodeURIComponent(id)}`;

const blobToDataURL = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

async function imageFetch(id, options) {
  const res = await fetch(imageUrl(id), options);
  if (!res.ok && res.status !== 404) {
    signedOut(imageUrl(id), res.status);
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Error ${res.status}`);
  }
  return res;
}

export const hasImage = async (id) => (await imageFetch(id, { method: "HEAD" })).ok;

// Trả về dữ liệu ảnh theo dạng của Excalidraw, hoặc null nếu server không có.
export async function loadImage(id) {
  const res = await imageFetch(id);
  if (!res.ok) return null;
  const blob = await res.blob();
  return { id, mimeType: blob.type, dataURL: await blobToDataURL(blob), created: Date.now() };
}

export async function saveImage(file) {
  const blob = await (await fetch(file.dataURL)).blob();
  await imageFetch(file.id, {
    method: "PUT",
    headers: { "Content-Type": file.mimeType || blob.type },
    body: blob,
  });
}

// Các ảnh mà bản vẽ dùng nhưng chưa có dữ liệu.
export const missingImages = (elements, files) => [
  ...new Set(
    (elements || [])
      .filter((e) => !e.isDeleted && e.type === "image" && e.fileId && !files?.[e.fileId])
      .map((e) => e.fileId),
  ),
];

// Chạy fn cho từng mục, tối đa "limit" việc cùng lúc.
export async function eachLimited(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Bản cũ trong lịch sử cần đủ ảnh để vẽ bản xem trước.
async function withImages(data) {
  if (!imagesApart()) return data;
  const files = { ...(data.files || {}) };
  await eachLimited(missingImages(data.elements, files), 4, async (id) => {
    const file = await loadImage(id).catch(() => null);
    if (file) files[id] = file;
  });
  return { ...data, files };
}

// Tài khoản. /api/auth/me hỏng (server cũ chưa có) thì coi như chế độ local.
export const getMe = () => request("/api/auth/me");

// Báo server "tab này vẫn đang dùng app" (để admin thấy ai đang online). Khách gửi một mã ngẫu
// nhiên chỉ sống trong bộ nhớ của tab, không lưu ở đâu cả. Chế độ máy cá nhân không cần.
const tabId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
export function ping() {
  if (!accounts) return Promise.resolve();
  return request("/api/auth/ping", json("POST", guest ? { tab: tabId } : {})).catch(() => {});
}
// Có người bắt đầu dùng không cần tài khoản: server chỉ tăng một bộ đếm.
export const countGuestStart = () => request("/api/auth/guest", { method: "POST" }).catch(() => {});
export const signUp = (body) => request("/api/auth/signup", json("POST", body));
export const logIn = (body) => request("/api/auth/login", json("POST", body));
export const logOut = () => request("/api/auth/logout", { method: "POST" });
export const listUsers = () => request("/api/admin/users");
export const updateUser = (id, body) => request(`/api/admin/users/${encodeURIComponent(id)}`, json("PATCH", body));
export const deleteUser = (id) => request(`/api/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" });
