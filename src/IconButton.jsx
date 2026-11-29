// Nút biểu tượng dùng chung cho thanh nút của video (dưới video và trên khung ghim).
// Chạy ngay lúc nhấn chuột: nhấn lọt xuống thì Excalidraw bỏ chọn video và nút biến mất trước
// khi kịp có click. Bàn phím (Enter, Space) vẫn dùng được qua click không kèm chuột.
export default function IconButton({
  label,
  title = label,
  active = false,
  disabled = false,
  onPress,
  className = "",
  children,
  ...rest
}) {
  return (
    <button
      type="button"
      className={`video-btn ${active ? "active" : ""} ${className}`}
      aria-label={label}
      aria-disabled={disabled || undefined}
      title={title}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (!disabled) onPress();
      }}
      onClick={(e) => {
        if (e.detail === 0 && !disabled) onPress();
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

const svg = { viewBox: "0 0 24 24", width: 16, height: 16, "aria-hidden": true };
const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" };

export const PlayIcon = () => (
  <svg {...svg}>
    <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);
export const PauseIcon = () => (
  <svg {...svg}>
    <path d="M8 5v14M16 5v14" {...line} strokeWidth="2.6" />
  </svg>
);
export const VolumeIcon = ({ silent, loud }) => (
  <svg {...svg}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" {...line} />
    {silent ? (
      <path d="m16 9.5 5 5m0-5-5 5" {...line} />
    ) : (
      <>
        <path d="M15.5 9.5a3.5 3.5 0 0 1 0 5" {...line} />
        {loud && <path d="M18 7a7 7 0 0 1 0 10" {...line} />}
      </>
    )}
  </svg>
);
export const SubtitlesIcon = () => (
  <svg {...svg}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" {...line} />
    <path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6m6-3.6a2.2 2.2 0 1 0 0 3.6" {...line} />
  </svg>
);
export const ChevronIcon = () => (
  <svg {...svg} width="10" height="10">
    <path d="m5 9 7 7 7-7" {...line} strokeWidth="2.6" />
  </svg>
);
export const CameraIcon = () => (
  <svg {...svg}>
    <path d="M4 8a2 2 0 0 1 2-2h1.5l1.5-2h6l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" {...line} />
    <circle cx="12" cy="12.5" r="3.2" {...line} />
  </svg>
);
export const PinIcon = ({ on }) => (
  <svg {...svg}>
    <path d="M9 4h6l-1 5 3 3v2H7v-2l3-3zM12 14v6" {...line} fill={on ? "currentColor" : "none"} />
  </svg>
);
export const LinkIcon = () => (
  <svg {...svg}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" {...line} />
  </svg>
);
export const VideoIcon = () => (
  <svg {...svg}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" {...line} />
    <path d="m10 9 5 3-5 3z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);
