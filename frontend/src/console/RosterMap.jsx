import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const colorOf = (h) => (h >= 0.8 ? "#ff4d6d" : h >= 0.6 ? "#ff7a45" : h >= 0.4 ? "#ffb547" : h >= 0.2 ? "#c8e35a" : "#3ddc97");
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

// Roster on a map, one hourly timestamp at a time: each junction shows the officer
// posted there and the hazard expected at that hour. Step with the chips or press Play.
export default function RosterMap({ junctions, assignments, slots, officerNames }) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const el = useRef(null), map = useRef(null), layer = useRef(null), fitted = useRef(false);
  const slot = slots[Math.min(i, slots.length - 1)];

  useEffect(() => {
    map.current = L.map(el.current).setView([12.9716, 77.5946], 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; fitted.current = false; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    const crowded = junctions.length > 8;     // many junctions: labels on hover, not all at once
    for (const j of junctions) {
      const a = assignments.find((x) => x.slot === slot && x.junction_id === j.id);
      if (!a) continue;
      const gap = a.officer_id == null;
      const c = gap ? "#ff4d6d" : colorOf(a.hazard);
      L.circle([j.lat, j.lng], { radius: 500 + a.hazard * 1800, color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.2 }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], gap ? { radius: 10, color: c, weight: 3, dashArray: "3 3", fillColor: "#0b1118", fillOpacity: 1 } : { radius: 9, color: "#0b1118", weight: 3, fillColor: c, fillOpacity: 1 })
        .bindTooltip(`<b>${j.name}</b><br>${gap ? "<b style='color:#ff8fa3'>UNSTAFFED</b>" : officerNames[a.officer_id] || a.officer_id} · hazard ${a.hazard.toFixed(2)}`,
          { permanent: crowded ? false : true, direction: crowded ? "top" : "right", offset: crowded ? [0, -8] : [10, 0], className: "rostertip" })
        .addTo(layer.current);
    }
    if (!fitted.current && junctions.length) {
      map.current.fitBounds(L.latLngBounds(junctions.map((j) => [j.lat, j.lng])), { padding: [60, 60] });
      fitted.current = true;
    }
  }, [junctions, assignments, slot, officerNames]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI((n) => (n + 1) % slots.length), 1600);
    return () => clearInterval(t);
  }, [playing, slots.length]);

  return (
    <div className="rostermap panel">
      <div className="slotbar">
        <button className="play" onClick={() => setPlaying((p) => !p)} aria-pressed={playing}>{playing ? "Pause" : "Play"}</button>
        <div className="chips" role="tablist" aria-label="Roster hour">
          {slots.map((s, n) => <button key={s} role="tab" aria-selected={n === i} className={n === i ? "on" : ""} onClick={() => { setPlaying(false); setI(n); }}>{s}</button>)}
        </div>
        <span className="hint">Who is posted where at {slot}</span>
      </div>
      <div ref={el} className="livemap tall" role="application" aria-label={`Roster map at ${slot}`} />
    </div>
  );
}
