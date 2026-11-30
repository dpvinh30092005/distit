import { useEffect, useState } from "react";
import * as api from "./api.js";

const WAIT = 250;

// Ô tìm chữ trong mọi bản vẽ. Đang tìm thì kết quả thay chỗ cây thư mục (children).
// beforeSearch: lưu nốt bản đang vẽ, để tìm thấy cả chữ vừa gõ.
export default function SearchBox({ current, beforeSearch, onOpen, children }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [error, setError] = useState("");
  const q = query.trim();

  useEffect(() => {
    setError("");
    if (!q) return setFound(null);
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        await beforeSearch();
        const { results } = await api.searchDrawings(q, stop.signal);
        setFound({ q, results });
      } catch (err) {
        if (stop.signal.aborted) return;
        setError(
          err.message === "No such API" ? "Restart Distit (close and reopen start.bat) to use search." : err.message,
        );
      }
    }, WAIT);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [q, beforeSearch]);

  return (
    <>
      <div className="search-box">
        <input
          type="search"
          value={query}
          placeholder="Search all drawings"
          aria-label="Search text in all drawings"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setQuery("");
          }}
        />
      </div>
      {!q && children}
      {q && (
        <div className="search-results">
          {error && <p role="alert">{error}</p>}
          {!error && !found && <p>Searching…</p>}
          {!error && found?.results.length === 0 && <p>Nothing found for “{found.q}”.</p>}
          {!error &&
            found?.results.map((r) => (
              <section key={r.name}>
                <button className={`search-name ${r.name === current ? "active" : ""}`} onClick={() => onOpen(r.name, null)} title={r.name}>
                  {r.name.slice(r.name.lastIndexOf("/") + 1)}
                  {r.name.includes("/") && <small>{r.name.slice(0, r.name.lastIndexOf("/"))}</small>}
                </button>
                {r.matches.map((m) => (
                  <button key={m.id} className="search-match" onClick={() => onOpen(r.name, m.id)}>
                    {m.before}
                    <mark>{m.match}</mark>
                    {m.after}
                  </button>
                ))}
                {r.total > r.matches.length && <p>and {r.total - r.matches.length} more in this drawing</p>}
              </section>
            ))}
        </div>
      )}
    </>
  );
}
