import { useEffect, useRef, useState } from "react";

// Màn hình chọn vùng sau khi chụp: kéo chuột khoanh phần muốn giữ, thả ra là chèn vào bản vẽ.
// shot là canvas chứa nguyên khung hình vừa chụp.
export default function CaptureOverlay({ shot, onPick, onCancel }) {
  const [url, setUrl] = useState(null);
  const [drag, setDrag] = useState(null);
  const rootRef = useRef(null);
  const imgRef = useRef(null);

  useEffect(() => {
    let objectUrl = null;
    let alive = true;
    shot.toBlob((blob) => {
      if (!alive || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    rootRef.current?.focus();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [shot]);

  const whole = () => onPick({ x: 0, y: 0, width: shot.width, height: shot.height });

  // Toạ độ chuột -> toạ độ trên ảnh đang hiện (đã thu nhỏ cho vừa màn hình).
  const point = (e) => {
    const r = imgRef.current.getBoundingClientRect();
    return {
      x: Math.min(Math.max(e.clientX - r.left, 0), r.width),
      y: Math.min(Math.max(e.clientY - r.top, 0), r.height),
    };
  };

  const box = drag && {
    left: Math.min(drag.a.x, drag.b.x),
    top: Math.min(drag.a.y, drag.b.y),
    width: Math.abs(drag.b.x - drag.a.x),
    height: Math.abs(drag.b.y - drag.a.y),
  };
  const scale = imgRef.current ? shot.width / imgRef.current.getBoundingClientRect().width : 1;

  const finish = () => {
    setDrag(null);
    if (!box || box.width < 4 || box.height < 4) return;
    onPick({
      x: Math.round(box.left * scale),
      y: Math.round(box.top * scale),
      width: Math.max(1, Math.round(box.width * scale)),
      height: Math.max(1, Math.round(box.height * scale)),
    });
  };

  return (
    <div
      ref={rootRef}
      className="capture-overlay"
      tabIndex={-1}
      // Không để phím bấm lọt xuống Excalidraw.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter") whole();
      }}
    >
      <div className="capture-bar">
        <span>Drag over the part you want to keep.</span>
        <button onClick={whole}>Insert whole</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
      {url && (
        <div
          className="capture-stage"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = point(e);
            setDrag({ a: p, b: p });
          }}
          onPointerMove={(e) => drag && setDrag({ ...drag, b: point(e) })}
          onPointerUp={finish}
          onPointerCancel={() => setDrag(null)}
        >
          <img ref={imgRef} src={url} alt="Screen capture" draggable={false} />
          {box && (
            <div className="capture-box" style={box}>
              <span>
                {Math.round(box.width * scale)} × {Math.round(box.height * scale)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
