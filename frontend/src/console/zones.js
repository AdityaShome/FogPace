// Pure helpers for the India tab.
export const boundsParams = (b, zoom, hour) => {
  const o = { south: +b.south.toFixed(4), west: +b.west.toFixed(4), north: +b.north.toFixed(4), east: +b.east.toFixed(4), zoom: Math.round(zoom) };
  if (hour != null) o.hour = hour;
  return o;
};
export const topRanked = (list, n = 12) => [...list].sort((a, b) => b.hazard - a.hazard).slice(0, n);
export const summaryLine = (count, zoom) => `Showing ${count} junction${count === 1 ? "" : "s"} (zoom ${Math.round(zoom)})`;
export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}
