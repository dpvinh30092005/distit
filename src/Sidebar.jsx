import { useEffect, useMemo, useState } from "react";
import SearchBox from "./SearchBox.jsx";
import UsersDialog from "./UsersDialog.jsx";

// Bản vẽ và thư mục được gọi bằng đường dẫn tương đối dùng "/", ví dụ "DevOps/Kafka/Topic".
export const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
export const joinPath = (folder, name) => (folder ? `${folder}/${name}` : name);
// Windows không phân biệt hoa thường, nên so đường dẫn cũng không phân biệt.
export const isInside = (p, folder) => p.toLowerCase().startsWith(folder.toLowerCase() + "/");
export const ancestorsOf = (p) => {
  const parts = p.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
};

const byText = (a, b) => a.localeCompare(b, "vi", { numeric: true });

// Danh sách phẳng từ server -> cây: { path, name, folders: [], drawings: [] }.
function buildTree(drawings, folders) {
  const root = { path: "", name: "", folders: [], drawings: [] };
  const nodes = new Map([["", root]]);
  const nodeFor = (path) => {
    if (nodes.has(path)) return nodes.get(path);
    const node = { path, name: baseOf(path), folders: [], drawings: [] };
    nodes.set(path, node);
    nodeFor(parentOf(path)).folders.push(node);
    return node;
  };
  folders.forEach(nodeFor);
  drawings.forEach((d) => nodeFor(parentOf(d.name)).drawings.push(d));
  for (const node of nodes.values()) {
    node.folders.sort((a, b) => byText(a.name, b.name));
    node.drawings.sort((a, b) => byText(baseOf(a.name), baseOf(b.name)));
  }
  return root;
}

const pad = (n) => String(n).padStart(2, "0");

const formatTime = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const INDENT = 14;

const FolderIcon = ({ open }) => (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" className="folder-icon">
    <path
      d={
        open
          ? "M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 19V7Zm0 12 2.6-6.6A2 2 0 0 1 7.5 11H21l-2.6 6.6a2 2 0 0 1-1.9 1.4H3Z"
          : "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"
      }
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  </svg>
);

const NewFolderIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path
      d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm9 3v6m-3-3h6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const NameInput = ({ value, onDone, onCancel }) => (
  <input
    autoFocus
    defaultValue={value}
    maxLength={120}
    onFocus={(e) => e.target.select()}
    onBlur={(e) => onDone(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === "Enter") e.target.blur();
      if (e.key === "Escape") onCancel();
    }}
  />
);

