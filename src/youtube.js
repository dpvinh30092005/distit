// Điều khiển phụ đề của video YouTube nhúng qua API nhúng chính thức của YouTube (iframe có
// enablejsapi=1, Excalidraw đã bật sẵn). Chữ phụ đề vẫn do trình phát YouTube vẽ trong khung
// video; app chỉ ra lệnh bật/tắt, chọn ngôn ngữ dịch tự động và cỡ chữ.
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
  if (msg?.event === "onReady" || msg?.event === "initialDelivery") p.ready = true;
  if (msg?.event === "infoDelivery" && info && "playerState" in info && info.playerState !== p.state) {
    p.state = info.playerState;
    apply(p);
    notify();
  }
  if (msg?.event === "apiInfoDelivery" && info?.captions) {
    p.captions = { ...p.captions, ...info.captions };
    // Đổi track xong, trình phát báo lại; chỉ đặt lại khi người dùng đổi lựa chọn.
    apply(p);
    notify();
  }
}

// Tìm các iframe YouTube mới (hoặc vừa đổi link) và đăng ký nghe trình phát trong đó.
function scan() {
  const now = Date.now();
  for (const iframe of document.querySelectorAll("iframe.excalidraw__embeddable")) {
    const win = iframe.contentWindow;
    if (!win || !isYouTube(iframe)) continue;
    let p = players.get(win);
    if (!p || p.src !== iframe.src) {
      p = { win, iframe, src: iframe.src, ready: false, state: -1, captions: null, applied: null, hello: 0 };
      players.set(win, p);
    }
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

// Thông tin phụ đề của trình phát trong iframe này (null nếu không phải video YouTube).
export function playerInfo(iframe) {
  const p = iframe && players.get(iframe.contentWindow);
  return p ? { ready: p.ready, state: p.state, captions: p.captions } : null;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
