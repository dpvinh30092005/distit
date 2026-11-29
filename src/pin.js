// Ghim video: đưa video nhúng ra một khung nổi cố định trên trang, để kéo hay phóng to bản vẽ
// thì video vẫn đứng yên một chỗ, vừa xem vừa ghi chú.
//
// Không dời được iframe gốc ra khỏi Excalidraw (dời iframe là nó tải lại), nên khung ghim mở một
// bản nhúng mới của cùng video, phát tiếp từ giây đang xem; video gốc tạm dừng. Bỏ ghim thì
// video gốc nhảy tới đúng chỗ đã xem tới. Âm lượng và đang phát/đang dừng cũng theo qua theo lại.

import { command, currentTime, playerInfo, setAudio, subscribe as onPlayers } from "./youtube.js";

const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

// { id, src, ratio, frame } của video đang ghim, hoặc null. Đổi thì tạo object mới (cho React).
let pinned = null;
// Âm lượng của video gốc, đặt cho khung ghim khi trình phát của nó sẵn sàng.
let audio = null;

onPlayers(() => {
  if (!audio || !playerInfo(pinned?.frame)?.ready) return;
  const a = audio;
  audio = null;
  setAudio(pinned.frame, a);
});

export const getPinned = () => pinned;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// iframe của khung ghim nếu video `id` đang được ghim.
export const pinnedFrame = (id) => (pinned && pinned.id === id ? pinned.frame : null);

export function pin(id, iframe) {
  if (!iframe?.src) throw new Error("Scroll the video into view first.");
  const box = iframe.getBoundingClientRect();
  const src = new URL(iframe.src);
  // Phát tiếp từ chỗ đang xem. Video không phải YouTube thì mở lại từ đầu.
  const t = Math.floor(currentTime(iframe));
  if (t > 0) src.searchParams.set("start", String(t));
  const info = playerInfo(iframe);
  // Đang tạm dừng thì giữ nguyên tạm dừng.
  if (info?.state === 2) src.searchParams.delete("autoplay");
  else src.searchParams.set("autoplay", "1");
  audio = info?.ready ? { volume: info.volume, muted: info.muted } : null;
  command(iframe, "pauseVideo");
  pinned = {
    id,
    src: src.toString(),
    ratio: box.width > 0 && box.height > 0 ? box.height / box.width : 9 / 16,
    frame: null,
  };
  notify();
}

// Khung ghim báo iframe của nó khi đã gắn vào trang.
export function setPinnedFrame(frame) {
  if (!pinned || pinned.frame === frame) return;
  pinned = { ...pinned, frame };
  notify();
}

// `original`: iframe của video trong bản vẽ (có thể không còn, nếu đã cuộn ra xa hoặc bị xoá).
export function unpin(original) {
  if (!pinned) return;
  const info = playerInfo(pinned.frame);
  const t = pinned.frame ? Math.floor(currentTime(pinned.frame)) : 0;
  if (t > 0 && original?.isConnected) {
    if (info?.ready) setAudio(original, { volume: info.volume, muted: info.muted });
    command(original, "seekTo", [t, true]);
    // Đang phát thì phát tiếp trong bản vẽ, trừ khi video đã cuộn khuất (nghe tiếng mà không thấy
    // đâu). Không thì phải ra lệnh dừng, vì seekTo tự phát nếu video gốc chưa từng phát.
    const playing = info?.state === 1 || info?.state === 3;
    command(original, playing && original.getBoundingClientRect().width > 0 ? "playVideo" : "pauseVideo");
  }
  pinned = null;
  audio = null;
  notify();
}
