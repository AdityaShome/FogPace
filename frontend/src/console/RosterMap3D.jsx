import { useEffect, useRef, useState } from "react";
import maplibregl, { STYLE } from "./mapgl";
import { imageFromPoints, squareRing } from "./heat";

const colorOf = (h) => (h >= 0.8 ? "#dc2626" : h >= 0.6 ? "#ea580c" : h >= 0.4 ? "#d97706" : h >= 0.2 ? "#65a30d" : "#16a34a");

// Tilted roster map: column height = hazard at this hour, label chip = officer posted there.
// rows: [{ j, a, changed }] for the chosen hour.
export default function RosterMap3D({ rows, names, sel, onPick, heat }) {
  const el = useRef(null), map = useRef(null), marks = useRef([]), fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const pickRef = useRef(onPick);
  useEffect(() => { pickRef.current = onPick; });

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current, style: STYLE, center: [77.5946, 12.9716], zoom: 10.4,
                                   pitch: 58, bearing: -18, maxPitch: 75, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    m.on("load", () => {
      m.addSource("heat", { type: "image", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
                            coordinates: [[77, 13.5], [78, 13.5], [78, 12.5], [77, 12.5]] });
      m.addLayer({ id: "heat", type: "raster", source: "heat", paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 } });
      m.addSource("cols", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "cols", type: "fill-extrusion", source: "cols",
                   paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": ["get", "h"],
                            "fill-extrusion-opacity": 0.85, "fill-extrusion-vertical-gradient": true } });
      setReady(true);
    });
    map.current = m;
    return () => { marks.current.forEach((k) => k.remove()); marks.current = []; m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const img = heat ? imageFromPoints(heat, "hazard") : null;
    m.setLayoutProperty("heat", "visibility", img ? "visible" : "none");
    if (img) {
      const { south, north, west, east } = img.bounds;
      m.getSource("heat").updateImage({ url: img.url, coordinates: [[west, north], [east, north], [east, south], [west, south]] });
    }
  }, [ready, heat]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    m.getSource("cols").setData({ type: "FeatureCollection", features: rows.map(({ j, a }) => ({
      type: "Feature",
      properties: { color: sel && a.officer_id !== sel ? "#cbd5e1" : a.officer_id == null ? "#dc2626" : colorOf(a.hazard), h: 400 + a.hazard * (sel && a.officer_id !== sel ? 1500 : 4600) },
      geometry: { type: "Polygon", coordinates: [squareRing(j.lat, j.lng, 400)] },
    })) });
    marks.current.forEach((k) => k.remove());
    marks.current = rows.map(({ j, a, changed }) => {
      const d = document.createElement("div");
      const dim = !!sel && a.officer_id !== sel;
      d.className = `ofc${a.officer_id == null ? " gap" : ""}${changed ? " changed" : ""}${dim ? " dim" : ""}${sel && !dim ? " chosen" : ""}`;
      d.style.cursor = "pointer";
      d.onclick = () => a.officer_id != null && pickRef.current?.(a.officer_id);
      d.textContent = a.officer_id == null ? "!" : a.officer_id;
      d.title = `${j.name}: ${a.officer_id == null ? "UNSTAFFED" : names[a.officer_id] || a.officer_id} · hazard ${a.hazard.toFixed(2)}`;
      return new maplibregl.Marker({ element: d, anchor: "bottom" }).setLngLat([j.lng, j.lat]).addTo(m);
    });
    if (!fitted.current && rows.length) {
      const b = new maplibregl.LngLatBounds();
      rows.forEach(({ j }) => b.extend([j.lng, j.lat]));
      m.jumpTo({ center: b.getCenter(), zoom: 10.4, pitch: 58, bearing: -18 });
      fitted.current = true;
    }
  }, [ready, rows, names, sel]);

  return <div ref={el} className="livemap tall map3d" role="application" aria-label="3D roster map: columns show hazard, labels show the officer posted" />;
}
