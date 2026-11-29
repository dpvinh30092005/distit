import { useEffect, useReducer } from "react";
import {
  COMMON_LANGUAGES,
  getSubtitleSettings,
  playerInfo,
  setSubtitleSettings,
  SIZES,
  subscribe,
} from "./youtube.js";

// Bảng chỉnh phụ đề của một video YouTube: dịch sang ngôn ngữ nào, cỡ chữ. Bật/tắt là nút CC cạnh nó;
// chọn ngôn ngữ hay cỡ chữ ở đây thì phụ đề tự bật.
export default function SubtitlePanel({ iframe, className = "", style }) {
  const [, rerender] = useReducer((n) => n + 1, 0);
  useEffect(() => subscribe(rerender), []);

  const settings = getSubtitleSettings();
  const info = playerInfo(iframe);
  const caps = info?.captions;
  const source = caps?.track?.languageCode ? caps.track : caps?.tracklist?.[0];
  const all = caps?.translationLanguages?.length ? caps.translationLanguages : COMMON_LANGUAGES;
  const common = COMMON_LANGUAGES.map((c) => all.find((l) => l.languageCode === c.languageCode)).filter(Boolean);
  const rest = all
    .filter((l) => !COMMON_LANGUAGES.some((c) => c.languageCode === l.languageCode))
    .sort((a, b) => a.languageName.localeCompare(b.languageName));

  let note = null;
  if (!settings.on) note = "Subtitles are off. Pick a language or size to turn them on.";
  else if (!caps) note = info?.state === 1 ? "No subtitles found for this video." : "Subtitles appear once the video is playing.";
  else if (!source?.languageCode) note = "This video has no subtitles.";

  return (
    <div
      className={`subs-panel ${className}`}
      style={style}
      role="dialog"
      aria-label="Subtitle settings"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <label className="subs-row subs-col">
        <span>Translate to</span>
        <select value={settings.lang} onChange={(e) => setSubtitleSettings({ lang: e.target.value, on: true })}>
          <option value="">
            Original{source?.languageName ? ` (${source.languageName})` : ""}
          </option>
          <optgroup label="Common">
            {common.map((l) => (
              <option key={l.languageCode} value={l.languageCode}>
                {l.languageName}
              </option>
            ))}
          </optgroup>
          {rest.length > 0 && (
            <optgroup label="All languages">
              {rest.map((l) => (
                <option key={l.languageCode} value={l.languageCode}>
                  {l.languageName}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>

      <div className="subs-row subs-col">
        <span>Text size</span>
        <div className="subs-sizes" role="radiogroup" aria-label="Text size">
          {SIZES.map((s) => (
            <button
              key={s.value}
              role="radio"
              aria-checked={settings.size === s.value}
              className={settings.size === s.value ? "active" : ""}
              onClick={() => setSubtitleSettings({ size: s.value, on: true })}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {note && <p className="subs-note">{note}</p>}
      <p className="subs-hint">
        Translation is YouTube&apos;s automatic one. Text color and background: the gear icon in the video →
        Subtitles/CC → Options.
      </p>
    </div>
  );
}
