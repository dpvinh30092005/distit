import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  Footer,
  getSceneVersion,
  newElementWith,
  restoreElements,
  serializeAsJSON,
  serializeLibraryAsJSON,
  useHandleLibrary,
} from "@excalidraw/excalidraw";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as api from "./api.js";
import { removeImageBackground } from "./removeBg.js";
import { canCaptureScreen, cropToDataURL, grabElement, grabScreen } from "./capture.js";
import CaptureOverlay from "./CaptureOverlay.jsx";
import VideoBar from "./VideoBar.jsx";
import IconButton, { VideoIcon } from "./IconButton.jsx";
import PinnedVideo from "./PinnedVideo.jsx";
import HistoryPanel from "./HistoryPanel.jsx";
import Presenter from "./Presenter.jsx";
import ContentsPanel from "./ContentsPanel.jsx";
import SlidesPanel from "./SlidesPanel.jsx";
import { listSlides } from "./slides.js";
import { getPinned, pin, pinnedFrame, subscribe as subscribePin, unpin } from "./pin.js";
import { startYouTube } from "./youtube.js";
import Sidebar, { ancestorsOf, baseOf, isInside, joinPath, parentOf } from "./Sidebar.jsx";

const SAVE_DELAY = 1000;
const RETRY_DELAY = 5000;
const LAST_KEY = "excalidraw-host:last";
const THEME_KEY = "excalidraw-host:theme";
const SIDEBAR_KEY = "excalidraw-host:sidebar";
const HIGHLIGHT_KEY = "excalidraw-host:highlight";
const OPEN_FOLDERS_KEY = "excalidraw-host:open-folders";
const PROPS_KEY = "excalidraw-host:props-panel";
const TOOLBAR_KEY = "excalidraw-host:toolbar";
// Chỗ đang xem (cuộn, zoom) của từng bản vẽ, để F5 hay mở lại vẫn đúng chỗ cũ thay vì nhảy
// về zoom 100% giữa bản vẽ (video to sẽ phủ kín màn hình).
const VIEWS_KEY = "excalidraw-host:views";
const loadViews = () => {
  try {
    return JSON.parse(store.get(VIEWS_KEY) || "{}") || {};
  } catch {
    return {};
  }
};
const saveView = (name, view) => {
  const views = loadViews();
  if (view) views[name] = view;
  else delete views[name];
  store.set(VIEWS_KEY, JSON.stringify(views));
};

// Bút highlight = bút vẽ tự do của Excalidraw với màu dạ quang, trong suốt và nét dày.
// Nét vẽ xong được làm đều (xem evenOutStrokes). Đo trên canvas: nét đều dày khoảng
// strokeWidth × 5.9 px ở zoom 100% (Excalidraw dùng size = strokeWidth × 4.25, nét thật
// dày hơn khoảng 1.4 lần).
const FREEDRAW_PX_PER_WIDTH = 5.9;
const HIGHLIGHT_COLORS = [
  { color: "#ffd43b", name: "Yellow" },
  { color: "#8ce99a", name: "Green" },
  { color: "#faa2c1", name: "Pink" },
  { color: "#74c0fc", name: "Blue" },
];
// Size tính bằng px trên màn hình ở mức zoom lúc vẽ, nên đặt bao nhiêu thì nét hiện ra
// đúng bấy nhiêu so với chữ đang nhìn, dù đang zoom 100% hay 350%.
const HIGHLIGHT_SIZE_MIN = 4;
const HIGHLIGHT_SIZE_MAX = 48;
const HIGHLIGHT_SIZES = [
  { size: 10, name: "Small" },
  { size: 18, name: "Medium" },
  { size: 30, name: "Large" },
];
const HIGHLIGHT_DEFAULT = { color: HIGHLIGHT_COLORS[0].color, size: 18, opacity: 40 };

const loadHighlightPrefs = () => {
  const raw = store.get(HIGHLIGHT_KEY);
  let saved = {};
  try {
    saved = JSON.parse(raw) || {};
  } catch {
    // Bản cũ chỉ lưu mã màu.
    if (raw?.startsWith("#")) saved = { color: raw };
  }
  const p = { ...HIGHLIGHT_DEFAULT };
  if (HIGHLIGHT_COLORS.some((c) => c.color === saved.color)) p.color = saved.color;
  const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (inRange(saved.size, HIGHLIGHT_SIZE_MIN, HIGHLIGHT_SIZE_MAX)) p.size = saved.size;
  if (inRange(saved.opacity, 10, 90)) p.opacity = saved.opacity;
  return p;
};

const highlightPen = (p, zoom) => ({
  currentItemStrokeColor: p.color,
  currentItemOpacity: p.opacity,
  currentItemStrokeWidth: p.size / (FREEDRAW_PX_PER_WIDTH * (zoom || 1)),
});

const emptyScene = () => ({
  type: "excalidraw",
  version: 2,
  source: window.location.origin,
  elements: [],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
});

// Dấu vân tay rẻ của nội dung bản vẽ. onChange của Excalidraw bắn liên tục (di chuột,
// chọn hình, cuộn...), chỉ khi dấu này đổi mới thật sự cần lưu.
// Không tính số ảnh: ảnh được nạp dần sau khi mở bản vẽ không phải là một thay đổi. Thêm, thay
// hay xóa ảnh luôn đổi phần tử, nên vẫn được nhận ra qua getSceneVersion.
const signature = (elements, appState) =>
  [getSceneVersion(elements || []), appState?.viewBackgroundColor ?? ""].join(":");

const byName = (a, b) => a.name.localeCompare(b.name, "vi", { numeric: true });

// Tên bản vẽ/thư mục người dùng gõ: "/" và "\\" sẽ thành thư mục con, nên không cho.
const checkName = (raw) => {
  const name = raw.trim();
  if (/[\\/]/.test(name)) throw new Error("Names cannot contain / or \\. Drag items onto a folder to move them.");
  return name;
};

const store = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Không lưu được tùy chọn giao diện thì bỏ qua, không ảnh hưởng bản vẽ.
    }
  },
};

// File ảnh của các item trong thư viện hình (id -> { id, mimeType, dataURL, created }).
// Excalidraw chỉ lưu phần tử trong thư viện, nên app tự giữ dữ liệu ảnh ở đây và ở server.
const libraryFiles = {};
let liveAPI = null;

// Link mà Excalidraw nhúng được thành video phát ngay trong bản vẽ.
const VIDEO_LINK = /^https?:\/\/(www\.|m\.)?(youtube\.com\/(watch|embed|shorts|live)|youtu\.be\/|vimeo\.com\/|player\.vimeo\.com\/)/i;
const isVideoLink = (url) => typeof url === "string" && VIDEO_LINK.test(url);

