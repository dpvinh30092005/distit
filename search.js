// Tìm chữ trong mọi bản vẽ: không phân biệt hoa thường, không cần gõ dấu.
import { readFile } from "node:fs/promises";

const MAX_DRAWINGS = 50;
const MAX_MATCHES = 5;

// Đổi từng ký tự một và giữ nguyên độ dài, để vị trí khớp vẫn đúng với chữ gốc.
const fold = (text) =>
  Array.from(text, (c) => {
    const f = c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace("đ", "d");
    return f.length === c.length ? f : c;
  }).join("");

const tidy = (text) => text.normalize("NFC").replace(/\s+/g, " ").trim();

// fileOf: tên bản vẽ -> đường dẫn file.
export function createSearch(fileOf) {
  // Chữ của từng bản vẽ, chỉ đọc lại file khi nó đổi.
  const cache = new Map();

  async function textsOf(d) {
    const hit = cache.get(d.name);
    if (hit && hit.updatedAt === d.updatedAt && hit.size === d.size) return hit.texts;
    let texts = [];
    try {
      const { elements } = JSON.parse(await readFile(fileOf(d.name), "utf8"));
      texts = (elements || []).flatMap((e) => {
        if (e.isDeleted) return [];
        const raw = e.type === "text" ? e.originalText || e.text : e.type === "frame" ? e.name : "";
        const text = tidy(raw || "");
        return text ? [{ id: e.id, text, folded: fold(text) }] : [];
      });
    } catch {
      // File hỏng thì coi như không có chữ.
    }
    cache.set(d.name, { updatedAt: d.updatedAt, size: d.size, texts });
    return texts;
  }

  // drawings: [{ name, updatedAt, size }], theo thứ tự muốn hiện.
  return async function search(query, drawings) {
    const q = fold(tidy(query));
    if (!q) return [];
    const alive = new Set(drawings.map((d) => d.name));
    for (const name of cache.keys()) if (!alive.has(name)) cache.delete(name);
    const results = [];
    for (const d of drawings) {
      const hits = (await textsOf(d)).filter((t) => t.folded.includes(q));
      const base = d.name.slice(d.name.lastIndexOf("/") + 1);
      if (!hits.length && !fold(tidy(base)).includes(q)) continue;
      const matches = hits.slice(0, MAX_MATCHES).map((t) => {
        const at = t.folded.indexOf(q);
        const from = Math.max(0, at - 30);
        const end = at + q.length;
        return {
          id: t.id,
          before: (from ? "…" : "") + t.text.slice(from, at),
          match: t.text.slice(at, end),
          after: t.text.slice(end, end + 60) + (t.text.length > end + 60 ? "…" : ""),
        };
      });
      results.push({ name: d.name, total: hits.length, matches });
      if (results.length >= MAX_DRAWINGS) break;
    }
    return results;
  };
}
