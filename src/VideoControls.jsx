import { useEffect, useReducer, useRef, useState } from "react";
import IconButton, { CameraIcon, ChevronIcon, PauseIcon, PlayIcon, SubtitlesIcon, VolumeIcon } from "./IconButton.jsx";
import SubtitlePanel from "./SubtitlePanel.jsx";
import {
  getSubtitleSettings,
  playerInfo,
  setSubtitleSettings,
  setVolume,
  subscribe,
  toggleMute,
  togglePlay,
} from "./youtube.js";

// Bảng phụ đề mở dưới thanh nút nếu đủ chỗ, không thì mở lên trên; cao vừa chỗ trống.
const panelPlace = (bar) => {
  const below = window.innerHeight - bar.bottom - 16;
  const above = bar.top - 16;
  const up = below < 280 && above > below;
  return { className: up ? "up" : "", style: { maxHeight: Math.max(160, up ? above : below) } };
};

// Bộ nút của một video: phát, âm lượng, phụ đề, chụp khung hình. Thanh dưới video và khung ghim
// dùng chung bộ này nên nút nào cũng làm đúng một việc ở cả hai chỗ.
// getFrame: lấy iframe lúc bấm/vẽ, vì iframe của video mới thêm có sau lần vẽ đầu.
export default function VideoControls({ getFrame, onSnap, onPanel }) {
  const [, rerender] = useReducer((n) => n + 1, 0);
  const [panel, setPanel] = useState(null);
  const row = useRef(null);
  useEffect(() => subscribe(rerender), []);

  const open = !!panel;
  useEffect(() => {
    onPanel?.(open);
  }, [open, onPanel]);
  // Bấm ra ngoài thanh nút, hoặc Esc, thì đóng bảng phụ đề.
  useEffect(() => {
    if (!open) return;
    const away = (e) => {
      if (!row.current?.contains(e.target)) setPanel(null);
    };
    const esc = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setPanel(null);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  const iframe = getFrame();
  const info = playerInfo(iframe);
  const playing = info?.state === 1 || info?.state === 3;
  const silent = info && (info.muted || info.volume === 0);
  const subs = getSubtitleSettings().on;

  return (
    <div className="video-controls" ref={row}>
      {info && (
        <>
          <IconButton
            label={playing ? "Pause" : "Play"}
            title={info.ready ? undefined : "The video is still loading"}
            disabled={!info.ready}
            onPress={() => togglePlay(getFrame())}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </IconButton>
          <IconButton label={silent ? "Unmute" : "Mute"} disabled={!info.ready} onPress={() => toggleMute(getFrame())}>
            <VolumeIcon silent={silent} loud={info.volume > 50} />
          </IconButton>
          <input
            className="video-volume"
            type="range"
            min="0"
            max="100"
            step="5"
            disabled={!info.ready}
            value={silent ? 0 : info.volume}
            onChange={(e) => setVolume(getFrame(), Number(e.target.value))}
            aria-label="Volume"
            title={`Volume ${silent ? 0 : info.volume}%`}
          />
          <span className="video-sep" />
          <IconButton
            label="Subtitles"
            title={subs ? "Turn subtitles off" : "Turn subtitles on"}
            active={subs}
            aria-pressed={subs}
            onPress={() => setSubtitleSettings({ on: !subs })}
          >
            <SubtitlesIcon />
          </IconButton>
          <IconButton
            className="chevron"
            label="Subtitle settings"
            title="Subtitle language and size"
            active={open}
            aria-expanded={open}
            onPress={() => setPanel(open ? null : panelPlace(row.current.getBoundingClientRect()))}
          >
            <ChevronIcon />
          </IconButton>
        </>
      )}
      {onSnap && (
        <IconButton label="Snapshot" title="Snapshot: put a picture of the current frame next to the video" onPress={onSnap}>
          <CameraIcon />
        </IconButton>
      )}
      {panel && info && <SubtitlePanel iframe={iframe} {...panel} />}
    </div>
  );
}
