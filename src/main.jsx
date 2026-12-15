import { createRoot } from "react-dom/client";
import Root from "./Root.jsx";
import "@excalidraw/excalidraw/index.css";
import "./app.css";

// Đặt tên cho tab để libraries.excalidraw.com trả thư viện về đúng tab đang vẽ
// thay vì mở thêm một tab mới.
window.name = "_excalidraw";

createRoot(document.getElementById("root")).render(<Root />);
