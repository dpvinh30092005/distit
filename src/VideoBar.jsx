import { useLayoutEffect, useRef, useState } from "react";
import IconButton, { LinkIcon, PinIcon } from "./IconButton.jsx";
import VideoControls from "./VideoControls.jsx";

// Thanh nút của video đang chọn: nằm giữa, ngay dưới video, không tràn khỏi vùng vẽ (kẻo đè lên
// thanh bên hay cụm zoom ở đáy). Video đang ghim thì bộ nút điều khiển ở trên khung ghim, ở đây
// chỉ còn nút bỏ ghim.
export default function VideoBar({ spot, pinned, canPin, canLink, getFrame, onSnap, onPin, onLink }) {
  const root = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    const measure = () => setWidth(el.offsetWidth);
    const ro = new ResizeObserver(measure);
    measure();
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { area } = spot;
  const left = Math.max(
    area.left + 8,
    Math.min(spot.left + spot.width / 2 - width / 2, area.left + area.width - width - 8),
  );
  const top = Math.max(area.top + 72, Math.min(spot.top + spot.height + 14, area.top + area.height - 112));

  return (
    <div
      ref={root}
      className="video-tools"
      style={{ left, top, visibility: width ? "visible" : "hidden" }}
      // Không để nhấn chuột, phím lọt xuống bản vẽ.
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {!pinned && <VideoControls getFrame={getFrame} onSnap={onSnap} />}
      {!pinned && (canPin || canLink) && <span className="video-sep" />}
      {canPin && (
        <IconButton
          className={pinned ? "with-label" : ""}
          label={pinned ? "Unpin" : "Pin"}
          title={pinned ? "Unpin: put the video back into the drawing" : "Pin: keep the video on screen while you move around"}
          active={pinned}
          aria-pressed={pinned}
          onPress={onPin}
        >
          <PinIcon on={pinned} />
          {pinned && "Unpin"}
        </IconButton>
      )}
      {canLink && !pinned && (
        <IconButton label="Show as link" title="Show as a link (you can switch back any time)" onPress={onLink}>
          <LinkIcon />
        </IconButton>
      )}
    </div>
  );
}
