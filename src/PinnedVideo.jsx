import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import IconButton, { PinIcon } from "./IconButton.jsx";
import VideoControls from "./VideoControls.jsx";
import { setPinnedFrame } from "./pin.js";

const BOX_KEY = "excalidraw-host:pin-box";
const MIN_W = 320;

const readBox = () => {
  try {
    const b = JSON.parse(localStorage.getItem(BOX_KEY) || "null");
    if (b && [b.x, b.y, b.w].every(Number.isFinite)) return b;
  } catch {
    // dùng chỗ mặc định
  }
  return { x: window.innerWidth - 16 - 420, y: 64, w: 420 };
};

// Giữ khung trong màn hình (cửa sổ có thể đã bị thu nhỏ từ lần trước).
const fit = (b, ratio) => {
  const w = Math.round(Math.min(Math.max(b.w, MIN_W), window.innerWidth - 16));
  const h = Math.round(w * ratio);
  return {
    x: Math.round(Math.min(Math.max(b.x, 8), window.innerWidth - w - 8)),
    y: Math.round(Math.min(Math.max(b.y, 8), Math.max(8, window.innerHeight - h - 8))),
    w,
  };
};

// Khung video ghim, nổi cố định trên trang. Thanh điều khiển nằm đè lên mép trên của video và chỉ
// hiện khi rà chuột vào khung. Kéo thanh đó để dời, kéo góc dưới phải để đổi cỡ.
// snapping: đang chụp khung hình, giấu thanh đi cho khỏi lọt vào ảnh.
export default function PinnedVideo({ pin, snapping, onSnap, onClose }) {
  const [box, setBox] = useState(readBox);
  const [frame, setFrame] = useState(null);
  const [moving, setMoving] = useState(false);
  const [show, setShow] = useState(false);
  const [panel, setPanel] = useState(false);
  const drag = useRef(null);
  const root = useRef(null);
  const [, rerender] = useReducer((n) => n + 1, 0);

  useEffect(() => {
    window.addEventListener("resize", rerender);
    return () => window.removeEventListener("resize", rerender);
  }, []);
  // Chuột đi vào video YouTube (iframe của trang khác) thì trang không còn biết chuột ở đâu,
  // :hover tắt dù chuột vẫn nằm trên video. Nên: hiện khi chuột vào khung, chỉ ẩn khi chuột
  // chạm vào chỗ khác của trang.
  useEffect(() => {
    if (!show) return;
    const away = (e) => {
      if (!root.current?.contains(e.target)) setShow(false);
    };
    document.addEventListener("pointerover", away, true);
    return () => document.removeEventListener("pointerover", away, true);
  }, [show]);
  useEffect(() => setPinnedFrame(frame), [frame]);
  const getFrame = useCallback(() => frame, [frame]);

  const shown = fit(box, pin.ratio);
  const save = (b) => {
    try {
      localStorage.setItem(BOX_KEY, JSON.stringify(b));
    } catch {
      // không lưu được thì lần sau về chỗ mặc định
    }
  };

  // mode "move": dời khung; "size": đổi chiều rộng (chiều cao theo tỉ lệ video).
  const start = (mode) => (e) => {
    if (e.button !== 0 || (mode === "move" && e.target.closest("button, input"))) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, from: shown };
    setMoving(true);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    setBox(d.mode === "move" ? { ...d.from, x: d.from.x + dx, y: d.from.y + dy } : { ...d.from, w: d.from.w + dx });
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    setMoving(false);
    setBox((b) => {
      const f = fit(b, pin.ratio);
      save(f);
      return f;
    });
  };

  return (
    <div
      ref={root}
      className={`pinned-video ${moving ? "moving" : ""} ${show || moving || panel ? "show" : ""} ${snapping ? "snapping" : ""}`}
      onPointerOver={() => setShow(true)}
      style={{ left: shown.x, top: shown.y, width: shown.w }}
      // Không để chuột/phím lọt xuống bản vẽ bên dưới.
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="pinned-bar" onPointerDown={start("move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <svg className="pinned-grip" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
        <VideoControls getFrame={getFrame} onSnap={onSnap} onPanel={setPanel} />
        <span className="pinned-space" />
        <IconButton label="Unpin" title="Unpin: put the video back into the drawing" active aria-pressed onPress={onClose}>
          <PinIcon on />
        </IconButton>
      </div>
      <iframe
        ref={setFrame}
        className="pinned-frame"
        src={pin.src}
        style={{ height: Math.round(shown.w * pin.ratio) }}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        title="Pinned video"
      />
      {/* Đang ẩn thanh thì lớp này che iframe để bắt được chuột đi vào giữa video; hiện rồi thì gỡ ra. */}
      {!show && !panel && <div className="pinned-catch" />}
      <div
        className="pinned-resize"
        onPointerDown={start("size")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        title="Drag to resize"
      />
    </div>
  );
}
