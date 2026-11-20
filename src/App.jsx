import {
  CaptureUpdateAction,
  Excalidraw,
  getSceneVersion,
  newElementWith,
  serializeAsJSON,
  serializeLibraryAsJSON,
  useHandleLibrary,
} from "@excalidraw/excalidraw";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api.js";
import { removeImageBackground } from "./removeBg.js";
import Sidebar, { ancestorsOf, baseOf, isInside, joinPath, parentOf } from "./Sidebar.jsx";

const SAVE_DELAY = 1000;
const RETRY_DELAY = 5000;
const LAST_KEY = "excalidraw-host:last";
const THEME_KEY = "excalidraw-host:theme";
const SIDEBAR_KEY = "excalidraw-host:sidebar";
const HIGHLIGHT_KEY = "excalidraw-host:highlight";
const OPEN_FOLDERS_KEY = "excalidraw-host:open-folders";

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
const signature = (elements, appState, files) =>
  [
    getSceneVersion(elements || []),
    Object.keys(files || {}).length,
    appState?.viewBackgroundColor ?? "",
  ].join(":");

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
// Ô xem trước trong thư viện đọc ảnh từ biến này (xem scripts/patch-excalidraw.mjs).
// Ảnh vừa thêm từ bản vẽ có thể chưa kịp vào libraryFiles nên tra thêm file của bản vẽ.
window.__EXCALIDRAW_LIBRARY_FILES__ = new Proxy(libraryFiles, {
  get: (target, id) => (typeof id === "string" ? target[id] || liveAPI?.getFiles()[id] : undefined),
  has: (target, id) => id in target || !!liveAPI?.getFiles()[id],
});

export default function App() {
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
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  liveAPI = excalidrawAPI;
  const requestedFilesRef = useRef(new Set());
  const [selectedImages, setSelectedImages] = useState([]);
  const [bgTask, setBgTask] = useState(null);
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
        const files = Object.fromEntries(Object.entries(job.files || {}).filter(([id]) => used.has(id)));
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
        await flush();
        const data = await api.loadDrawing(name);
        // Lần flush thứ hai bắt các nét vẽ vào bản cũ trong lúc đang tải bản mới.
        await flush();
        if (pendingRef.current) {
          throw new Error("The current drawing could not be saved yet, so another one cannot be opened.");
        }
        currentRef.current = name;
        reveal(name);
        requestedFilesRef.current.clear();
        sigRef.current = signature(data.elements, data.appState, data.files);
        store.set(LAST_KEY, name);
        setCurrent(name);
        setScene({ id: ++sceneIdRef.current, data });
        setStatus({ kind: "saved", at: null });
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [flush, reveal],
  );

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

  // Bản vẽ đang mở giờ nằm ở đường dẫn mới.
  const retarget = useCallback((name) => {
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
        setError(`Cannot reach the server: ${err.message}`);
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

  const toggleSidebar = () => {
    store.set(SIDEBAR_KEY, open ? "closed" : "open");
    setOpen(!open);
  };

  // Chỉ dựng lại khi mở bản vẽ khác, để Excalidraw không nhận initialData mới mỗi lần render.
  const initialData = useMemo(
    () =>
      scene && {
        elements: scene.data.elements,
        appState: { ...scene.data.appState, theme: themeRef.current },
        files: scene.data.files,
        libraryItems: libraryRef.current,
        scrollToContent: true,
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
            <span className="label">Highlight</span>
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
        {(count > 0 || bgTask) && (
          <button
            className="remove-bg"
            onClick={removeBackground}
            disabled={!!bgTask}
            title="Runs on your machine; images are not sent anywhere. Ctrl+Z restores the original."
          >
            {bgTask ? bgTask.label : count > 1 ? `Remove background (${count})` : "Remove background"}
          </button>
        )}
        <div className={`save-status ${status.kind}`} title={status.message || "Autosaves to this computer"}>
          <span className="dot" />
          <span className="label">{label}</span>
        </div>
      </div>
    );
  }, [
    status,
    selectedImages,
    bgTask,
    removeBackground,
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

  return (
    <div className={`app ${theme} ${highlightOn ? "highlighting" : ""}`}>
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
      />

      <main className="canvas">
        {scene && (
          <Excalidraw
            key={scene.id}
            excalidrawAPI={setExcalidrawAPI}
            langCode="en"
            name={current ? baseOf(current) : ""}
            initialData={initialData}
            onChange={onChange}
            onLibraryChange={onLibraryChange}
            renderTopRightUI={renderStatus}
          />
        )}
      </main>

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
