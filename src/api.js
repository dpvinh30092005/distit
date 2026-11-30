async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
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

export const listDrawings = () => request("/api/drawings");
export const loadDrawing = (name) => request(url(name));
export const saveDrawing = (name, body) => request(url(name), json("PUT", body));
export const createDrawing = (name, body) => request(`${url(name)}?create=1`, json("PUT", body));
export const renameDrawing = (name, to) => request(`${url(name)}/rename`, json("POST", { to }));
export const trashDrawing = (name) => request(url(name), { method: "DELETE" });
export const createFolder = (folder) => request(folderUrl(folder), { method: "PUT" });
export const renameFolder = (folder, to) => request(`${folderUrl(folder)}/rename`, json("POST", { to }));
export const trashFolder = (folder) => request(folderUrl(folder), { method: "DELETE" });
export const loadLibrary = () => request("/api/library");
export const saveLibrary = (body) => request("/api/library", json("PUT", body));
export const loadLibraryFiles = () => request("/api/library-files");
export const saveLibraryFile = (file) => request(`/api/library-files/${encodeURIComponent(file.id)}`, json("PUT", file));
export const searchDrawings = (q, signal) => request(`/api/search?q=${encodeURIComponent(q)}`, { signal });
export const listVersions = (name) => request(`${url(name)}/versions`);
export const loadVersion = (name, at) => request(`${url(name)}/versions/${at}`);
export const restoreVersion = (name, at) => request(`${url(name)}/versions/${at}/restore`, { method: "POST" });
