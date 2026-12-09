// Safari trên iPhone/iPad không chia sẻ được màn hình, nên ở đó không hiện các nút chụp.
export const canCaptureScreen = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

// Chụp một khung hình của màn hình, cửa sổ hoặc tab mà người dùng chọn trong hộp chọn của
// trình duyệt. Chỉ lấy đúng một khung rồi tắt chia sẻ ngay, ảnh không gửi đi đâu.
export async function grabScreen() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("This browser cannot capture the screen.");
  }
  const controller = typeof CaptureController === "function" ? new CaptureController() : undefined;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
    ...(controller && { controller }),
    surfaceSwitching: "exclude",
    monitorTypeSurfaces: "include",
  });
  // Chụp tab hay cửa sổ khác thì Chrome mặc định nhảy sang đó; giữ người dùng ở lại Distit.
  // Phải gọi ngay sau khi có stream, trễ là trình duyệt bỏ qua.
  try {
    controller?.setFocusBehavior?.("no-focus-change");
  } catch {
    // Trình duyệt không hỗ trợ thì thôi.
  }
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // Đợi một khung hình thật sự được vẽ, khung đầu tiên có khi còn trống.
    await new Promise((resolve) =>
      video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => resolve()) : setTimeout(resolve, 300),
    );
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    return canvas;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

// Cắt vùng r (tính bằng pixel của ảnh chụp) ra thành data URL. Ảnh chụp màn hình để PNG cho
// chữ sắc nét; vùng lớn mà PNG nặng quá thì đổi sang JPEG, kẻo file bản vẽ phình to.
export function cropToDataURL(source, r) {
  const canvas = document.createElement("canvas");
  canvas.width = r.width;
  canvas.height = r.height;
  canvas.getContext("2d").drawImage(source, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
  const png = canvas.toDataURL("image/png");
  return png.length > 2_000_000 ? canvas.toDataURL("image/jpeg", 0.9) : png;
}

// Chờ một khung hình mới, nhưng không quá `ms`: tab đứng yên thì trình duyệt không gửi khung mới.
const nextFrame = (video, ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        resolve();
      });
    }
  });

// Xin quyền xem tab này, chỉ để lấy một khung hình. Người gọi phải tắt luồng ngay sau khi chụp:
// để luồng chạy thì Chrome quay cả tab liên tục, làm app chậm hẳn.
async function tabCapture() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("This browser cannot capture the screen.");
  }
  const controller = typeof CaptureController === "function" ? new CaptureController() : undefined;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "browser" },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    ...(controller && { controller }),
  });
  try {
    controller?.setFocusBehavior?.("no-focus-change");
  } catch {
    // Trình duyệt không hỗ trợ thì thôi.
  }
  const [track] = stream.getVideoTracks();
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = stream;
  const stop = () => {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    await video.play();
  } catch (e) {
    stop();
    throw e;
  }
  return { track, video, stop };
}

// Chụp đúng khung của một phần tử trên chính trang này (video YouTube nhúng là iframe của
// trang khác nên không đọc thẳng được điểm ảnh; phải xin quyền "xem tab này" rồi cắt ra).
// Chrome/Edge có CropTarget: trình duyệt tự cắt đúng phần tử. Không có thì tự cắt theo toạ độ.
export async function grabElement(el) {
  const t = await tabCapture();
  try {
    return await grabFrame(t, el);
  } finally {
    t.stop();
  }
}

async function grabFrame(t, el) {
  let cropped = false;
  if (typeof CropTarget === "function" && t.track.cropTo) {
    try {
      await t.track.cropTo(await CropTarget.fromElement(el));
      cropped = true;
    } catch {
      // Trình duyệt không cắt hộ được thì tự cắt bên dưới.
      await t.track.cropTo(undefined).catch(() => {});
    }
  }
  // Đợi khung hình mới: nút Snapshot vừa ẩn đi, hộp thoại của Chrome vừa đóng và vùng cắt vừa đổi.
  for (let i = 0; i < 2; i++) await nextFrame(t.video, 300);
  const { video } = t;
  const full = document.createElement("canvas");
  full.width = video.videoWidth;
  full.height = video.videoHeight;
  full.getContext("2d").drawImage(video, 0, 0);
  if (cropped) return full;
  // Tự cắt: đổi toạ độ phần tử (px CSS) sang px của khung hình. Đo lúc này vì thanh
  // "đang chia sẻ tab" của trình duyệt có thể vừa làm trang co lại.
  const r = el.getBoundingClientRect();
  const sx = full.width / window.innerWidth;
  const sy = full.height / window.innerHeight;
  const x = Math.max(0, Math.round(r.left * sx));
  const y = Math.max(0, Math.round(r.top * sy));
  const rect = {
    x,
    y,
    width: Math.max(1, Math.min(full.width - x, Math.round(r.width * sx))),
    height: Math.max(1, Math.min(full.height - y, Math.round(r.height * sy))),
  };
  const out = document.createElement("canvas");
  out.width = rect.width;
  out.height = rect.height;
  out.getContext("2d").drawImage(full, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
  return out;
}
