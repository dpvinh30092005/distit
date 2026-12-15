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

async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Đăng nhập/đăng ký tự xử lý lỗi của mình; 403 ở trang quản trị là lỗi quyền, không phải bị khóa.
    if (accounts && unauthorized && !url.startsWith("/api/auth/")) {
      if (res.status === 401) unauthorized("expired");
      else if (res.status === 403 && !url.startsWith("/api/admin/")) unauthorized("disabled");
    }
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
export const loadVersion = either("loadVersion", (name, at) => request(`${url(name)}/versions/${at}`));
export const restoreVersion = either("restoreVersion", (name, at) =>
  request(`${url(name)}/versions/${at}/restore`, { method: "POST" }),
);

// Tài khoản. /api/auth/me hỏng (server cũ chưa có) thì coi như chế độ local.
export const getMe = () => request("/api/auth/me");
export const signUp = (body) => request("/api/auth/signup", json("POST", body));
export const logIn = (body) => request("/api/auth/login", json("POST", body));
export const logOut = () => request("/api/auth/logout", { method: "POST" });
export const listUsers = () => request("/api/admin/users");
export const updateUser = (id, body) => request(`/api/admin/users/${encodeURIComponent(id)}`, json("PATCH", body));
export const deleteUser = (id) => request(`/api/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" });
