# Distit

Trình vẽ tự host, tự động lưu vào máy, dựa trên [Excalidraw](https://github.com/excalidraw/excalidraw). Chạy ngay trên máy bạn. Mỗi bản vẽ là một file `.excalidraw` trong thư mục `drawings/`, được ghi tự động khoảng 1 giây sau mỗi thay đổi.

## Chạy

Bấm đúp `start.bat`. Trình duyệt sẽ mở `http://localhost:5180`. Giữ cửa sổ đen mở trong lúc vẽ; đóng nó là tắt server.

Hoặc chạy bằng lệnh:

```bash
npm install
npm run build
npm start
```

## Dùng

- **Tự động lưu**: góc trên bên phải hiện "Đã lưu hh:mm:ss". `Ctrl+S` để lưu ngay.
- **Nhiều bản vẽ**: cột bên trái. `+ Mới` để tạo, bấm để mở, bấm đúp hoặc ✎ để đổi tên.
- **Xóa** (✕): file được dời vào `drawings/.trash/`, không mất hẳn. Muốn lấy lại thì kéo file ra lại `drawings/` và bỏ phần ngày giờ trong tên.
- **Thư viện hình**: lưu ở `drawings/library.excalidrawlib`, dùng chung cho mọi bản vẽ. Thêm được cả ảnh: dữ liệu ảnh của thư viện nằm trong `drawings/library-files/`. Excalidraw gốc chặn việc này, app vá lại bằng `scripts/patch-excalidraw.mjs` (tự chạy sau `npm install` và trước `npm run build`).
- **Thư viện có sẵn**: mở bảng Thư viện (biểu tượng quyển sách) rồi bấm `Browse libraries` để vào libraries.excalidraw.com. Bấm `Add to Excalidraw` ở thư viện muốn dùng, nó sẽ được tải về và lưu vào file thư viện ở trên. Bước này cần có mạng.
- **Xóa nền ảnh**: chọn 1 hoặc nhiều ảnh, bấm nút `Xóa nền ảnh` ở góc trên bên phải. Tách nền chạy ngay trong trình duyệt, ảnh không gửi đi đâu; `Ctrl+Z` để lấy lại ảnh gốc. Lần đầu cần mạng để tải model (khoảng 100 MB, lưu trong `.cache/`), các lần sau chạy offline. Dùng thư viện @imgly/background-removal (giấy phép AGPL-3.0: thoải mái dùng cá nhân, nhưng nếu đem app này chạy làm dịch vụ cho người khác thì phải công khai mã nguồn).
- File `.excalidraw` mở được trên excalidraw.com và ngược lại: chép file vào `drawings/` rồi tải lại trang.

## Cấu hình (biến môi trường)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `5180` | Cổng chạy server |
| `HOST` | `127.0.0.1` | Đặt `0.0.0.0` để máy khác trong mạng LAN truy cập |
| `DRAWINGS_DIR` | `./drawings` | Thư mục lưu bản vẽ (ví dụ trỏ vào OneDrive để có backup) |

App không có đăng nhập. Nếu mở `HOST=0.0.0.0`, ai trong mạng cũng xem và sửa được bản vẽ.

## Sửa giao diện

Chạy `npm run dev:server` và `npm run dev` ở hai cửa sổ, mở `http://localhost:5173`. Sửa xong chạy lại `npm run build`.