export default function Sidebar({
  open,
  onToggle,
  drawings,
  folders,
  current,
  dir,
  openFolders,
  onToggleFolder,
  editing,
  setEditing,
  actions,
  beforeSearch,
  onOpenResult,
  user,
  onSignOut,
}) {
  const tree = useMemo(() => buildTree(drawings, folders), [drawings, folders]);
  // Kéo thả: drag là thứ đang kéo, target là thư mục sẽ nhận ("" là gốc).
  const [drag, setDrag] = useState(null);
  const [target, setTarget] = useState(null);
  const [menu, setMenu] = useState(null);
  // Chế độ tài khoản: menu người dùng ở chân cột và hộp thoại quản lý người dùng.
  const [userMenu, setUserMenu] = useState(null);
  const [usersOpen, setUsersOpen] = useState(false);

  useEffect(() => {
    if (!userMenu) return;
    const close = (e) => {
      if (e.type === "keydown" && e.key !== "Escape") return;
      if (e.type === "pointerdown" && e.target.closest?.(".user-menu, .user-row")) return;
      setUserMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", close);
    };
  }, [userMenu]);

  const toggleUserMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setUserMenu((m) => (m ? null : { x: r.left, bottom: window.innerHeight - r.top + 4 }));
  };

  useEffect(() => {
    if (!menu) return;
    const close = (e) => {
      if (e.type === "keydown" && e.key !== "Escape") return;
      if (e.type === "pointerdown" && e.target.closest?.(".folder-menu")) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const canDrop = (folder) => {
    if (!drag || parentOf(drag.path) === folder) return false;
    if (drag.kind === "folder") return folder !== drag.path && !isInside(folder, drag.path);
    return true;
  };

  // Mỗi hàng tự xử lý kéo qua, không để nổi lên danh sách (nơi thả = thư mục gốc).
  const dropProps = (folder) => ({
    onDragOver: (e) => {
      if (!drag) return;
      e.stopPropagation();
      if (canDrop(folder)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setTarget(folder);
      } else {
        setTarget(null);
      }
    },
    onDrop: (e) => {
      e.preventDefault();
      e.stopPropagation();
      finishDrop(folder);
    },
  });

  const dragProps = (kind, path) => ({
    draggable: true,
    onDragStart: (e) => {
      // Kiểu dữ liệu riêng, để lỡ thả vào canvas thì Excalidraw không chèn thành chữ.
      e.dataTransfer.setData("application/x-distit", path);
      e.dataTransfer.effectAllowed = "move";
      setDrag({ kind, path });
      setMenu(null);
    },
    onDragEnd: () => {
      setDrag(null);
      setTarget(null);
    },
  });

  const finishDrop = (folder) => {
    const d = drag;
    setDrag(null);
    setTarget(null);
    if (!d || !canDrop(folder)) return;
    if (d.kind === "drawing") actions.moveDrawing(d.path, folder);
    else actions.moveFolder(d.path, folder);
  };

  const openMenu = (e, path) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.type === "contextmenu" ? e.clientX : r.right;
    const y = e.type === "contextmenu" ? e.clientY : r.bottom;
    setMenu((m) => (m?.path === path && e.type === "click" ? null : { path, x, y }));
  };

  const rows = [];
  const walk = (node, depth) => {
    for (const f of node.folders) {
      const isOpen = openFolders.has(f.path);
      const key = `f:${f.path}`;
      const hasCurrent = !!current && isInside(current, f.path);
      rows.push(
        <li
          key={key}
          className={`folder ${target === f.path ? "drop" : ""} ${hasCurrent && !isOpen ? "has-current" : ""}`}
          style={{ paddingLeft: depth * INDENT }}
          onContextMenu={(e) => openMenu(e, f.path)}
          {...dropProps(f.path)}
        >
          {editing === key ? (
            <NameInput
              value={f.name}
              onDone={(v) => actions.renameFolder(f.path, v)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <>
              <button
                className="open folder-open"
                onClick={() => onToggleFolder(f.path)}
                onDoubleClick={() => setEditing(key)}
                title={`${f.path}\nClick to expand, double-click to rename, drag to move`}
                aria-expanded={isOpen}
                {...dragProps("folder", f.path)}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" className={`caret ${isOpen ? "expanded" : ""}`}>
                  <path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <FolderIcon open={isOpen} />
                <span className="name">{f.name}</span>
              </button>
              <button
                className={`icon ${menu?.path === f.path ? "shown" : ""}`}
                onClick={(e) => openMenu(e, f.path)}
                title="Folder actions"
                aria-haspopup="menu"
              >
                ⋯
              </button>
            </>
          )}
        </li>,
      );
      if (isOpen) walk(f, depth + 1);
    }
    for (const d of node.drawings) {
      const key = `d:${d.name}`;
      rows.push(
        <li
          key={key}
          className={d.name === current ? "active" : ""}
          style={{ paddingLeft: depth * INDENT }}
          {...dropProps(parentOf(d.name))}
        >
          {editing === key ? (
            <NameInput
              value={baseOf(d.name)}
              onDone={(v) => actions.renameDrawing(d.name, v)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <>
              <button
                className="open"
                onClick={() => d.name !== current && actions.openDrawing(d.name)}
                onDoubleClick={() => setEditing(key)}
                title={`${d.name}\nClick to open, double-click to rename, drag to move`}
                {...dragProps("drawing", d.name)}
              >
                <span className="name">{baseOf(d.name)}</span>
                <span className="time">{formatTime(d.updatedAt)}</span>
              </button>
              <button className="icon" onClick={() => setEditing(key)} title="Rename">
                ✎
              </button>
              <button className="icon danger" onClick={() => actions.removeDrawing(d.name)} title="Move to trash">
                ✕
              </button>
            </>
          )}
        </li>,
      );
    }
  };
  walk(tree, 0);

  const menuItem = (label, run) => (
    <button
      role="menuitem"
      onClick={() => {
        setMenu(null);
        run();
      }}
    >
      {label}
    </button>
  );

  return (
    <aside className={`sidebar ${open ? "" : "collapsed"}`}>
      <div className="sidebar-head">
        <button className="icon" onClick={onToggle} title={open ? "Collapse the list" : "Show drawings"}>
          {open ? "«" : "»"}
        </button>
        {open && (
          <>
            <strong>Drawings</strong>
            <button className="icon" onClick={() => actions.addFolder("")} title="New folder">
              <NewFolderIcon />
            </button>
            <button className="primary" onClick={() => actions.addDrawing("")} title="New drawing">
              + New
            </button>
          </>
        )}
      </div>
      {open && (
        <SearchBox current={current} beforeSearch={beforeSearch} onOpen={onOpenResult}>
        <ul
          className={`drawing-list ${target === "" ? "drop" : ""}`}
          onDragOver={(e) => {
            if (!drag) return;
            if (canDrop("")) {
              e.preventDefault();
              setTarget("");
            } else {
              setTarget(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            finishDrop("");
          }}
        >
          {rows}
        </ul>
        </SearchBox>
      )}
      {open && dir && !user && (
        <div className="sidebar-foot" title={dir}>
          Saved in: {dir}
        </div>
      )}
      {open && user && (
        <div className="sidebar-foot user-foot">
          <button
            className={`user-row ${userMenu ? "shown" : ""}`}
            onClick={toggleUserMenu}
            title={user.guest ? "Your drawings are saved only in this browser" : user.email}
            aria-haspopup="menu"
            aria-expanded={!!userMenu}
          >
            <span className="user-avatar" aria-hidden="true">
              {(user.name || user.email || "?").trim().charAt(0).toUpperCase()}
            </span>
            <span className="name">{user.name || user.email}</span>
            {user.guest && <span className="user-note">This browser only</span>}
          </button>
        </div>
      )}
      {userMenu && user && (
        <div
          className="folder-menu user-menu"
          role="menu"
          style={{ left: userMenu.x, bottom: userMenu.bottom }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div className="user-menu-email">
            {user.guest ? "Drawings are saved only in this browser." : user.email}
          </div>
          {user.role === "admin" &&
            menuItem("Users", () => {
              setUserMenu(null);
              setUsersOpen(true);
            })}
          {menuItem(user.guest ? "Sign in or create an account" : "Sign out", () => {
            setUserMenu(null);
            onSignOut?.();
          })}
        </div>
      )}
      {usersOpen && user?.role === "admin" && <UsersDialog me={user} onClose={() => setUsersOpen(false)} />}
      {menu && (
        <div className="folder-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          {menuItem("New drawing here", () => actions.addDrawing(menu.path))}
          {menuItem("New folder here", () => actions.addFolder(menu.path))}
          {menuItem("Rename", () => setEditing(`f:${menu.path}`))}
          {menuItem("Move to trash", () => actions.removeFolder(menu.path))}
        </div>
      )}
    </aside>
  );
}
