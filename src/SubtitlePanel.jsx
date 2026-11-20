import { useEffect, useReducer } from "react";
import {
  COMMON_LANGUAGES,
  getSubtitleSettings,
  playerInfo,
  setSubtitleSettings,
  SIZES,
  subscribe,
} from "./youtube.js";

// Bảng chỉnh phụ đề của video YouTube đang chọn: bật/tắt, dịch sang ngôn ngữ nào, cỡ chữ.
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
  if (!info) note = "Only YouTube videos are supported.";
  else if (settings.on && !caps) note = "Subtitles appear once the video is playing.";
  else if (settings.on && caps && !source?.languageCode) note = "This video has no subtitles.";

  return (
    <div className={`subs-panel ${className}`} style={style} role="dialog" aria-label="Subtitles">
      <label className="subs-row">
        <span>Subtitles</span>
        <input
          type="checkbox"
          className="switch"
          aria-label="Show subtitles"
          checked={settings.on}
          onChange={(e) => setSubtitleSettings({ on: e.target.checked })}
        />
      </label>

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
