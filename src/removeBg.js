// Tách nền ảnh ngay trong trình duyệt bằng @imgly/background-removal (model ISNet chạy
// trên ONNX Runtime). Ảnh không rời khỏi máy. Model và file wasm do server tải từ CDN của
// IMG.LY ở lần dùng đầu tiên rồi giữ lại trong thư mục .cache, các lần sau chạy offline.

const dataURLToBlob = (dataURL) => fetch(dataURL).then((r) => r.blob());

const blobToDataURL = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export async function removeImageBackground(dataURL, onProgress) {
  // Import động: thư viện + ONNX Runtime khá nặng, chỉ tải khi thật sự cần.
  const { removeBackground } = await import("@imgly/background-removal");
  const output = await removeBackground(await dataURLToBlob(dataURL), {
    publicPath: `${window.location.origin}/bg-assets/`,
    model: "isnet_fp16",
    output: { format: "image/png" },
    progress: (key, current, total) => onProgress?.(key, current, total),
  });
  return blobToDataURL(output);
}
