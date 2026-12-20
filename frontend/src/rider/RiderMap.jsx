import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BAND } from "../bands";
import { riderTip } from "../live";
import { BAND_HAZARD } from "../console/heat";
import { syncLeafletHeat } from "../console/heatLayer";

import { HAZARD } from "./hazards";
const VIS = { clear: ["Clear", "#16a34a"], lt200: ["Under 200 m", "#ea580c"], lt50: ["Under 50 m", "#dc2626"] };
const ago = (s) => (s < 90 ? "just now" : `${Math.round(s / 60)} min ago`);
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

// Rider map: you (blue dot) and the fog level at nearby junctions.
// When there is no GPS (desktop demo), tapping the map moves the rider.
export default function RiderMap({ pos, junctions, reports = [], riders = [], nearestId, routeCoords = [], trail = [], onMove, onSelect, showHeat = true }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), me = useRef(null);
  const moveRef = useRef(onMove), selRef = useRef(onSelect);
  useEffect(() => { moveRef.current = onMove; selRef.current = onSelect; });
  const centred = useRef(false);

  useEffect(() => {
    map.current = L.map(el.current, { zoomControl: true }).setView([pos.lat, pos.lng], 13);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    me.current = L.marker([pos.lat, pos.lng], { icon: L.divIcon({ className: "me", html: "<i></i>", iconSize: [22, 22] }), keyboard: false }).addTo(map.current);
    map.current.on("click", (e) => moveRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
    return () => { map.current.remove(); map.current = null; centred.current = false; };
  }, []); // eslint-disable-line

  useEffect(() => {
    if (!map.current) return;
    me.current.setLatLng([pos.lat, pos.lng]);
    if (!centred.current) { map.current.setView([pos.lat, pos.lng], 13); centred.current = true; }
    else map.current.panTo([pos.lat, pos.lng], { animate: true });
  }, [pos.lat, pos.lng]);

  const trailRef = useRef(null);
  useEffect(() => {          // past route: a line behind the blue dot
    if (!map.current) return;
    const pts = trail.map((p) => [p.lat, p.lng]);
    if (!trailRef.current) trailRef.current = L.polyline(pts, { color: "#2563eb", weight: 4, opacity: 0.6, lineCap: "round" }).addTo(map.current);
    else trailRef.current.setLatLngs(pts);
  }, [trail]);

  const heatRef = useRef(null);
  useEffect(() => {
    syncLeafletHeat(map.current, heatRef, junctions.map((j) => ({ lat: j.lat, lng: j.lng, v: BAND_HAZARD[j.band] ?? 0.1 })), "hazard", showHeat);
  }, [junctions, showHeat]);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    for (const j of junctions) {
      const c = BAND[j.band].color, near = j.id === nearestId;
      if (j.band !== "none") L.circle([j.lat, j.lng], { radius: j.band === "very_dense" ? 1500 : 1000, color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.2 }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], { radius: near ? 10 : 7, color: near ? "#1d4ed8" : "#ffffff", weight: 3, fillColor: c, fillOpacity: 1 })
        .bindTooltip(`${j.name}: ${BAND[j.band].label}`, { direction: "top", offset: [0, -8] })
        .on("click", (e) => { L.DomEvent.stopPropagation(e); selRef.current?.(j.id); }).addTo(layer.current);
    }
    for (const r of reports) {   // other riders' fog reports: anonymous, approximate, last 15 min
      const vis = VIS[r.vis_class];
      if (!vis) continue;
      const [vlabel, color] = vis;
      const hz = HAZARD[r.hazard];
      const label = hz && hz.road ? hz.label : `${hz ? hz.label + ", " : ""}${vlabel}`;
      L.circleMarker([r.lat, r.lng], { radius: 5, color, weight: 2, dashArray: "2 3", fillColor: color, fillOpacity: 0.35 })
        .bindTooltip(`Rider report: ${label}, ${ago(r.age_s)} (approximate spot)${r.confirms ? ` · ${r.confirms} confirmed` : ""}`, { direction: "top" }).addTo(layer.current);
    }
    for (const r of riders) {    // opted-in riders: small blue dots, hollow when simulated
      L.circleMarker([r.lat, r.lng], { radius: 4, color: "#1d4ed8", weight: 2, fillColor: "#1d4ed8", fillOpacity: r.simulated ? 0 : 0.9 })
        .bindTooltip(riderTip(r), { direction: "top" }).addTo(layer.current);
    }
    if (routeCoords?.length > 1) {
      L.polyline(routeCoords, { color: "#1d4ed8", weight: 4, opacity: 0.8, dashArray: "6 6" }).addTo(layer.current);
      const end = routeCoords[routeCoords.length - 1];
      L.circleMarker(end, { radius: 7, color: "#1e3a8a", weight: 2, fillColor: "#ffffff", fillOpacity: 1 })
        .bindTooltip("Drop-off location", { direction: "top" }).addTo(layer.current);
    }
  }, [junctions, reports, riders, nearestId, routeCoords]);

  return <div ref={el} className="livemap rider-map" role="application" aria-label="Map of your position and fog at nearby junctions" />;
}
