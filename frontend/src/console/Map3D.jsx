import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { BAND } from "../bands";
import { METRICS, colorAt, heatImage, norm, squareRing } from "./heat";
import { riderTip } from "../live";

const STYLE = {
  version: 8,
  sources: {
    osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19,
           attribution: "&copy; OpenStreetMap contributors" },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};
maplibregl.setWorkerUrl(workerUrl);
const rgb = (c) => `rgb(${c.join(",")})`;

// Tilted map: each junction is a column. Column height and colour follow the chosen layer
// (fog hazard or PM2.5). The gradient is draped on the ground under the columns.
export default function Map3D({ junctions, metric, showHeat, selectedId, onSelect, riders = [] }) {
  const el = useRef(null), map = useRef(null), fitted = useRef(false), pop = useRef(null);
  const [ready, setReady] = useState(false);
  const onSel = useRef(onSelect);
  useEffect(() => { onSel.current = onSelect; });

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current, style: STYLE, center: [77.5946, 12.9716], zoom: 10.6,
                                   pitch: 58, bearing: -18, maxPitch: 75, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    pop.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14 });
    m.on("load", () => {
      m.addSource("heat", { type: "image", url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
                            coordinates: [[77, 13.5], [78, 13.5], [78, 12.5], [77, 12.5]] });
      m.addLayer({ id: "heat", type: "raster", source: "heat", paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 } });
      m.addSource("cols", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "cols", type: "fill-extrusion", source: "cols",
                   paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": ["get", "h"],
                            "fill-extrusion-opacity": 0.88, "fill-extrusion-vertical-gradient": true } });
      m.addSource("riders", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "riders", type: "circle", source: "riders",
                   paint: { "circle-radius": 4, "circle-color": "#1d4ed8", "circle-stroke-color": "#1d4ed8", "circle-stroke-width": 2,
                            "circle-opacity": ["case", ["get", "sim"], 0, 0.9] } });
      m.on("click", "cols", (e) => onSel.current?.(e.features[0].properties.id));
      m.on("mousemove", "cols", (e) => {
        m.getCanvas().style.cursor = "pointer";
        pop.current.setLngLat(e.lngLat).setHTML(e.features[0].properties.tip).addTo(m);
      });
      m.on("mouseleave", "cols", () => { m.getCanvas().style.cursor = ""; pop.current.remove(); });
      m.on("mousemove", "riders", (e) => pop.current.setLngLat(e.lngLat).setText(e.features[0].properties.tip).addTo(m));
      m.on("mouseleave", "riders", () => pop.current.remove());
      setReady(true);
    });
    map.current = m;
    return () => { pop.current.remove(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const M = METRICS[metric];
    const feats = junctions.filter((j) => M.pick(j) != null).map((j) => {
      const v = M.pick(j), t = norm(metric, v), on = j.id === selectedId;
      return {
        type: "Feature", id: undefined,
        properties: { id: j.id, color: on ? "#1d4ed8" : rgb(colorAt(metric, t)), h: 500 + t * 4500,
                      tip: `<b>${j.name}</b><br>${M.label}: ${M.show(v)}<br>${BAND[j.band].label}` },
        geometry: { type: "Polygon", coordinates: [squareRing(j.lat, j.lng, on ? 560 : 400)] },
      };
    });
    m.getSource("cols").setData({ type: "FeatureCollection", features: feats });
    if (!fitted.current && junctions.length) {
      const b = new maplibregl.LngLatBounds();
      junctions.forEach((j) => b.extend([j.lng, j.lat]));
      m.jumpTo({ center: b.getCenter(), zoom: 10.4, pitch: 58, bearing: -18 });
      fitted.current = true;
    }
  }, [ready, junctions, metric, selectedId]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const img = showHeat ? heatImage(junctions, metric) : null;
    m.setLayoutProperty("heat", "visibility", img ? "visible" : "none");
    if (!img) return;
    const { south, north, west, east } = img.bounds;
    m.getSource("heat").updateImage({ url: img.url, coordinates: [[west, north], [east, north], [east, south], [west, south]] });
  }, [ready, junctions, metric, showHeat]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    m.getSource("riders").setData({ type: "FeatureCollection", features: riders.map((r) => ({
      type: "Feature", properties: { sim: !!r.simulated, tip: riderTip(r) }, geometry: { type: "Point", coordinates: [r.lng, r.lat] } })) });
  }, [ready, riders]);

  return <div ref={el} className="livemap map3d" role="application" aria-label="3D map: columns show hazard or pollution per junction" />;
}
