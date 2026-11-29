// Điều khiển video YouTube nhúng qua API nhúng chính thức của YouTube (iframe có enablejsapi=1,
// Excalidraw đã bật sẵn): phát/tạm dừng, âm lượng, và phụ đề. Chữ phụ đề vẫn do trình phát
// YouTube vẽ trong khung video; app chỉ ra lệnh bật/tắt, chọn ngôn ngữ dịch tự động và cỡ chữ.
//
// Một lựa chọn dùng chung cho mọi video: bật rồi thì video nào phát cũng tự hiện phụ đề đã dịch.

const SETTINGS_KEY = "excalidraw-host:subs";
const YT_ORIGIN = /^https:\/\/www\.youtube(-nocookie)?\.com$/;

// Cỡ chữ của YouTube: -1 (nhỏ) tới 3 (rất to), 0 là mặc định.
export const SIZES = [
  { value: -1, label: "S" },
  { value: 0, label: "M" },
  { value: 1, label: "L" },
  { value: 2, label: "XL" },
  { value: 3, label: "XXL" },
];

// Hiện trước khi trình phát gửi danh sách đầy đủ (danh sách chỉ có sau khi video đã phát).
export const COMMON_LANGUAGES = [
  { languageCode: "vi", languageName: "Vietnamese" },
  { languageCode: "en", languageName: "English" },
  { languageCode: "ja", languageName: "Japanese" },
  { languageCode: "ko", languageName: "Korean" },
  { languageCode: "zh-Hans", languageName: "Chinese (Simplified)" },
  { languageCode: "zh-Hant", languageName: "Chinese (Traditional)" },
  { languageCode: "fr", languageName: "French" },
  { languageCode: "de", languageName: "German" },
  { languageCode: "es", languageName: "Spanish" },
  { languageCode: "ru", languageName: "Russian" },
  { languageCode: "th", languageName: "Thai" },
];

const readSettings = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
    return {
      on: !!s.on,
      lang: typeof s.lang === "string" ? s.lang : "vi",
      size: SIZES.some((x) => x.value === s.size) ? s.size : 0,
    };
  } catch {
    return { on: false, lang: "vi", size: 0 };
  }
};

let settings = readSettings();
// contentWindow của iframe -> trạng thái trình phát trong đó.
const players = new Map();
const listeners = new Set();
let started = false;

const notify = () => listeners.forEach((fn) => fn());

const send = (p, func, args = []) => {
  try {
    p.win.postMessage(JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }), "*");
  } catch {
    // iframe vừa bị gỡ: bỏ qua.
  }
};

const isYouTube = (iframe) => {
  try {
    const u = new URL(iframe.src);
    return YT_ORIGIN.test(u.origin) && u.searchParams.get("enablejsapi") === "1";
  } catch {
    return false;
  }
};

const wanted = () => `${settings.lang}|${settings.size}`;

// Đặt phụ đề theo lựa chọn hiện tại. Module phụ đề của YouTube chỉ chạy khi video đã phát,
// nên chưa có thông tin phụ đề thì xin nạp module và chờ lần sau.
function apply(p) {
  if (!settings.on) return;
  const caps = p.captions;
  if (!caps) {
    if (p.state === 1 || p.state === 2) send(p, "loadModule", ["captions"]);
    return;
  }
  if (p.applied === wanted()) return;
  const current = caps.track?.languageCode ? caps.track : caps.tracklist?.[0];
  if (!current?.languageCode) return; // video không có phụ đề nào
  const { translationLanguage: _old, ...track } = current;
  if (settings.lang && settings.lang !== track.languageCode) {
    const name = caps.translationLanguages?.find((l) => l.languageCode === settings.lang)?.languageName;
    track.translationLanguage = { languageCode: settings.lang, languageName: name || settings.lang };
  }
  send(p, "setOption", ["captions", "track", track]);
  send(p, "setOption", ["captions", "fontSize", settings.size]);
  p.applied = wanted();
}

