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

const SAVE_DELAY = 1000;
const RETRY_DELAY = 5000;
const LAST_KEY = "excalidraw-host:last";
const THEME_KEY = "excalidraw-host:theme";
const SIDEBAR_KEY = "excalidraw-host:sidebar";
const HIGHLIGHT_KEY = "excalidraw-host:highlight";

// Bút highlight = bút vẽ tự do của Excalidraw với màu dạ quang, trong suốt và nét dày.
// Excalidraw vẽ nét bút dày tối đa strokeWidth × 4.25 px và mỏng đi khi kéo nhanh;
// 8 cho nét vừa phủ một dòng chữ cỡ thường.
const HIGHLIGHT_COLORS = [
  { color: "#ffd43b", name: "Vàng" },
  { color: "#8ce99a", name: "Xanh lá" },
  { color: "#faa2c1", name: "Hồng" },
  { color: "#74c0fc", name: "Xanh dương" },
];
const HIGHLIGHT_OPACITY = 40;
const HIGHLIGHT_WIDTH = 8;

const lastHighlightColor = () => {
  const saved = store.get(HIGHLIGHT_KEY);
  return HIGHLIGHT_COLORS.some((c) => c.color === saved) ? saved : HIGHLIGHT_COLORS[0].color;
};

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

const pad = (n) => String(n).padStart(2, "0");

