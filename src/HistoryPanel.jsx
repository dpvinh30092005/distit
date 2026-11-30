import { useEffect, useState } from "react";
import * as api from "./api.js";
import { renderSlide } from "./slides.js";
import { getCommonBounds } from "@excalidraw/excalidraw";

const label = (at) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return `${d.toLocaleDateString("en-GB")} ${time}`;
};

const preview = async (data) => {
  const elements = (data.elements || []).filter((e) => !e.isDeleted);
  if (!elements.length) return null;
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const slide = { x: x1, y: y1, width: x2 - x1, height: y2 - y1, frame: null };
  const scene = { elements, appState: data.appState || {}, files: data.files || {} };
  return (await renderSlide(slide, scene, { maxWidth: 1200, maxHeight: 900 })).toDataURL("image/jpeg", 0.9);
};

// Các bản cũ của bản vẽ: xem trước rồi khôi phục. Danh sách bản cũ nằm trên đĩa, server tự giữ.
export default function HistoryPanel({ name, title, onRestore, onClose }) {
  const [versions, setVersions] = useState(null);
  const [picked, setPicked] = useState(null);
  const [shown, setShown] = useState(null);
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    let live = true;
    api.listVersions(name).then(
      (r) => {
        if (!live) return;
        setVersions(r.versions);
        setPicked(r.versions[0] ?? null);
      },
      (err) => live && setError(err.message),
    );
    return () => {
      live = false;
    };
  }, [name]);

  useEffect(() => {
    if (!picked) return;
    let live = true;
    setShown(null);
    api
      .loadVersion(name, picked)
      .then(async (data) => ({ at: picked, image: await preview(data) }))
      .then(
        (r) => live && setShown(r),
        (err) => live && setError(err.message),
      );
    return () => {
      live = false;
    };
  }, [name, picked]);

  const restore = async () => {
    setRestoring(true);
    setError("");
    try {
      await onRestore(picked);
    } catch (err) {
      setError(err.message);
      setRestoring(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && !restoring && onClose()}
      // Không để phím bấm lọt xuống Excalidraw.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !restoring) onClose();
      }}
    >
      <div className="dialog history" role="dialog" aria-modal="true" aria-labelledby="history-title">
        <header>
          <h2 id="history-title">Version history: {title}</h2>
          <button className="icon" autoFocus onClick={onClose} disabled={restoring} title="Close" aria-label="Close">
            ✕
          </button>
        </header>
        {versions?.length === 0 && (
          <p>No older versions yet. One is kept about every 5 minutes while you draw.</p>
        )}
        {versions === null && !error && <p>Loading…</p>}
        {versions?.length > 0 && (
          <div className="history-body">
            <ul className="history-list">
              {versions.map((at) => (
                <li key={at}>
                  <button aria-pressed={at === picked} className={at === picked ? "active" : ""} onClick={() => setPicked(at)}>
                    {label(at)}
                  </button>
                </li>
              ))}
            </ul>
            <div className="history-preview">
              {shown?.image && <img src={shown.image} alt={`The drawing at ${label(shown.at)}`} />}
              {shown && !shown.image && <span>Empty drawing</span>}
              {!shown && !error && <span>Loading…</span>}
            </div>
          </div>
        )}
        {error && (
          <p className="history-error" role="alert">
            {error === "No such API" ? "Restart Distit (close and reopen start.bat) to use version history." : error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary" onClick={onClose} disabled={restoring}>
            Close
          </button>
          {versions?.length > 0 && (
            <button
              className="primary"
              onClick={restore}
              disabled={restoring || !shown}
              title="The current drawing is kept as a version first, so you can come back to it"
            >
              {restoring ? "Restoring…" : "Restore this version"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