function onMessage(e) {
  if (!YT_ORIGIN.test(e.origin)) return;
  const p = players.get(e.source);
  if (!p) return;
  let msg;
  try {
    msg = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  const info = msg?.info;
  if (!p.ready && /^(onReady|initialDelivery|infoDelivery)$/.test(msg?.event)) {
    p.ready = true;
    notify();
  }
  if ((msg?.event === "infoDelivery" || msg?.event === "initialDelivery") && info) {
    // Thời gian phát cũng được gửi liên tục: chỉ vẽ lại khi trạng thái, tiếng hay âm lượng đổi.
    if ("currentTime" in info) p.time = info.currentTime;
    let changed = false;
    if ("muted" in info && info.muted !== p.muted) {
      p.muted = info.muted;
      changed = true;
    }
    if ("volume" in info && info.volume !== p.volume) {
      p.volume = info.volume;
      changed = true;
    }
    if ("playerState" in info && info.playerState !== p.state) {
      p.state = info.playerState;
      apply(p);
      changed = true;
    }
    if (changed) notify();
  }
  if (msg?.event === "apiInfoDelivery" && info?.captions) {
    p.captions = { ...p.captions, ...info.captions };
    // Đổi track xong, trình phát báo lại; chỉ đặt lại khi người dùng đổi lựa chọn.
    apply(p);
    notify();
  }
}

// Trình phát trong iframe này (đăng ký mới nếu chưa có hoặc vừa đổi link); null nếu không phải YouTube.
function playerOf(iframe) {
  const win = iframe?.contentWindow;
  if (!win || !isYouTube(iframe)) return null;
  let p = players.get(win);
  if (!p || p.src !== iframe.src) {
    p = {
      win,
      iframe,
      src: iframe.src,
      ready: false,
      state: -1,
      muted: false,
      volume: 100,
      time: 0,
      captions: null,
      applied: null,
      hello: 0,
    };
    players.set(win, p);
  }
  return p;
}

// Tìm các iframe YouTube mới (hoặc vừa đổi link) và đăng ký nghe trình phát trong đó.
function scan() {
  const now = Date.now();
  // Video trong bản vẽ, và video đang ghim nổi trên trang.
  for (const iframe of document.querySelectorAll("iframe.excalidraw__embeddable, iframe.pinned-frame")) {
    const known = players.get(iframe.contentWindow);
    const p = playerOf(iframe);
    if (!p) continue;
    if (p !== known) notify();
    const { win } = p;
    if (!p.ready && now - p.hello > 3000) {
      p.hello = now;
      try {
        win.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*");
      } catch {
        // bỏ qua
      }
    }
  }
  for (const [win, p] of players) if (!p.iframe.isConnected) players.delete(win);
}

export function startYouTube() {
  if (started) return;
  started = true;
  window.addEventListener("message", onMessage);
  scan();
  setInterval(scan, 1500);
}

export const getSubtitleSettings = () => settings;

export function setSubtitleSettings(patch) {
  const wasOn = settings.on;
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // không lưu được thì chỉ có tác dụng tới khi tải lại trang
  }
  for (const p of players.values()) {
    if (!settings.on) {
      if (wasOn) {
        send(p, "unloadModule", ["captions"]);
        p.captions = null;
        p.applied = null;
      }
    } else {
      if (!p.captions) send(p, "loadModule", ["captions"]);
      apply(p);
    }
  }
  notify();
}

// Thông tin trình phát trong iframe này (null nếu không phải video YouTube). state: -1 chưa phát,
// 0 hết, 1 đang phát, 2 tạm dừng, 3 đang tải, 5 đã sẵn sàng.
export function playerInfo(iframe) {
  const p = iframe && playerOf(iframe);
  return p ? { ready: p.ready, state: p.state, muted: p.muted, volume: p.volume, captions: p.captions } : null;
}

const isPlaying = (p) => p.state === 1 || p.state === 3;

// Giây đang phát gần nhất mà trình phát báo về (0 nếu chưa biết).
export const currentTime = (iframe) => (iframe && playerOf(iframe)?.time) || 0;

// Gửi một lệnh bất kỳ của API nhúng YouTube (pauseVideo, seekTo…).
export function command(iframe, func, args = []) {
  const p = playerOf(iframe);
  if (p) send(p, func, args);
}

// Phát hoặc tạm dừng. Đổi trạng thái ngay trên nút, trình phát báo lại sau.
export function togglePlay(iframe) {
  const p = playerOf(iframe);
  if (!p) return;
  const play = !isPlaying(p);
  send(p, play ? "playVideo" : "pauseVideo");
  p.state = play ? 1 : 2;
  notify();
}

export function toggleMute(iframe) {
  const p = playerOf(iframe);
  if (!p) return;
  const mute = !(p.muted || p.volume === 0);
  if (!mute && p.volume === 0) setVolume(iframe, 50);
  send(p, mute ? "mute" : "unMute");
  p.muted = mute;
  notify();
}

// Âm lượng 0–100. Kéo lên khỏi 0 thì tự bật tiếng lại.
export function setVolume(iframe, volume) {
  const p = playerOf(iframe);
  if (!p) return;
  send(p, "setVolume", [volume]);
  p.volume = volume;
  if (volume > 0 && p.muted) {
    send(p, "unMute");
    p.muted = false;
  }
  notify();
}

// Đặt âm lượng và tắt/bật tiếng cùng lúc (chuyển từ trình phát này sang trình phát kia).
export function setAudio(iframe, { volume, muted }) {
  const p = playerOf(iframe);
  if (!p) return;
  send(p, "setVolume", [volume]);
  send(p, muted ? "mute" : "unMute");
  p.volume = volume;
  p.muted = muted;
  notify();
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