const formatTime = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  liveAPI = excalidrawAPI;
  const requestedFilesRef = useRef(new Set());
  const [selectedImages, setSelectedImages] = useState([]);
  const [bgTask, setBgTask] = useState(null);
  const selectedImagesRef = useRef([]);
  const bgBusyRef = useRef(false);
  // Màu bút highlight đang bật (null = tắt). highlightRef giữ thêm kiểu bút trước khi bật
  // để trả lại khi tắt, kẻo bút thường cũng thành vàng nhạt.
  const [highlight, setHighlight] = useState(null);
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

  const refresh = useCallback(async () => {
    const data = await api.listDrawings();
    setDrawings(data.drawings);
    setDir(data.dir);
    return data.drawings;
  }, []);

  // Ghi thay đổi đang chờ xuống đĩa ngay. Các lần ghi được xếp hàng nối tiếp để
  // bản cũ không bao giờ đè lên bản mới hơn.
  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    const job = pendingRef.current;
    if (!job) return chainRef.current;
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
          throw new Error("Chưa lưu được bản vẽ hiện tại nên chưa thể chuyển sang bản vẽ khác.");
        }
        currentRef.current = name;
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
    [flush],
  );

  const createNew = useCallback(
    async (list) => {
      try {
        const taken = new Set(list.map((d) => d.name.toLowerCase()));
        let n = list.length + 1;
        while (taken.has(`bản vẽ ${n}`)) n++;
        const name = `Bản vẽ ${n}`;
        await api.createDrawing(name, emptyScene());
        await refresh();
        await openDrawing(name);
      } catch (err) {
        setError(err.message);
      }
    },
    [refresh, openDrawing],
  );

  const rename = useCallback(
    async (from, rawTo) => {
      setEditing(null);
      const to = rawTo.trim();
      if (!to || to === from) return;
      try {
        const isCurrent = from === currentRef.current;
        if (isCurrent) {
          await flush();
          if (pendingRef.current) throw new Error("Chưa lưu được bản vẽ nên chưa thể đổi tên.");
        }
        const { name } = await api.renameDrawing(from, to);
        if (isCurrent) {
          currentRef.current = name;
          // Thay đổi phát sinh trong lúc đổi tên phải ghi vào tên mới.
          if (pendingRef.current?.name === from) pendingRef.current.name = name;
          store.set(LAST_KEY, name);
          setCurrent(name);
        }
        await refresh();
        setError("");
      } catch (err) {
        setError(err.message);
      }
    },
    [flush, refresh],
  );

  const remove = useCallback(
    async (name) => {
      const ok = window.confirm(
        `Chuyển "${name}" vào thùng rác?\n\nFile sẽ được dời vào thư mục drawings\\.trash, bạn vẫn lấy lại được.`,
      );
      if (!ok) return;
      const isCurrent = name === currentRef.current;
      try {
        if (isCurrent) {
          await flush();
          // Ngừng nhận thay đổi cho bản này, kẻo autosave tạo lại file vừa dời đi.
          currentRef.current = null;
          clearTimeout(timerRef.current);
          pendingRef.current = null;
        }
        await api.trashDrawing(name);
        const list = await refresh();
        if (!isCurrent) return;
        setCurrent(null);
        setScene(null);
        if (list.length) await openDrawing([...list].sort(byName)[0].name);
        else await createNew(list);
      } catch (err) {
        if (isCurrent) currentRef.current = name;
        setError(err.message);
      }
    },
    [flush, refresh, openDrawing, createNew],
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
        setError(`Không kết nối được server: ${err.message}`);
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
    setHighlight(null);
    if (!liveAPI) return;
    liveAPI.updateScene({ appState: h.saved, captureUpdate: CaptureUpdateAction.NEVER });
    if (toSelection) liveAPI.setActiveTool({ type: "selection" });
  }, []);

  const startHighlight = useCallback((color) => {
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
      };
    }
    store.set(HIGHLIGHT_KEY, color);
    setHighlight(color);
    // Chọn bút trước rồi mới đổi kiểu, để onChange không tưởng người dùng đã rời bút.
    xapi.setActiveTool({ type: "freedraw" });
    xapi.updateScene({
      appState: {
        currentItemStrokeColor: color,
        currentItemOpacity: HIGHLIGHT_OPACITY,
        currentItemStrokeWidth: HIGHLIGHT_WIDTH,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const onChange = useCallback(
    (elements, appState, files) => {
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
    [flush, stopHighlight],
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
          setError(`Không lưu được ảnh vào thư viện: ${err.message}`);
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
        setError(`Không lưu được thư viện hình: ${err.message}`);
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
    setBgTask({ label: "Đang chuẩn bị…" });
    try {
      for (const id of ids) {
        const el = xapi.getSceneElements().find((e) => e.id === id);
        const file = el && xapi.getFiles()[el.fileId];
        if (!file) continue;
        const dataURL = await removeImageBackground(file.dataURL, (key, current, total) => {
          const pct = total ? Math.round((current / total) * 100) : 0;
          setBgTask({ label: key.startsWith("fetch:") ? `Tải model lần đầu… ${pct}%` : "Đang tách nền…" });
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
      setError(`Không xóa được nền ảnh: ${err.message}`);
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
        ? "Đang lưu…"
        : status.kind === "dirty"
          ? "Có thay đổi…"
          : status.kind === "error"
            ? "Lưu thất bại, đang thử lại"
            : status.at
              ? `Đã lưu ${new Date(status.at).toLocaleTimeString("vi-VN")}`
              : "Đã lưu";
    const count = selectedImages.length;
    const penColor = highlight || lastHighlightColor();
    return (
      <div className="top-right">
        <div className={`highlighter ${highlight ? "active" : ""}`}>
          <button
            className="highlight-toggle"
            aria-pressed={!!highlight}
            onClick={() => (highlight ? stopHighlight(true) : startHighlight(penColor))}
            title={highlight ? "Tắt bút highlight" : "Bút highlight: tô màu dạ quang lên bản vẽ"}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M3 21h7" stroke={penColor} strokeWidth="4" strokeLinecap="round" />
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
          {/* Bảng màu thả xuống dưới nút, không làm hàng trên cùng rộng thêm. */}
          {highlight && (
            <div className="highlight-colors">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.color}
                  className={`swatch ${c.color === highlight ? "on" : ""}`}
                  style={{ "--swatch": c.color }}
                  onClick={() => startHighlight(c.color)}
                  title={c.name}
                  aria-label={`Highlight màu ${c.name.toLowerCase()}`}
                />
              ))}
            </div>
          )}
        </div>
        {(count > 0 || bgTask) && (
          <button
            className="remove-bg"
            onClick={removeBackground}
            disabled={!!bgTask}
            title="Tách nền ngay trên máy bạn, ảnh không gửi đi đâu. Ctrl+Z để lấy lại ảnh gốc."
          >
            {bgTask ? bgTask.label : count > 1 ? `Xóa nền ${count} ảnh` : "Xóa nền ảnh"}
          </button>
        )}
        <div className={`save-status ${status.kind}`} title={status.message || "Tự động lưu vào máy"}>
          <span className="dot" />
          <span className="label">{label}</span>
        </div>
      </div>
    );
  }, [status, selectedImages, bgTask, removeBackground, highlight, startHighlight, stopHighlight]);

  const sorted = useMemo(() => [...drawings].sort(byName), [drawings]);

  return (
    <div className={`app ${theme}`}>
      <aside className={`sidebar ${open ? "" : "collapsed"}`}>
        <div className="sidebar-head">
          <button
            className="icon"
            onClick={toggleSidebar}
            title={open ? "Thu gọn danh sách" : "Mở danh sách bản vẽ"}
          >
            {open ? "«" : "»"}
          </button>
          {open && (
            <>
              <strong>Bản vẽ</strong>
              <button className="primary" onClick={() => createNew(drawings)}>
                + Mới
              </button>
            </>
          )}
        </div>
        {open && (
          <ul className="drawing-list">
            {sorted.map((d) => (
              <li key={d.name} className={d.name === current ? "active" : ""}>
                {editing === d.name ? (
                  <input
                    autoFocus
                    defaultValue={d.name}
                    maxLength={120}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => rename(d.name, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.target.blur();
                      if (e.key === "Escape") setEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <button
                      className="open"
                      onClick={() => d.name !== current && openDrawing(d.name)}
                      onDoubleClick={() => setEditing(d.name)}
                      title="Bấm để mở, bấm đúp để đổi tên"
                    >
                      <span className="name">{d.name}</span>
                      <span className="time">{formatTime(d.updatedAt)}</span>
                    </button>
                    <button className="icon" onClick={() => setEditing(d.name)} title="Đổi tên">
                      ✎
                    </button>
                    <button
                      className="icon danger"
                      onClick={() => remove(d.name)}
                      title="Chuyển vào thùng rác"
                    >
                      ✕
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {open && dir && (
          <div className="sidebar-foot" title={dir}>
            Lưu tại: {dir}
          </div>
        )}
      </aside>

      <main className="canvas">
        {scene && (
          <Excalidraw
            key={scene.id}
            excalidrawAPI={setExcalidrawAPI}
            langCode="vi-VN"
            name={current}
            initialData={initialData}
            onChange={onChange}
            onLibraryChange={onLibraryChange}
            renderTopRightUI={renderStatus}
          />
        )}
      </main>

      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button className="icon" onClick={() => setError("")} title="Đóng">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
