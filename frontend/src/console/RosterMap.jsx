import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const colorOf = (h) => (h >= 0.8 ? "#dc2626" : h >= 0.6 ? "#ea580c" : h >= 0.4 ? "#d97706" : h >= 0.2 ? "#65a30d" : "#16a34a");
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const fmtHour = (h) => `${String(h).padStart(2, "0")}:00`;
const parseHour = (s) => Number.parseInt(String(s).split(":")[0], 10);

const SPEEDS = [
  { label: "1x", ms: 1600 },
  { label: "2x", ms: 800 },
  { label: "4x", ms: 400 },
];

// Roster on a map, controlled by a 24-hour interactive timeline slider.
// Shows officer postings and expected hazard for scheduled shift hours.
export default function RosterMap({ junctions, assignments, slots, officerNames }) {
  const initialHour = useMemo(() => (slots.length ? parseHour(slots[0]) : 22), [slots]);
  const [hour, setHour] = useState(initialHour);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(0);
  const el = useRef(null), map = useRef(null), layer = useRef(null), fitted = useRef(false);

  useEffect(() => {
    setHour(initialHour);
  }, [initialHour]);

  const slot = fmtHour(hour);
  const slotSet = useMemo(() => new Set(slots), [slots]);
  const hasSlot = slotSet.has(slot);

  // Event markers: hours in the shift where officer deployments or hazard bands change vs previous slot
  const eventHours = useMemo(() => {
    const markers = new Map();
    for (let idx = 0; idx < slots.length; idx++) {
      const s = slots[idx];
      const h = parseHour(s);
      const cur = assignments.filter((x) => x.slot === s);
      if (idx === 0) {
        if (cur.length) markers.set(h, "Shift starts");
        continue;
      }
      const prev = assignments.filter((x) => x.slot === slots[idx - 1]);
      const changedOfficer = cur.some((c) => {
        const p = prev.find((x) => x.junction_id === c.junction_id);
        return p && p.officer_id !== c.officer_id;
      });
      const changedHazard = cur.some((c) => {
        const p = prev.find((x) => x.junction_id === c.junction_id);
        return p && Math.abs((p.hazard ?? 0) - (c.hazard ?? 0)) >= 0.15;
      });
      if (changedOfficer || changedHazard) {
        markers.set(h, changedOfficer && changedHazard ? "Deployment & hazard change" : changedOfficer ? "Officer rotation" : "Hazard shift");
      }
    }
    return markers;
  }, [slots, assignments]);

  useEffect(() => {
    map.current = L.map(el.current).setView([12.9716, 77.5946], 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; fitted.current = false; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    const crowded = junctions.length > 8;
    for (const j of junctions) {
      const a = assignments.find((x) => x.slot === slot && x.junction_id === j.id);
      if (!a) continue;
      const gap = a.officer_id == null;
      const c = gap ? "#dc2626" : colorOf(a.hazard);
      L.circle([j.lat, j.lng], { radius: 500 + a.hazard * 1800, color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.2 }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], gap ? { radius: 10, color: c, weight: 3, dashArray: "3 3", fillColor: "#fef2f2", fillOpacity: 1 } : { radius: 9, color: "#ffffff", weight: 3, fillColor: c, fillOpacity: 1 })
        .bindTooltip(`<b>${j.name}</b><br>${gap ? "<b style='color:#b91c1c'>UNSTAFFED</b>" : officerNames[a.officer_id] || a.officer_id} · hazard ${a.hazard.toFixed(2)}`,
          { permanent: !crowded, direction: crowded ? "top" : "right", offset: crowded ? [0, -8] : [10, 0], className: "rostertip" })
        .addTo(layer.current);
    }
    if (!fitted.current && junctions.length) {
      map.current.fitBounds(L.latLngBounds(junctions.map((j) => [j.lat, j.lng])), { padding: [60, 60] });
      fitted.current = true;
    }
  }, [junctions, assignments, slot, officerNames]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setHour((h) => (h + 1) % 24), SPEEDS[speedIdx].ms);
    return () => clearInterval(t);
  }, [playing, speedIdx]);

  const stepHour = (delta) => {
    setPlaying(false);
    setHour((h) => (h + delta + 24) % 24);
  };

  const applyPreset = (targetHour) => {
    setPlaying(false);
    setHour(targetHour);
  };

  const activeCount = hasSlot
    ? assignments.filter((x) => x.slot === slot && x.officer_id != null).length
    : 0;

  return (
    <div className="rostermap panel">
      <div className="timeline-bar">
        <div className="timeline-top">
          <div className="timeline-controls">
            <button type="button" className="play" onClick={() => setPlaying((p) => !p)} aria-pressed={playing}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className="tl-step" onClick={() => stepHour(-1)} aria-label="Previous hour">
              −1h
            </button>
            <button type="button" className="tl-step" onClick={() => stepHour(1)} aria-label="Next hour">
              +1h
            </button>
            <div className="seg" role="group" aria-label="Playback speed">
              {SPEEDS.map((s, idx) => (
                <button
                  key={s.label}
                  type="button"
                  className={speedIdx === idx ? "on" : ""}
                  aria-pressed={speedIdx === idx}
                  onClick={() => setSpeedIdx(idx)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="timeline-readout" aria-live="polite">
            <strong className="timeline-time">{slot}</strong>
            <span className="hint">
              {hasSlot
                ? `${activeCount} officer${activeCount === 1 ? "" : "s"} posted`
                : `No shift scheduled (${slots[0]}–${slots[slots.length - 1]})`}
            </span>
          </div>

          <div className="timeline-presets" role="group" aria-label="Time presets">
            <button type="button" onClick={() => applyPreset(new Date().getHours())}>Now</button>
            <button type="button" onClick={() => applyPreset(8)}>Morning</button>
            <button type="button" onClick={() => applyPreset(18)}>Evening</button>
            <button type="button" onClick={() => applyPreset(22)}>Night</button>
          </div>
        </div>

        <div className="timeline-slider-wrap">
          <input
            type="range"
            min="0"
            max="23"
            step="1"
            value={hour}
            aria-label="Select hour on 24-hour timeline"
            onChange={(e) => {
              setPlaying(false);
              setHour(Number(e.target.value));
            }}
          />
          <div className="timeline-ticks" aria-hidden="true">
            {[0, 4, 8, 12, 16, 20, 23].map((h) => (
              <span key={h} style={{ left: `${(h / 23) * 100}%` }}>{fmtHour(h)}</span>
            ))}
          </div>
          {eventHours.size > 0 && (
            <div className="timeline-events" aria-label="Shift event markers">
              {[...eventHours.entries()].map(([h, title]) => (
                <button
                  key={h}
                  type="button"
                  className={`tl-event ${h === hour ? "active" : ""}`}
                  style={{ left: `${(h / 23) * 100}%` }}
                  title={`${fmtHour(h)}: ${title}`}
                  aria-label={`${fmtHour(h)}: ${title}`}
                  onClick={() => applyPreset(h)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <div ref={el} className="livemap tall" role="application" aria-label={`Roster map at ${slot}`} />
    </div>
  );
}
