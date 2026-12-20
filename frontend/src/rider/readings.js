// Helpers for the live readings log and graph (rider screen).
export const KEEP = 60;          // readings kept in memory (about 4 minutes at one every 4 s)

/** Newest last. Drops the oldest beyond KEEP and ignores a repeat of the same timestamp. */
export function pushReading(history, r, keep = KEEP) {
  if (history.length && history[history.length - 1].ts === r.ts) return history;
  const next = [...history, r];
  return next.length > keep ? next.slice(next.length - keep) : next;
}

const mean = (a) => a.reduce((t, x) => t + x, 0) / a.length;

/** "rising" | "falling" | "steady" | null (not enough data). Compares the last 3 readings with the 3 before. */
export function trend(values) {
  const v = values.filter((x) => x != null);
  if (v.length < 4) return null;
  const n = Math.min(3, Math.floor(v.length / 2));
  const now = mean(v.slice(-n)), before = mean(v.slice(-2 * n, -n));
  const thr = Math.max(0.5, 0.02 * Math.abs(before));
  return now - before > thr ? "rising" : now - before < -thr ? "falling" : "steady";
}

export const ARROW = { rising: "↑", falling: "↓", steady: "→" };

/** SVG points for a series inside w x h (padding p). Returns { line, area, min, max, last: [x, y] }. */
export function chartPath(values, w, h, p = 6) {
  const pts = values.map((v, i) => ({ v, i })).filter((d) => d.v != null);
  if (pts.length < 2) return null;
  let min = Math.min(...pts.map((d) => d.v)), max = Math.max(...pts.map((d) => d.v));
  if (max - min < 1e-9) { min -= 1; max += 1; }
  const pad = (max - min) * 0.1; min -= pad; max += pad;
  const x = (i) => p + (i / Math.max(1, values.length - 1)) * (w - 2 * p);
  const y = (v) => h - p - ((v - min) / (max - min)) * (h - 2 * p);
  const xy = pts.map((d) => [x(d.i), y(d.v)]);
  const line = xy.map(([a, b], k) => `${k ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join(" ");
  const area = `${line} L${xy[xy.length - 1][0].toFixed(1)},${h - p} L${xy[0][0].toFixed(1)},${h - p} Z`;
  return { line, area, min: min + pad, max: max - pad, last: xy[xy.length - 1] };
}
