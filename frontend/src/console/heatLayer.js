import L from "leaflet";
import { imageFromPoints } from "./heat";

// Draws (or removes) the gradient on a Leaflet map. `holder` is a ref that keeps the layer.
export function syncLeafletHeat(map, holder, pts, metric, show, size = 160) {
  if (!map) return;
  if (holder.current) { holder.current.remove(); holder.current = null; }
  const img = show ? imageFromPoints(pts, metric, size) : null;
  if (!img) return;
  const { south, north, west, east } = img.bounds;
  holder.current = L.imageOverlay(img.url, [[south, west], [north, east]], { opacity: 0.9, interactive: false }).addTo(map);
  holder.current.bringToBack();
}
