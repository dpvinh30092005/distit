import { useCallback, useEffect, useState } from "react";
import * as api from "./api.js";

const PROVIDERS = { google: "Google", password: "Password" };

export const formatSize = (bytes = 0) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`;

// "Vừa xong", "5 min ago"... trong một tuần, xa hơn thì ghi ngày.
function lastSeen(at) {
  if (!at) return "Never seen";
  const ms = new Date(at).getTime();
  if (!Number.isFinite(ms)) return "Never seen";
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "Last seen just now";
  if (min < 60) return `Last seen ${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `Last seen ${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `Last seen ${d} ${d === 1 ? "day" : "days"} ago`;
  return `Last seen ${new Date(ms).toLocaleDateString()}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Hàng số liệu: đang online, có dùng trong 24 giờ / 7 ngày, và tổng từ trước tới giờ.
// Khách không có tài khoản chỉ đếm được lúc đang mở app và số lần bắt đầu dùng.
function UsageStats({ stats }) {
  const a = stats.accounts;
  const g = stats.guests;
  const cells = [
    {
      label: "Online now",
      value: a.online + g.online,
      sub: `${plural(a.online, "account")} · ${plural(g.online, "guest")}`,
    },
    { label: "Active in 24 hours", value: a.day, sub: plural(a.day, "account") },
    { label: "Active in 7 days", value: a.week, sub: plural(a.week, "account") },
    {
      label: "All time",
      value: a.total + g.started,
      sub: `${plural(a.total, "account")} · ${plural(g.started, "guest")}`,
    },
  ];
  return (
    <dl className="users-stats">
      {cells.map((c) => (
        <div key={c.label}>
          <dt>{c.label}</dt>
          <dd>
            <strong>{c.value}</strong>
            <span>{c.sub}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function UsersDialog({ me, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await api.listUsers());
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Tải lại mỗi 30 giây để số người online luôn mới.
  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  // Mỗi thao tác xong thì tải lại danh sách, kể cả khi server báo lỗi.
  const act = async (id, run) => {
    setBusy(id);
    setError("");
    try {
      await run();
    } catch (err) {
      setError(err.message);
    }
    await load();
    setBusy(null);
  };

  const remove = (u) => {
    if (!confirm(`Delete ${u.email}? Their drawings are moved to the server's deleted folder.`)) return;
    act(u.id, () => api.deleteUser(u.id));
  };

  const users = data?.users || [];

  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      // Không để phím bấm lọt xuống Excalidraw.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="dialog users-dialog" role="dialog" aria-modal="true" aria-labelledby="users-title">
        <header>
          <h2 id="users-title">Users</h2>
          {data && (
            <span className="users-summary">
              {plural(users.length, "user")} · {formatSize(data.totalBytes)}
            </span>
          )}
          <button className="icon" autoFocus onClick={onClose} title="Close" aria-label="Close">
            ✕
          </button>
        </header>
        {error && (
          <p className="users-error" role="alert">
            {error}
          </p>
        )}
        {!data && !error && <p className="users-empty">Loading…</p>}
        {data?.stats && <UsageStats stats={data.stats} />}
        {data && (
          <ul className="users-list">
            {users.map((u) => {
              const self = u.id === me?.id;
              const admin = u.role === "admin";
              return (
                <li key={u.id} className={u.disabled ? "disabled" : ""}>
                  <div className="users-info">
                    <div className="users-name">
                      <strong>{u.email}</strong>
                      {u.name && <span>{u.name}</span>}
                    </div>
                    <div className="users-meta">
                      {u.providers?.length > 0 && <span>{u.providers.map((p) => PROVIDERS[p] || p).join(", ")}</span>}
                      {admin && <span className="users-badge">admin</span>}
                      {u.disabled && <span className="users-badge">Disabled</span>}
                      <span>{plural(u.drawings || 0, "drawing")}</span>
                      <span>{formatSize(u.bytes)}</span>
                      <span>{lastSeen(u.lastSeenAt)}</span>
                    </div>
                  </div>
                  {self ? (
                    <span className="users-you">You</span>
                  ) : (
                    <div className="users-actions">
                      <button
                        disabled={busy === u.id}
                        onClick={() => act(u.id, () => api.updateUser(u.id, { disabled: !u.disabled }))}
                      >
                        {u.disabled ? "Enable" : "Disable"}
                      </button>
                      <button
                        disabled={busy === u.id}
                        onClick={() => act(u.id, () => api.updateUser(u.id, { role: admin ? "user" : "admin" }))}
                      >
                        {admin ? "Remove admin" : "Make admin"}
                      </button>
                      <button className="danger" disabled={busy === u.id} onClick={() => remove(u)}>
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