const youtubeId = (url) =>
  /(?:[?&]v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/.exec(url || "")?.[1] || null;

// Khung của hình có lọt vào vùng vẽ đang thấy không.
const inArea = (spot, area) =>
  spot.left < area.left + area.width &&
  spot.left + spot.width > area.left &&
  spot.top < area.top + area.height &&
  spot.top + spot.height > area.top;

// Excalidraw không cho lấy iframe theo id hình: chọn iframe phát đúng video của hình đó. Video
// cuộn khuất thì iframe còn đó nhưng cỡ 0. Nhiều hình cùng một video, hay không phải YouTube,
// thì xét thêm vị trí, và phải trùng chỗ: thà không có còn hơn điều khiển nhầm video khác.
const iframeOf = (id) => {
  const el = liveAPI?.getSceneElements().find((e) => e.id === id);
  if (!el) return null;
  const vid = youtubeId(el.link);
  const all = [...document.querySelectorAll("iframe.excalidraw__embeddable")];
  const same = vid ? all.filter((f) => youtubeId(f.src) === vid) : all;
  if (vid && same.length === 1) return same[0];
  const s = liveAPI.getAppState();
  const z = s.zoom.value;
  const cx = s.offsetLeft + (el.x + el.width / 2 + s.scrollX) * z;
  const cy = s.offsetTop + (el.y + el.height / 2 + s.scrollY) * z;
  const near = same
    .map((f) => ({ f, r: f.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0)
    .map(({ f, r }) => ({ f, d: Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) }))
    .sort((a, b) => a.d - b.d)[0];
  return near && near.d < (Math.min(el.width, el.height) * z) / 2 ? near.f : null;
};
// Ô xem trước trong thư viện đọc ảnh từ biến này (xem scripts/patch-excalidraw.mjs).
// Ảnh vừa thêm từ bản vẽ có thể chưa kịp vào libraryFiles nên tra thêm file của bản vẽ.
window.__EXCALIDRAW_LIBRARY_FILES__ = new Proxy(libraryFiles, {
  get: (target, id) => (typeof id === "string" ? target[id] || liveAPI?.getFiles()[id] : undefined),
  has: (target, id) => id in target || !!liveAPI?.getFiles()[id],
});

// user/onSignOut chỉ có ở chế độ tài khoản (Root truyền vào); chế độ local không có gì khác.
export default function App({ user, onSignOut }) {
  const [drawings, setDrawings] = useState([]);
  const [folders, setFolders] = useState([]);
  // Thư mục đang mở trong cây (nhớ qua các lần mở app).
  const [openFolders, setOpenFolders] = useState(() => {
    try {
      return new Set(JSON.parse(store.get(OPEN_FOLDERS_KEY)) || []);
    } catch {
      return new Set();
    }
  });
  const [dir, setDir] = useState("");
  const [current, setCurrent] = useState(null);
  const [scene, setScene] = useState(null);
  const [status, setStatus] = useState({ kind: "saved", at: null });
  const [error, setError] = useState("");
  // Màn hình hẹp thì mặc định thu gọn danh sách để nhường chỗ cho bản vẽ.
  const [open, setOpen] = useState(() => {
    const saved = store.get(SIDEBAR_KEY);
    return saved ? saved !== "closed" : window.innerWidth >= 800;
  });
  const [theme, setTheme] = useState(store.get(THEME_KEY) === "dark" ? "dark" : "light");
  const [editing, setEditing] = useState(null);
  // Hộp thoại xác nhận của app, thay cho window.confirm: hộp của trình duyệt là cửa sổ
  // hệ thống, nút bấm theo ngôn ngữ của Windows chứ không theo app.
  const [dialog, setDialog] = useState(null);
  const ask = useCallback((opts) => new Promise((resolve) => setDialog({ ...opts, resolve })), []);
  const answer = (ok) => {
    dialog?.resolve(ok);
    setDialog(null);
  };
  // Mỗi phút báo server là tab vẫn đang dùng, chỉ khi tab đang hiện trên màn hình.
  useEffect(() => {
    const beat = () => document.visibilityState === "visible" && api.ping();
    beat();
    const timer = setInterval(beat, 60_000);
    document.addEventListener("visibilitychange", beat);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
  }, []);
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  liveAPI = excalidrawAPI;
  // Chế độ tài khoản: ảnh nằm riêng trên server. serverImagesRef: các ảnh server chắc chắn đã có
  // (khỏi tải lên lại). imagesRef: ảnh đã tải về nhưng chưa thêm được vào cảnh đang mở.
  const serverImagesRef = useRef(new Set());
  const imagesRef = useRef({ scene: 0, files: [] });
  const apiRef = useRef({ scene: 0, api: null });
  const addLoadedImages = useCallback(() => {
    const q = imagesRef.current;
    const { scene, api: xapi } = apiRef.current;
    if (!q.files.length || q.scene !== scene || !xapi) return;
    // Excalidraw còn đang nạp cảnh thì chờ, kẻo ảnh bị cảnh mới đè mất.
    if (xapi.getAppState().isLoading) return void setTimeout(addLoadedImages, 50);
    xapi.addFiles(q.files.splice(0));
  }, []);
  const onExcalidrawAPI = useCallback(
    (xapi) => {
      apiRef.current = { scene: sceneIdRef.current, api: xapi };
      setExcalidrawAPI(xapi);
      setTimeout(addLoadedImages, 0);
    },
    [addLoadedImages],
  );
  const requestedFilesRef = useRef(new Set());
  const [selectedImages, setSelectedImages] = useState([]);
  // Id ảnh đang ở chế độ cắt (công cụ crop có sẵn của Excalidraw), null nếu không cắt.
  const [cropping, setCropping] = useState(null);
  const croppingRef = useRef(null);
  // Ảnh vừa chụp màn hình, đang chờ người dùng khoanh vùng.
  const [shot, setShot] = useState(null);
  // Video nhúng (YouTube...) đang được chọn hoặc đang xem: vị trí trên màn hình để đặt nút
  // chụp khung hình ngay dưới nó. snapping = đang chụp (ẩn nút để không lọt vào ảnh).
  const [videoSpot, setVideoSpot] = useState(null);
  // Video đang ghim nổi trên trang (hoặc null).
  const pinned = useSyncExternalStore(subscribePin, getPinned);
  const videoKeyRef = useRef("");
  // Link video (video đã thu gọn thành dòng link) đang được chọn: chỗ đặt nút "Show as video".
  const [linkSpot, setLinkSpot] = useState(null);
  const linkKeyRef = useRef("");
  const viewRef = useRef(null);
  const viewTimerRef = useRef(null);
  const [snapping, setSnapping] = useState(false);
  useEffect(() => startYouTube(), []);
  // Bảng thuộc tính bên trái của Excalidraw (màu, nét, độ mờ...): người dùng tự bật/tắt.
  const [propsOpen, setPropsOpen] = useState(() => store.get(PROPS_KEY) !== "hidden");
  // Bảng đó lúc này có gì để hiện không (đang chọn hình hoặc cầm công cụ vẽ). Không thì ẩn luôn nút
  // bật/tắt nó, kẻo bấm mà chẳng thấy gì đổi.
  const [styleUseful, setStyleUseful] = useState(false);
  const [toolbarOpen, setToolbarOpen] = useState(() => store.get(TOOLBAR_KEY) !== "hidden");
  const [bgTask, setBgTask] = useState(null);
  // Bảng slide, lịch sử phiên bản, và buổi trình chiếu đang chạy (hoặc null).
  const [slidesOpen, setSlidesOpen] = useState(false);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [show, setShow] = useState(null);
  // Hình cần nhảy tới sau khi mở một bản vẽ từ kết quả tìm: { name, id }.
  const focusRef = useRef(null);
  const selectedImagesRef = useRef([]);
  const bgBusyRef = useRef(false);
  // Bút highlight: highlightPrefs là màu, độ dày, độ đậm (nhớ qua các lần mở app).
  // highlightRef khác null khi đang bật, giữ kiểu bút trước khi bật để trả lại khi tắt
  // (kẻo bút thường cũng thành vàng nhạt) và id các nét đang vẽ chờ làm đều.
  const [highlightOn, setHighlightOn] = useState(false);
  const [highlightPrefs, setHighlightPrefs] = useState(loadHighlightPrefs);
  const highlightPrefsRef = useRef(highlightPrefs);
  const highlightRef = useRef(null);

  // Nối với libraries.excalidraw.com: khi bấm "Add to Excalidraw" bên đó, trang thư viện
  // mở lại app này kèm #addLibrary=<url>, hook này tải thư viện về và gộp vào thư viện hình.
  useHandleLibrary({ excalidrawAPI });

  const currentRef = useRef(null);
  const themeRef = useRef(theme);
  const sigRef = useRef(null);
  const pendingRef = useRef(null);
  const timerRef = useRef(null);
  const chainRef = useRef(Promise.resolve());
  const sceneIdRef = useRef(0);
  const libraryRef = useRef([]);
  const librarySavedRef = useRef(null);
  const libraryTimerRef = useRef(null);
  // true trong lúc server đang đổi tên/chuyển chỗ file của bản vẽ đang mở: chưa ghi gì,
  // kẻo ghi vào đường dẫn cũ.
  const holdRef = useRef(false);

  useEffect(() => {
    store.set(OPEN_FOLDERS_KEY, JSON.stringify([...openFolders]));
  }, [openFolders]);

  // Mở sẵn các thư mục chứa đường dẫn này, để thấy được nó trong cây.
  const reveal = useCallback((path) => {
    const want = ancestorsOf(path);
    setOpenFolders((set) => (want.every((f) => set.has(f)) ? set : new Set([...set, ...want])));
  }, []);

  const toggleFolder = useCallback((path) => {
    setOpenFolders((set) => {
      const next = new Set(set);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    const data = await api.listDrawings();
    setDrawings(data.drawings);
    setFolders(data.folders || []);
    setDir(data.dir);
    return data.drawings;
  }, []);

  // Ghi thay đổi đang chờ xuống đĩa ngay. Các lần ghi được xếp hàng nối tiếp để
  // bản cũ không bao giờ đè lên bản mới hơn.
  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    const job = pendingRef.current;
    if (!job || holdRef.current) return chainRef.current;
    pendingRef.current = null;
    setStatus({ kind: "saving" });
    chainRef.current = chainRef.current.then(async () => {
      try {
        // Chỉ ghi những ảnh còn được dùng. Ảnh cũ bị thay (ví dụ sau khi xóa nền) vẫn còn
        // trong bộ nhớ nên Ctrl+Z vẫn quay lại được, chỉ là không làm phình file.
        const used = new Set(job.elements.filter((e) => !e.isDeleted && e.fileId).map((e) => e.fileId));
        let files = Object.fromEntries(Object.entries(job.files || {}).filter(([id]) => used.has(id)));
        if (api.imagesApart()) {
          // Ảnh nào server chưa có thì tải lên trước, để bản vẽ không bao giờ trỏ tới ảnh thiếu.
          for (const file of Object.values(files)) {
            if (serverImagesRef.current.has(file.id)) continue;
            if (!(await api.hasImage(file.id))) await api.saveImage(file);
            serverImagesRef.current.add(file.id);
          }
          files = {};
        }
        const body = serializeAsJSON(job.elements, job.appState, files, "local");
        await api.saveDrawing(job.name, body);
        const at = Date.now();
        setDrawings((list) =>
          list.map((d) => (d.name === job.name ? { ...d, updatedAt: at, size: body.length } : d)),
        );
        if (!pendingRef.current) setStatus({ kind: "saved", at });
      } catch (err) {
        // Giữ lại để thử lại, trừ khi đã có thay đổi mới hơn đang chờ.
        if (!pendingRef.current) pendingRef.current = job;
        setStatus({ kind: "error", message: err.message });
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(flush, RETRY_DELAY);
      }
    });
    return chainRef.current;
  }, []);

  const openDrawing = useCallback(
    async (name) => {
      try {
        // Lưu bản đang mở và tải bản mới cùng lúc. Mở lại chính bản đang mở thì phải chờ lưu xong,
        // kẻo tải về nội dung cũ.
        let data;
        if (name === currentRef.current) {
          await flush();
          data = await api.loadDrawing(name);
        } else {
          [, data] = await Promise.all([flush(), api.loadDrawing(name)]);
        }
        // Lần flush thứ hai bắt các nét vẽ vào bản cũ trong lúc đang tải bản mới.
        await flush();
        if (pendingRef.current) {
          throw new Error("The current drawing could not be saved yet, so another one cannot be opened.");
        }
        currentRef.current = name;
        reveal(name);
        requestedFilesRef.current.clear();
        sigRef.current = signature(data.elements, data.appState);
        store.set(LAST_KEY, name);
        setCurrent(name);
        const sceneId = ++sceneIdRef.current;
        setScene({ id: sceneId, data });
        if (api.imagesApart()) {
          // Ảnh nằm riêng trên server: tải song song (trình duyệt giữ sẵn ảnh đã gặp), xong ảnh
          // nào thì thêm ảnh đó vào cảnh, nếu người dùng chưa chuyển sang bản vẽ khác.
          const ids = api.missingImages(data.elements, data.files);
          ids.forEach((id) => serverImagesRef.current.add(id));
          imagesRef.current = { scene: sceneId, files: [] };
          api.eachLimited(ids, 6, async (id) => {
            if (sceneIdRef.current !== sceneId) return;
            const file = await api.loadImage(id).catch(() => null);
            if (!file || sceneIdRef.current !== sceneId) return;
            imagesRef.current.files.push(file);
            addLoadedImages();
          });
        }
        setStatus({ kind: "saved", at: null });
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [flush, reveal, addLoadedImages],
  );

  // Đưa một hình vào giữa khung nhìn và chọn nó (chữ trong hình thì chọn hình chứa nó).
  const focusElement = useCallback((id) => {
    const all = liveAPI?.getSceneElements() || [];
    const el = all.find((e) => e.id === id);
    if (!el) return;
    const target = all.find((e) => e.id === el.containerId) || el;
    liveAPI.setActiveTool({ type: "selection" });
    liveAPI.updateScene({
      appState: { selectedElementIds: { [target.id]: true }, selectedGroupIds: {} },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    liveAPI.scrollToContent([target], { fitToContent: true, minZoom: 0.3, maxZoom: 1 });
  }, []);

  // Mở kết quả tìm. Bản vẽ khác thì chờ nó hiện xong (effect bên dưới) rồi mới nhảy tới hình.
  const openResult = useCallback(
    async (name, id) => {
      if (name === currentRef.current) {
        if (id) focusElement(id);
        return;
      }
      focusRef.current = id ? { name, id } : null;
      await openDrawing(name);
    },
    [openDrawing, focusElement],
  );

  useEffect(() => {
    const want = focusRef.current;
    if (!want || !excalidrawAPI || want.name !== current) return;
    // Excalidraw nạp bản vẽ sau khi gắn vào trang: thử lại vài nhịp cho tới khi thấy hình.
    let tries = 0;
    const timer = setInterval(() => {
      const ready = !excalidrawAPI.getAppState().isLoading && excalidrawAPI.getSceneElements().some((e) => e.id === want.id);
      if (!ready && ++tries < 40) return;
      clearInterval(timer);
      if (focusRef.current === want) focusRef.current = null;
      if (ready) focusElement(want.id);
    }, 100);
    return () => clearInterval(timer);
  }, [excalidrawAPI, scene, current, focusElement]);

  const createNew = useCallback(
    async (list, folder = "") => {
      try {
        const taken = new Set(list.map((d) => d.name.toLowerCase()));
        let n = list.filter((d) => parentOf(d.name) === folder).length + 1;
        while (taken.has(joinPath(folder, `Drawing ${n}`).toLowerCase())) n++;
        const name = joinPath(folder, `Drawing ${n}`);
        await api.createDrawing(name, emptyScene());
        await refresh();
        await openDrawing(name);
      } catch (err) {
        setError(err.message);
      }
    },
    [refresh, openDrawing],
  );

  // Bản vẽ đang mở bị server đổi đường dẫn (đổi tên, chuyển thư mục): lưu hết trước,
  // dừng ghi trong lúc server dời file, rồi ghi tiếp các thay đổi mới vào chỗ mới.
  const withSavesHeld = useCallback(
    async (touchesCurrent, move) => {
      if (!touchesCurrent) return move();
      await flush();
      if (pendingRef.current) throw new Error("The current drawing is not saved yet. Try again in a moment.");
      holdRef.current = true;
      try {
        return await move();
      } finally {
        holdRef.current = false;
        if (pendingRef.current) flush();
      }
    },
    [flush],
  );

  // Thay bản vẽ đang mở bằng một bản cũ. Server giữ bản hiện tại thành một phiên bản trước.
  const restoreVersion = useCallback(
    async (at) => {
      const name = currentRef.current;
      await withSavesHeld(true, () => api.restoreVersion(name, at));
      setHistoryOpen(false);
      await openDrawing(name);
      await refresh();
    },
    [withSavesHeld, openDrawing, refresh],
  );

  // Mục lục và bảng slide dùng chung chỗ ở mép phải: mở cái này thì đóng cái kia.
  const toggleContents = useCallback(() => {
    setContentsOpen((v) => !v);
    setSlidesOpen(false);
    liveAPI?.updateScene({ appState: { openSidebar: null }, captureUpdate: CaptureUpdateAction.NEVER });
  }, []);

  const toggleSlides = useCallback(() => {
    setSlidesOpen((v) => !v);
    setContentsOpen(false);
    // Bảng thư viện của Excalidraw cũng nằm mép phải.
    liveAPI?.updateScene({ appState: { openSidebar: null }, captureUpdate: CaptureUpdateAction.NEVER });
  }, []);

  const present = useCallback((start) => {
    const xapi = liveAPI;
    if (!xapi) return;
    const presented = { elements: xapi.getSceneElements(), appState: xapi.getAppState(), files: xapi.getFiles() };
    const slides = listSlides(presented.elements);
    if (slides.length) setShow({ slides, scene: presented, start, dark: themeRef.current === "dark" });
  }, []);

  // Bản vẽ đang mở giờ nằm ở đường dẫn mới.
  const retarget = useCallback((name) => {
    const view = loadViews()[currentRef.current];
    if (view) {
      saveView(currentRef.current, null);
      saveView(name, view);
    }
    if (pendingRef.current?.name === currentRef.current) pendingRef.current.name = name;
    currentRef.current = name;
    store.set(LAST_KEY, name);
    setCurrent(name);
  }, []);

  const moveDrawingTo = useCallback(
    async (from, to) => {
      setEditing(null);
      if (to === from) return;
      try {
        const isCurrent = from === currentRef.current;
        await withSavesHeld(isCurrent, async () => {
          const { name } = await api.renameDrawing(from, to);
          if (isCurrent) retarget(name);
          reveal(name);
        });
        await refresh();
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [withSavesHeld, retarget, reveal, refresh],
  );

  const renameDrawing = useCallback(
    (from, raw) => {
      try {
        const name = checkName(raw);
        if (!name) return setEditing(null);
        return moveDrawingTo(from, joinPath(parentOf(from), name));
      } catch (err) {
        setEditing(null);
        setError(err.message);
      }
    },
    [moveDrawingTo],
  );

  const moveDrawing = useCallback(
    (from, folder) => moveDrawingTo(from, joinPath(folder, baseOf(from))),
    [moveDrawingTo],
  );

  const moveFolderTo = useCallback(
    async (from, to) => {
      setEditing(null);
      if (to === from) return;
      if (isInside(to, from)) return setError("A folder cannot be moved into itself.");
      try {
        const cur = currentRef.current;
        const inside = !!cur && isInside(cur, from);
        await withSavesHeld(inside, async () => {
          const { path: moved } = await api.renameFolder(from, to);
          const remap = (p) => (p === from || isInside(p, from) ? moved + p.slice(from.length) : p);
          if (inside) retarget(remap(cur));
          setOpenFolders((set) => new Set([...set].map(remap)));
          reveal(moved);
        });
        await refresh();
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [withSavesHeld, retarget, reveal, refresh],
  );

  const renameFolder = useCallback(
    (from, raw) => {
      try {
        const name = checkName(raw);
        if (!name) return setEditing(null);
        return moveFolderTo(from, joinPath(parentOf(from), name));
      } catch (err) {
        setEditing(null);
        setError(err.message);
      }
    },
    [moveFolderTo],
  );

  const moveFolder = useCallback(
    (from, folder) => moveFolderTo(from, joinPath(folder, baseOf(from))),
    [moveFolderTo],
  );

  const addFolder = useCallback(
    async (parent) => {
      try {
        const taken = new Set(folders.map((f) => f.toLowerCase()));
        let n = 1;
        const nameOf = () => joinPath(parent, n === 1 ? "New folder" : `New folder ${n}`);
        while (taken.has(nameOf().toLowerCase())) n++;
        const { path } = await api.createFolder(nameOf());
        await refresh();
        reveal(joinPath(path, "x"));
        setEditing(`f:${path}`);
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [folders, refresh, reveal],
  );

  // Bỏ bản vẽ (hoặc thư mục) vào thùng rác. Nếu bản vẽ đang mở nằm trong đó thì ngừng
  // nhận thay đổi cho nó, kẻo autosave tạo lại file vừa dời đi, rồi mở bản vẽ khác.
  const trash = useCallback(
    async (contains, doTrash) => {
      const cur = currentRef.current;
      const isCurrent = !!cur && contains(cur);
      try {
        if (isCurrent) {
          await flush();
          currentRef.current = null;
          clearTimeout(timerRef.current);
          pendingRef.current = null;
        }
        await doTrash();
        const list = await refresh();
        setError("");
        if (!isCurrent) return;
        setCurrent(null);
        setScene(null);
        if (list.length) await openDrawing([...list].sort(byName)[0].name);
        else await createNew(list);
      } catch (err) {
        if (isCurrent) currentRef.current = cur;
        setError(err.message);
      }
    },
    [flush, refresh, openDrawing, createNew],
  );

  const removeDrawing = useCallback(
    async (name) => {
      const ok = await ask({
        title: `Move "${baseOf(name)}" to the trash?`,
        message: "The file goes to the drawings/.trash folder, so you can still get it back.",
        confirmLabel: "Move to trash",
      });
      if (ok) trash((cur) => cur === name, () => api.trashDrawing(name));
    },
    [ask, trash],
  );

  const removeFolder = useCallback(
    async (path) => {
      const count = drawings.filter((d) => isInside(d.name, path)).length;
      const inside = count === 1 ? "The drawing in it goes too. " : count ? `The ${count} drawings in it go too. ` : "";
      const ok = await ask({
        title: `Move the folder "${baseOf(path)}" to the trash?`,
        message: `${inside}It goes to the drawings/.trash folder, so you can still get it back.`,
        confirmLabel: "Move to trash",
      });
      if (ok) trash((cur) => isInside(cur, path), () => api.trashFolder(path));
    },
    [ask, drawings, trash],
  );

  useEffect(() => {
    (async () => {
      try {
        const [list, library, libFiles] = await Promise.all([
          refresh(),
          api.loadLibrary().catch(() => ({})),
          api.loadLibraryFiles().catch(() => ({})),
        ]);
        libraryRef.current = library.libraryItems || [];
        Object.assign(libraryFiles, libFiles);
        const last = store.get(LAST_KEY);
        // Server trả danh sách theo thứ tự sửa gần nhất, nên list[0] là bản mới nhất.
        const pick = list.find((d) => d.name === last) || list[0];
        if (pick) await openDrawing(pick.name);
        else await createNew(list);
      } catch (err) {
        setError(`${api.isGuest() ? "Cannot open the drawings saved in this browser" : "Cannot reach the server"}: ${err.message}`);
      }
    })();
    // Chỉ chạy một lần khi mở trang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const saveNow = () => {
      flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onBeforeUnload = (event) => {
      if (!pendingRef.current) return;
      flush();
      event.preventDefault();
    };
    // Ctrl+S = lưu ngay, thay cho hộp thoại "lưu ra file" mặc định của Excalidraw.
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        flush();
      }
    };
    window.addEventListener("pagehide", saveNow);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [flush]);

  const stopHighlight = useCallback((toSelection) => {
    const h = highlightRef.current;
    if (!h) return;
    highlightRef.current = null;
    setHighlightOn(false);
    if (!liveAPI) return;
    liveAPI.updateScene({ appState: h.saved, captureUpdate: CaptureUpdateAction.NEVER });
    if (toSelection) liveAPI.setActiveTool({ type: "selection" });
  }, []);

  const startHighlight = useCallback(() => {
    const xapi = liveAPI;
    if (!xapi) return;
    if (!highlightRef.current) {
      const s = xapi.getAppState();
      highlightRef.current = {
        saved: {
          currentItemStrokeColor: s.currentItemStrokeColor,
          currentItemOpacity: s.currentItemOpacity,
          currentItemStrokeWidth: s.currentItemStrokeWidth,
        },
        drawing: new Set(),
      };
    }
    const zoom = xapi.getAppState().zoom.value;
    highlightRef.current.zoom = zoom;
    setHighlightOn(true);
    // Chọn bút trước rồi mới đổi kiểu, để onChange không tưởng người dùng đã rời bút.
    xapi.setActiveTool({ type: "freedraw" });
    xapi.updateScene({
      appState: highlightPen(highlightPrefsRef.current, zoom),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  // Đổi màu, độ dày hoặc độ đậm trong bảng của nút highlight.
  const changeHighlight = useCallback((patch) => {
    const next = { ...highlightPrefsRef.current, ...patch };
    highlightPrefsRef.current = next;
    setHighlightPrefs(next);
    store.set(HIGHLIGHT_KEY, JSON.stringify(next));
    if (highlightRef.current && liveAPI) {
      liveAPI.updateScene({
        appState: highlightPen(next, liveAPI.getAppState().zoom.value),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }, []);

  // Vẽ bằng chuột, Excalidraw giả lập lực ấn theo tốc độ kéo: kéo nhanh nét mảnh đi, hai
  // đầu nhọn, trông như bút lông. Bút dạ quang phải đều nét, nên vẽ xong thì đặt lực ấn
  // cố định cho mọi điểm. NEVER: gộp vào bước vẽ, Ctrl+Z không phải bấm thêm một lần.
  const evenOutStrokes = useCallback((ids) => {
    const xapi = liveAPI;
    if (!xapi) return;
    xapi.updateScene({
      elements: xapi
        .getSceneElementsIncludingDeleted()
        .map((e) =>
          ids.has(e.id) && e.type === "freedraw" && !e.isDeleted
            ? newElementWith(e, { simulatePressure: false, pressures: e.points.map(() => 0.5) })
            : e,
        ),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const onChange = useCallback(
    (elements, appState, files) => {
      const h = highlightRef.current;
      if (h) {
        // Nhớ nét đang vẽ bằng bút highlight; khi đã nhả chuột thì làm đều nét đó.
        const live = appState.newElement;
        if (live?.type === "freedraw") h.drawing.add(live.id);
        const finished = [...h.drawing].filter((id) => id !== live?.id);
        if (finished.length) {
          finished.forEach((id) => h.drawing.delete(id));
          setTimeout(() => evenOutStrokes(new Set(finished)), 0);
        }
        // Zoom đổi thì tính lại độ dày, để nét vẫn đúng size đã chọn trên màn hình.
        const zoom = appState.zoom?.value;
        if (zoom && zoom !== h.zoom) {
          h.zoom = zoom;
          setTimeout(() => {
            if (highlightRef.current !== h || !liveAPI) return;
            liveAPI.updateScene({
              appState: { currentItemStrokeWidth: highlightPen(highlightPrefsRef.current, zoom).currentItemStrokeWidth },
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          }, 0);
        }
      }
      // Người dùng chọn công cụ khác (chuột, hình chữ nhật, phím tắt...) thì tắt highlight.
      // Kiểm tra lại sau một nhịp vì lúc bật, việc chọn bút và đổi kiểu có thể về tách rời.
      if (highlightRef.current && appState.activeTool?.type !== "freedraw") {
        setTimeout(() => {
          if (liveAPI?.getAppState().activeTool?.type !== "freedraw") stopHighlight(false);
        }, 0);
      }
      if (appState.theme !== themeRef.current) {
        themeRef.current = appState.theme;
        store.set(THEME_KEY, appState.theme);
        setTheme(appState.theme);
      }
      // Theo dõi ảnh đang được chọn để hiện nút "Xóa nền ảnh".
      const picked = elements
        .filter((e) => !e.isDeleted && e.type === "image" && e.fileId && appState.selectedElementIds[e.id])
        .map((e) => e.id);
      if (picked.join() !== selectedImagesRef.current.join()) {
        selectedImagesRef.current = picked;
        setSelectedImages(picked);
      }
      // Video nhúng đang được chọn (một mình) hoặc đang bấm vào để xem.
      const selectedIds = Object.keys(appState.selectedElementIds);
      const activeId = appState.activeEmbeddable?.state === "active" ? appState.activeEmbeddable.element.id : null;
      const videoId = activeId || (selectedIds.length === 1 ? selectedIds[0] : null);
      const video = videoId && elements.find((e) => e.id === videoId);
      const area = { left: appState.offsetLeft, top: appState.offsetTop, width: appState.width, height: appState.height };
      let spot = null;
      if (video && !video.isDeleted && (video.type === "embeddable" || video.type === "iframe")) {
        const z = appState.zoom.value;
        spot = {
          id: video.id,
          link: video.link || null,
          area,
          left: appState.offsetLeft + (video.x + appState.scrollX) * z,
          top: appState.offsetTop + (video.y + appState.scrollY) * z,
          width: video.width * z,
          height: video.height * z,
        };
      }
      const videoKey = spot
        ? [spot.id, spot.link, ...[spot.left, spot.top, spot.width, spot.height, ...Object.values(area)].map(Math.round)].join()
        : "";
      if (videoKey !== videoKeyRef.current) {
        videoKeyRef.current = videoKey;
        setVideoSpot(spot);
      }
      setStyleUseful(
        !spot &&
          (selectedIds.length > 0 ||
            !!appState.editingTextElement ||
            !["selection", "lasso", "hand", "eraser", "laser", "custom"].includes(appState.activeTool?.type)),
      );
      // Xoá video đang ghim khỏi bản vẽ thì khung ghim cũng đóng theo.
      const pinnedId = getPinned()?.id;
      if (pinnedId && elements.some((e) => e.id === pinnedId && e.isDeleted)) unpin(null);
      // Một dòng link video đang được chọn (một mình): hiện nút đổi lại thành video.
      const linkEl = !spot && selectedIds.length === 1 && elements.find((e) => e.id === selectedIds[0]);
      let lspot = null;
      if (linkEl && !linkEl.isDeleted && linkEl.type === "text" && (linkEl.customData?.video || isVideoLink(linkEl.link))) {
        const z = appState.zoom.value;
        lspot = {
          id: linkEl.id,
          video: isVideoLink(linkEl.link),
          left: appState.offsetLeft + (linkEl.x + appState.scrollX) * z,
          top: appState.offsetTop + (linkEl.y + linkEl.height + appState.scrollY) * z,
          width: linkEl.width * z,
          height: 0,
        };
        if (inArea(lspot, area)) lspot.areaLeft = area.left;
        else lspot = null;
      }
      const linkKey = lspot ? [lspot.id, lspot.areaLeft, Math.round(lspot.left), Math.round(lspot.top)].join() : "";
      if (linkKey !== linkKeyRef.current) {
        linkKeyRef.current = linkKey;
        setLinkSpot(lspot);
      }
      if (appState.openSidebar) {
        setSlidesOpen(false);
        setContentsOpen(false);
      }
      const crop = appState.croppingElementId || null;
      if (crop !== croppingRef.current) {
        croppingRef.current = crop;
        setCropping(crop);
      }
      // Ảnh vừa kéo từ thư viện ra chưa có dữ liệu trong bản vẽ: nạp từ kho ảnh của thư viện.
      const missing = [];
      for (const e of elements) {
        if (e.isDeleted || e.type !== "image" || !e.fileId || files[e.fileId]) continue;
        const f = libraryFiles[e.fileId];
        if (f && !requestedFilesRef.current.has(e.fileId)) {
          requestedFilesRef.current.add(e.fileId);
          missing.push(f);
        }
      }
      if (missing.length) setTimeout(() => liveAPI?.addFiles(missing), 0);
      if (appState.isLoading || !currentRef.current) return;
      // Nhớ chỗ đang xem, gom lại ghi một lần khi người dùng dừng cuộn/zoom.
      const view = { x: appState.scrollX, y: appState.scrollY, zoom: appState.zoom.value };
      const viewName = currentRef.current;
      const last = viewRef.current;
      if (!last || last.x !== view.x || last.y !== view.y || last.zoom !== view.zoom) {
        viewRef.current = view;
        clearTimeout(viewTimerRef.current);
        viewTimerRef.current = setTimeout(() => saveView(viewName, view), 400);
      }
      const sig = signature(elements, appState, files);
      if (sig === sigRef.current) return;
      sigRef.current = sig;
      pendingRef.current = { name: currentRef.current, elements, appState, files };
      setStatus((s) => (s.kind === "dirty" ? s : { kind: "dirty" }));
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, SAVE_DELAY);
    },
    [flush, stopHighlight, evenOutStrokes],
  );

  const onLibraryChange = useCallback((items) => {
    libraryRef.current = items;
    // Item có ảnh: chép dữ liệu ảnh từ bản vẽ sang kho ảnh của thư viện (lưu 1 lần mỗi ảnh).
    for (const item of items) {
      for (const e of item.elements || []) {
        if (e.type !== "image" || !e.fileId || libraryFiles[e.fileId]) continue;
        const f = liveAPI?.getFiles()[e.fileId];
        if (!f) continue;
        const file = { id: f.id, mimeType: f.mimeType, dataURL: f.dataURL, created: f.created || Date.now() };
        libraryFiles[file.id] = file;
        api.saveLibraryFile(file).catch((err) => {
          delete libraryFiles[file.id];
          setError(`Could not save the image to the library: ${err.message}`);
        });
      }
    }
    clearTimeout(libraryTimerRef.current);
    libraryTimerRef.current = setTimeout(async () => {
      const body = serializeLibraryAsJSON(items);
      // Lần gọi đầu tiên chỉ là Excalidraw báo lại thư viện vừa nạp, không cần ghi.
      if (librarySavedRef.current === null && items.length === 0) return;
      if (body === librarySavedRef.current) return;
      try {
        await api.saveLibrary(body);
        librarySavedRef.current = body;
      } catch (err) {
        setError(`Could not save the shape library: ${err.message}`);
      }
    }, SAVE_DELAY);
  }, []);

  // Xóa nền các ảnh đang chọn: tạo file ảnh PNG mới (nền trong suốt) rồi trỏ phần tử ảnh
  // sang file đó. Làm thành 1 bước trong lịch sử nên Ctrl+Z là lấy lại ảnh gốc.
  const removeBackground = useCallback(async () => {
    const xapi = excalidrawAPI;
    const ids = selectedImagesRef.current;
    if (!xapi || !ids.length || bgBusyRef.current) return;
    const drawing = currentRef.current;
    bgBusyRef.current = true;
    setBgTask({ label: "Preparing…" });
    try {
      for (const id of ids) {
        const el = xapi.getSceneElements().find((e) => e.id === id);
        const file = el && xapi.getFiles()[el.fileId];
        if (!file) continue;
        const dataURL = await removeImageBackground(file.dataURL, (key, current, total) => {
          const pct = total ? Math.round((current / total) * 100) : 0;
          setBgTask({ label: key.startsWith("fetch:") ? `Downloading model (first run)… ${pct}%` : "Removing background…" });
        });
        // Người dùng đã chuyển sang bản vẽ khác hoặc xóa ảnh trong lúc chờ thì bỏ qua.
        if (currentRef.current !== drawing) return;
        if (!xapi.getSceneElements().some((e) => e.id === id)) continue;
        const fileId = `${el.fileId.slice(0, 24)}-nobg-${Date.now().toString(36)}`;
        xapi.addFiles([{ id: fileId, dataURL, mimeType: "image/png", created: Date.now() }]);
        xapi.updateScene({
          elements: xapi.getSceneElementsIncludingDeleted().map((e) => (e.id === id ? newElementWith(e, { fileId }) : e)),
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }
    } catch (err) {
      setError(`Could not remove the background: ${err.message}`);
    } finally {
      bgBusyRef.current = false;
      setBgTask(null);
    }
  }, [excalidrawAPI]);

  // Bật/tắt công cụ cắt ảnh có sẵn của Excalidraw (giống bấm đúp vào ảnh). Kéo các góc để
  // cắt; ảnh gốc vẫn giữ nguyên nên cắt lại hay Ctrl+Z đều được.
  const toggleCrop = useCallback(() => {
    const xapi = liveAPI;
    if (!xapi) return;
    const id = croppingRef.current ? null : selectedImagesRef.current[0];
    if (!croppingRef.current && !id) return;
    xapi.updateScene({
      appState: { croppingElementId: id, isCropping: false },
      captureUpdate: id ? CaptureUpdateAction.NEVER : CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  const togglePropsPanel = useCallback(() => {
    setPropsOpen((v) => {
      store.set(PROPS_KEY, v ? "hidden" : "shown");
      return !v;
    });
  }, []);

  // Ẩn/hiện thanh công cụ vẽ ở giữa phía trên. Phím tắt (R, E, P…) vẫn chọn công cụ được khi ẩn.
  const toggleToolbar = useCallback(() => {
    setToolbarOpen((v) => {
      store.set(TOOLBAR_KEY, v ? "hidden" : "shown");
      return !v;
    });
  }, []);

  const startCapture = useCallback(async () => {
    try {
      setShot(await grabScreen());
    } catch (err) {
      // Người dùng bấm Cancel trong hộp chọn màn hình thì thôi, không báo lỗi.
      if (err.name !== "NotAllowedError" && err.name !== "AbortError") {
        setError(`Could not capture the screen: ${err.message}`);
      }
    }
  }, []);

  // Chèn vùng đã chụp vào giữa khung nhìn, hiện đúng cỡ như lúc thấy trên màn hình (nhưng
  // không to quá 80% khung nhìn), rồi chọn sẵn nó.
  const insertCapture = useCallback(
    (rect) => {
      const source = shot;
      setShot(null);
      const xapi = liveAPI;
      if (!xapi || !source) return;
      const dataURL = cropToDataURL(source, rect);
      const fileId = `capture-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      xapi.addFiles([{ id: fileId, dataURL, mimeType: dataURL.slice(5, dataURL.indexOf(";")), created: Date.now() }]);
      const s = xapi.getAppState();
      const zoom = s.zoom.value;
      const dpr = window.devicePixelRatio || 1;
      const fit = Math.min(1, (s.width * 0.8 * dpr) / rect.width, (s.height * 0.8 * dpr) / rect.height);
      const width = (rect.width * fit) / dpr / zoom;
      const height = (rect.height * fit) / dpr / zoom;
      const x = s.width / 2 / zoom - s.scrollX - width / 2;
      const y = s.height / 2 / zoom - s.scrollY - height / 2;
      const [image] = convertToExcalidrawElements([{ type: "image", fileId, x, y, width, height }]);
      xapi.setActiveTool({ type: "selection" });
      xapi.updateScene({
        elements: [...xapi.getSceneElementsIncludingDeleted(), image],
        appState: { selectedElementIds: { [image.id]: true } },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [shot],
  );

  // Chụp khung hình đang hiện của video nhúng, đặt ảnh ngay bên phải video, cùng chiều rộng.
  const snapVideo = useCallback(async (id) => {
    const xapi = liveAPI;
    if (!xapi) return;
    // Đang ghim thì chụp khung ghim: video gốc đang dừng.
    const frame = pinnedFrame(id) || iframeOf(id);
    if (!frame) {
      setError("Scroll the video into view first.");
      return;
    }
    setSnapping(true);
    let canvas;
    try {
      canvas = await grabElement(frame);
    } catch (err) {
      if (err.name !== "NotAllowedError" && err.name !== "AbortError") {
        setError(`Could not capture the video: ${err.message}`);
      }
      return;
    } finally {
      setSnapping(false);
    }
    const dataURL = cropToDataURL(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height });
    const fileId = `snap-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    xapi.addFiles([{ id: fileId, dataURL, mimeType: dataURL.slice(5, dataURL.indexOf(";")), created: Date.now() }]);
    // Khung ghim mà đang mở bản vẽ khác (không có video đó) thì đặt ảnh giữa khung nhìn.
    const el = xapi.getSceneElements().find((e) => e.id === id);
    const s = xapi.getAppState();
    const width = el ? el.width : Math.min(480, s.width * 0.6) / s.zoom.value;
    const height = (canvas.height / canvas.width) * width;
    // Chụp nhiều lần thì ảnh sau xếp xuống dưới ảnh trước, không đè lên nhau.
    const x = el ? el.x + el.width + 40 : s.width / 2 / s.zoom.value - s.scrollX - width / 2;
    let y = el ? el.y : s.height / 2 / s.zoom.value - s.scrollY - height / 2;
    const others = xapi.getSceneElements().filter((e) => e.x < x + width && e.x + e.width > x);
    for (let moved = true; moved; ) {
      moved = false;
      for (const e of others) {
        if (e.y < y + height && e.y + e.height > y) {
          y = e.y + e.height + 20;
          moved = true;
        }
      }
    }
    const [image] = convertToExcalidrawElements([{ type: "image", fileId, x, y, width, height }]);
    // Giữ nguyên video đang chọn và công cụ đang cầm, để chụp tiếp hay vẽ tiếp được ngay.
    xapi.updateScene({
      elements: [...xapi.getSceneElementsIncludingDeleted(), image],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  // Thu video thành một dòng link (bấm vào để mở), giữ cỡ cũ để đổi lại sau. Đổi qua lại không
  // làm mất gì: dòng link nằm đúng chỗ góc trên trái của video.
  const videoToLink = useCallback(async (id) => {
    const xapi = liveAPI;
    const el = xapi?.getSceneElements().find((e) => e.id === id);
    if (!el?.link) return;
    if (getPinned()?.id === id) unpin(iframeOf(id));
    const label = `▶ ${el.link}`;
    // Font chữ tay chưa tải thì bề rộng đo ra thiếu và dòng link bị cắt đuôi.
    await document.fonts.load("20px Excalifont", label).catch(() => {});
    const fontSize = Math.round(Math.min(Math.max(el.width / 28, 20), 72));
    const [text] = convertToExcalidrawElements([
      {
        type: "text",
        x: el.x,
        y: el.y,
        text: label,
        fontSize,
        link: el.link,
        strokeColor: el.strokeColor === "transparent" ? "#1e1e1e" : el.strokeColor,
        groupIds: el.groupIds,
        frameId: el.frameId,
        customData: { video: { width: el.width, height: el.height } },
      },
    ]);
    xapi.updateScene({
      elements: xapi.getSceneElementsIncludingDeleted().flatMap((e) =>
        e.id === id ? [newElementWith(e, { isDeleted: true }), text] : [e],
      ),
      appState: { selectedElementIds: { [text.id]: true }, activeEmbeddable: null },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  const linkToVideo = useCallback((id) => {
    const xapi = liveAPI;
    const el = xapi?.getSceneElements().find((e) => e.id === id);
    if (!el?.link) return;
    const size = el.customData?.video;
    const width = size?.width > 0 ? size.width : 560;
    const height = size?.height > 0 ? size.height : 315;
    const [video] = restoreElements(
      [{ type: "embeddable", x: el.x, y: el.y, width, height, link: el.link, groupIds: el.groupIds, frameId: el.frameId }],
      null,
    );
    xapi.updateScene({
      elements: xapi.getSceneElementsIncludingDeleted().flatMap((e) =>
        e.id === id ? [newElementWith(e, { isDeleted: true }), video] : [e],
      ),
      appState: { selectedElementIds: { [video.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  const toggleSidebar = () => {
    store.set(SIDEBAR_KEY, open ? "closed" : "open");
    setOpen(!open);
  };

  // Chỉ dựng lại khi mở bản vẽ khác, để Excalidraw không nhận initialData mới mỗi lần render.
  const initialData = useMemo(
    () => {
      if (!scene) return null;
      viewRef.current = null;
      const view = loadViews()[currentRef.current];
      const ok = view && [view.x, view.y, view.zoom].every(Number.isFinite) && view.zoom > 0;
      return {
        elements: scene.data.elements,
        appState: {
          ...scene.data.appState,
          theme: themeRef.current,
          ...(ok && { scrollX: view.x, scrollY: view.y, zoom: { value: view.zoom } }),
        },
        files: scene.data.files,
        libraryItems: libraryRef.current,
        // Chưa có chỗ xem cũ (lần đầu mở) thì đưa nội dung vào giữa như trước.
        scrollToContent: !ok,
      };
    },
    [scene],
  );

  const renderStatus = useCallback(() => {
    const label =
      status.kind === "saving"
        ? "Saving…"
        : status.kind === "dirty"
          ? "Unsaved changes…"
          : status.kind === "error"
            ? "Save failed, retrying"
            : status.at
              ? `Saved ${new Date(status.at).toLocaleTimeString("en-GB")}`
              : "Saved";
    const count = selectedImages.length;
    const hp = highlightPrefs;
    return (
      <div className="top-right">
        <button
          className={`save-status ${status.kind}`}
          onClick={() => setHistoryOpen(true)}
          aria-label={`${label}. Open version history`}
          title={status.message || "Autosaves to this computer. Click to see older versions."}
        >
          <span className="dot" />
          <span className="label">{label}</span>
        </button>
        {/* Các nút thêm của app gom vào một cụm, cùng kiểu với nút Library/undo của Excalidraw. */}
        <div className="tool-group">
        <div className={`highlighter ${highlightOn ? "active" : ""}`}>
          <button
            className="highlight-toggle"
            aria-pressed={highlightOn}
            onClick={() => (highlightOn ? stopHighlight(true) : startHighlight())}
            title={highlightOn ? "Turn off highlighter" : "Highlighter"}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M3 21h7" stroke={hp.color} strokeWidth="4" strokeLinecap="round" />
              <path
                d="m9 15 7.5-7.5a2.1 2.1 0 0 1 3 3L12 18l-4 1 1-4Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {/* Bảng chỉnh thả xuống dưới nút, không làm hàng trên cùng rộng thêm. */}
          {highlightOn && (
            <div className="highlight-panel">
              <div className="hl-row">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.color}
                    className={`swatch ${c.color === hp.color ? "on" : ""}`}
                    style={{ "--swatch": c.color }}
                    onClick={() => changeHighlight({ color: c.color })}
                    title={c.name}
                    aria-label={`${c.name} highlighter`}
                  />
                ))}
              </div>
              <div className="hl-row">
                {HIGHLIGHT_SIZES.map((s) => (
                  <button
                    key={s.size}
                    className={`hl-size ${s.size === hp.size ? "on" : ""}`}
                    onClick={() => changeHighlight({ size: s.size })}
                    title={`${s.name} (${s.size}px)`}
                    aria-label={`${s.name} stroke, ${s.size}px`}
                  >
                    <span style={{ height: s.size * 0.4, background: hp.color, opacity: hp.opacity / 100 }} />
                  </button>
                ))}
              </div>
              <label className="hl-slider" title="Stroke size on screen at the current zoom">
                <span>Size</span>
                <input
                  type="range"
                  min={HIGHLIGHT_SIZE_MIN}
                  max={HIGHLIGHT_SIZE_MAX}
                  step="1"
                  value={hp.size}
                  onChange={(e) => changeHighlight({ size: Number(e.target.value) })}
                />
                <output>{hp.size}px</output>
              </label>
              <label className="hl-slider">
                <span>Opacity</span>
                <input
                  type="range"
                  min="10"
                  max="90"
                  step="5"
                  value={hp.opacity}
                  onChange={(e) => changeHighlight({ opacity: Number(e.target.value) })}
                />
                <output>{hp.opacity}%</output>
              </label>
            </div>
          )}
        </div>
        {canCaptureScreen() && (
        <button className="tool-btn" onClick={startCapture} title="Capture part of your screen, a window or a tab">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M4 8V6a2 2 0 0 1 2-2h2m8 0h2a2 2 0 0 1 2 2v2m0 8v2a2 2 0 0 1-2 2h-2m-8 0H6a2 2 0 0 1-2-2v-2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        </button>
        )}
        <button
          className={`tool-btn ${contentsOpen ? "active" : ""}`}
          aria-pressed={contentsOpen}
          onClick={toggleContents}
          title="Contents: sections of this drawing, click one to go there"
          aria-label="Contents"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M4 6h.01M8 6h12M7 12h.01M11 12h9M7 18h.01M11 18h9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <button
          className={`tool-btn ${slidesOpen ? "active" : ""}`}
          aria-pressed={slidesOpen}
          onClick={toggleSlides}
          title="Slides: present or export to PDF and PowerPoint"
          aria-label="Slides"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M3 4h18M5 4v11h14V4M12 15v3m-4 3 4-3 4 3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {(cropping || count === 1) && (
          <button
            className={`tool-btn ${cropping ? "active" : ""}`}
            onClick={toggleCrop}
            title={cropping ? "Finish cropping (Enter)" : "Crop the image: drag its corners (or double-click the image)"}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
        {(count > 0 || bgTask) && (
          <button
            className={`tool-btn ${bgTask ? "busy" : ""}`}
            onClick={removeBackground}
            disabled={!!bgTask}
            title={`Remove background${count > 1 ? ` from ${count} images` : ""}. Runs on your machine; images are not sent anywhere. Ctrl+Z restores the original.`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="m4 20 9-9m2-2 1.5-1.5M15 4v2m0 6v2m-6-8h2m6 6h2M17.5 6.5 19 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            {bgTask && <span>{bgTask.label}</span>}
          </button>
        )}
        </div>
      </div>
    );
  }, [
    status,
    selectedImages,
    bgTask,
    removeBackground,
    cropping,
    toggleCrop,
    startCapture,
    slidesOpen,
    toggleSlides,
    contentsOpen,
    toggleContents,
    highlightOn,
    highlightPrefs,
    startHighlight,
    stopHighlight,
    changeHighlight,
  ]);

  const sidebarActions = useMemo(
    () => ({
      openDrawing,
      addDrawing: (folder) => createNew(drawings, folder),
      renameDrawing,
      moveDrawing,
      removeDrawing,
      addFolder,
      renameFolder,
      moveFolder,
      removeFolder,
    }),
    [
      openDrawing,
      createNew,
      drawings,
      renameDrawing,
      moveDrawing,
      removeDrawing,
      addFolder,
      renameFolder,
      moveFolder,
      removeFolder,
    ],
  );

  const togglePin = (id) => {
    if (getPinned()?.id === id) return unpin(iframeOf(id));
    const frame = iframeOf(id);
    try {
      if (frame && getPinned()) unpin(iframeOf(getPinned().id));
      pin(id, frame);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className={`app ${theme} ${highlightOn ? "highlighting" : ""} ${propsOpen && !videoSpot ? "" : "props-hidden"} ${toolbarOpen ? "" : "toolbar-hidden"}`}>
      {/* Chọn hay kéo video nhúng thì không bật bảng thuộc tính: video gần như không cần đổi màu, nét. */}
      <Sidebar
        open={open}
        onToggle={toggleSidebar}
        drawings={drawings}
        folders={folders}
        current={current}
        dir={dir}
        openFolders={openFolders}
        onToggleFolder={toggleFolder}
        editing={editing}
        setEditing={setEditing}
        actions={sidebarActions}
        beforeSearch={flush}
        onOpenResult={openResult}
        user={user}
        // Ghi nốt thay đổi đang chờ rồi mới đăng xuất.
        onSignOut={onSignOut && (() => flush().then(onSignOut))}
      />

      <main className="canvas">
        {scene && (
          <Excalidraw
            key={scene.id}
            excalidrawAPI={onExcalidrawAPI}
            langCode="en"
            name={current ? baseOf(current) : ""}
            initialData={initialData}
            onChange={onChange}
            onLibraryChange={onLibraryChange}
            renderTopRightUI={renderStatus}
          >
            <Footer>
              <div className="footer-toggles">
              <button
                className="props-toggle"
                onClick={toggleToolbar}
                aria-pressed={toolbarOpen}
                title={toolbarOpen ? "Hide the drawing toolbar (shortcuts still work)" : "Show the drawing toolbar"}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M3 9h18" stroke="currentColor" strokeWidth="1.8" />
                  {toolbarOpen && <path d="m10 15 2-2 2 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
                  {!toolbarOpen && <path d="m10 13 2 2 2-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
                </svg>
              </button>
              </div>
            </Footer>
            {styleUseful && !highlightOn && !videoSpot && (
              // Nút ẩn/hiện bảng chỉnh sửa nằm ngay cạnh nút menu, phía trên bảng đó: bật tắt ở đâu
              // thì thấy kết quả ở đó, không phải tìm xuống thanh dưới cùng.
              <button
                className={`props-toggle props-toggle-top ${propsOpen ? "on" : ""}`}
                onClick={togglePropsPanel}
                aria-pressed={propsOpen}
                aria-label={propsOpen ? "Hide the style panel" : "Show the style panel"}
                title={propsOpen ? "Hide the style panel (colors, stroke, opacity…)" : "Show the style panel (colors, stroke, opacity…)"}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M9 4v16" stroke="currentColor" strokeWidth="1.8" />
                  {!propsOpen && <path d="m13 10 2 2-2 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
                  {propsOpen && <path d="m16 10-2 2 2 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
                </svg>
              </button>
            )}
          </Excalidraw>
        )}
        {videoSpot && !snapping && inArea(videoSpot, videoSpot.area) && (videoSpot.link || iframeOf(videoSpot.id)) && (
          <VideoBar
            key={videoSpot.id}
            spot={videoSpot}
            pinned={pinned?.id === videoSpot.id}
            canPin={isVideoLink(videoSpot.link)}
            canLink={!!videoSpot.link}
            getFrame={() => iframeOf(videoSpot.id)}
            onSnap={canCaptureScreen() ? () => snapVideo(videoSpot.id) : undefined}
            onPin={() => togglePin(videoSpot.id)}
            onLink={() => videoToLink(videoSpot.id)}
          />
        )}
        {linkSpot && (
          <div
            className="video-tools"
            style={{
              // Bảng style đang mở ở mép trái (rộng khoảng 230px) thì đứng sang phải nó.
              left: Math.max(linkSpot.areaLeft + (propsOpen ? 245 : 8), linkSpot.left),
              top: Math.min(linkSpot.top + 12, window.innerHeight - 112),
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <IconButton
              className="with-label"
              label={linkSpot.video ? "Show as video" : "Show embed"}
              title="Show this link as a playable frame in the drawing"
              onPress={() => linkToVideo(linkSpot.id)}
            >
              <VideoIcon />
              {linkSpot.video ? "Show as video" : "Show embed"}
            </IconButton>
          </div>
        )}
        {pinned && (
          // key theo link: đổi vị trí hay cỡ không làm tải lại video.
          <PinnedVideo
            key={pinned.src}
            pin={pinned}
            snapping={snapping}
            onSnap={canCaptureScreen() ? () => snapVideo(pinned.id) : undefined}
            onClose={() => unpin(iframeOf(pinned.id))}
          />
        )}
        {contentsOpen && excalidrawAPI && scene && (
          <ContentsPanel
            key={`contents-${scene.id}`}
            xapi={excalidrawAPI}
            onError={setError}
            onClose={() => setContentsOpen(false)}
          />
        )}
        {slidesOpen && excalidrawAPI && scene && (
          <SlidesPanel
            // Khác key của <Excalidraw> ở trên: hai phần tử cạnh nhau trùng key thì khung vẽ cũ không được gỡ.
            key={`slides-${scene.id}`}
            xapi={excalidrawAPI}
            name={current ? baseOf(current) : "slides"}
            onPresent={present}
            onError={setError}
            onClose={() => setSlidesOpen(false)}
          />
        )}
      </main>

      {show && <Presenter {...show} onClose={() => setShow(null)} />}

      {historyOpen && current && (
        <HistoryPanel
          key={current}
          name={current}
          title={baseOf(current)}
          onRestore={restoreVersion}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {shot && <CaptureOverlay shot={shot} onPick={insertCapture} onCancel={() => setShot(null)} />}

      {dialog && (
        <div
          className="dialog-backdrop"
          onPointerDown={(e) => e.target === e.currentTarget && answer(false)}
          // Không để phím bấm lọt xuống Excalidraw (Delete sẽ xóa hình đang chọn).
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") answer(false);
          }}
        >
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
            <h2 id="dialog-title">{dialog.title}</h2>
            <p>{dialog.message}</p>
            <div className="dialog-actions">
              <button className="secondary" onClick={() => answer(false)}>
                Cancel
              </button>
              <button className="danger" autoFocus onClick={() => answer(true)}>
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button className="icon" onClick={() => setError("")} title="Close">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
