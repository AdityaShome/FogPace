import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import HeatBar from "./HeatBar";
import { syncLeafletHeat } from "./heatLayer";

const colorOf = (h) => (h >= 0.8 ? "#dc2626" : h >= 0.6 ? "#ea580c" : h >= 0.4 ? "#d97706" : h >= 0.2 ? "#65a30d" : "#16a34a");
const RosterMap3D = lazy(() => import("./RosterMap3D"));
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const fmtHour = (h) => `${String(h).padStart(2, "0")}:00`;
const parseHour = (s) => Number.parseInt(String(s).split(":")[0], 10);

const SPEEDS = [
  { label: "1x", ms: 1600 },
  { label: "2x", ms: 800 },
  { label: "4x", ms: 400 },
];

// Roster on a map, controlled by a 24-hour timeline: each junction shows the officer posted
// there and the hazard expected at that hour. Press Play, step, or drag the slider.
export default function RosterMap({ junctions, assignments, slots, officerNames, focusOfficer = null, active = true }) {
  const initialHour = useMemo(() => (slots.length ? parseHour(slots[0]) : 22), [slots]);
  const [hour, setHour] = useState(initialHour);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(0);
  useEffect(() => { setHour(initialHour); }, [initialHour]);
  const [view3d, setView3d] = useState(false);
  const [heatOn, setHeatOn] = useState(true);
  const heatRef = useRef(null);
  // Officer followed on the map: all other dots fade. Starts as the only ticked officer (if just one);
  // a click on a label or "Show all" overrides it (null = show everyone).
  const [chosen, setChosen] = useState(undefined);
  useEffect(() => { setChosen(undefined); }, [focusOfficer]);
  const sel = chosen === undefined ? focusOfficer : chosen;
  const setSel = setChosen;
  const pick = (id) => setChosen(sel === id ? null : id);
  const el = useRef(null), map = useRef(null), layer = useRef(null), fitted = useRef(false);
  const slot = fmtHour(hour);
  const slotSet = useMemo(() => new Set(slots), [slots]);
  const hasSlot = slotSet.has(slot);
  const firstHour = slots.length ? parseHour(slots[0]) : hour;

  // Rows for this hour. "changed" = a different officer than the hour before.
  const rows = useMemo(() => {
    const prev = fmtHour((hour + 23) % 24);
    const hasPrev = slotSet.has(prev);
    return junctions.flatMap((j) => {
      const a = assignments.find((x) => x.slot === slot && x.junction_id === j.id);
      if (!a) return [];
      const p = hasPrev && assignments.find((x) => x.slot === prev && x.junction_id === j.id);
      return [{ j, a, changed: !!p && p.officer_id !== a.officer_id }];
    });
  }, [junctions, assignments, slotSet, slot, hour]);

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
        const q = prev.find((x) => x.junction_id === c.junction_id);
        return q && q.officer_id !== c.officer_id;
      });
      const changedHazard = cur.some((c) => {
        const q = prev.find((x) => x.junction_id === c.junction_id);
        return q && Math.abs((q.hazard ?? 0) - (c.hazard ?? 0)) >= 0.15;
      });
      if (changedOfficer || changedHazard) {
        markers.set(h, changedOfficer && changedHazard ? "Deployment & hazard change" : changedOfficer ? "Officer rotation" : "Hazard shift");
      }
    }
    return markers;
  }, [slots, assignments]);
  const changedN = rows.filter((r) => r.changed).length;
  const gaps = rows.filter((r) => r.a.officer_id == null).length;
  const avg = rows.length ? rows.reduce((t, r) => t + r.a.hazard, 0) / rows.length : 0;

  useEffect(() => {
    if (view3d) return;
    map.current = L.map(el.current).setView([12.9716, 77.5946], 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; fitted.current = false; };
  }, [view3d]);

  const pts = useMemo(() => rows.map((r) => ({ lat: r.j.lat, lng: r.j.lng, v: r.a.hazard })), [rows]);
  useEffect(() => { syncLeafletHeat(map.current, heatRef, pts, "hazard", heatOn); }, [pts, heatOn, view3d]);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    const crowded = junctions.length > 8;     // many junctions: labels on hover, not all at once
    for (const { j, a, changed } of rows) {
      const gap = a.officer_id == null;
      const c = gap ? "#dc2626" : colorOf(a.hazard);
      const dim = !!sel && a.officer_id !== sel;
      L.circle([j.lat, j.lng], { radius: 500 + a.hazard * 1800, color: c, weight: 1, opacity: dim ? 0.1 : 0.5, fillColor: c, fillOpacity: dim ? 0.03 : sel ? 0.3 : 0.2, interactive: false }).addTo(layer.current);
      L.marker([j.lat, j.lng], { icon: L.divIcon({ className: "", iconSize: [0, 0],
        html: `<div class="ofc${gap ? " gap" : ""}${changed ? " changed" : ""}${dim ? " dim" : ""}${sel && !dim ? " chosen" : ""}" style="border-color:${c}">${gap ? "!" : a.officer_id}</div>` }), zIndexOffset: sel && !dim ? 1000 : 0 })
        .bindTooltip(`<b>${j.name}</b><br>${gap ? "<b style='color:#b91c1c'>UNSTAFFED</b>" : officerNames[a.officer_id] || a.officer_id} · hazard ${a.hazard.toFixed(2)}`,
          { permanent: crowded ? false : true, direction: crowded ? "top" : "right", offset: crowded ? [0, -8] : [10, 0], className: "rostertip" })
        .on("click", () => !gap && pick(a.officer_id))
        .addTo(layer.current);
    }
    if (!fitted.current && junctions.length) {
      map.current.fitBounds(L.latLngBounds(junctions.map((j) => [j.lat, j.lng])), { padding: [60, 60] });
      fitted.current = true;
    }
  }, [rows, officerNames, view3d, sel]); // eslint-disable-line

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => { map.current?.invalidateSize(); window.dispatchEvent(new Event("resize")); }, 0);
    return () => clearTimeout(t);
  }, [active, view3d]);

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => { map.current?.invalidateSize(); window.dispatchEvent(new Event("resize")); }, 0);
    return () => clearTimeout(t);
  }, [active, view3d]);

  useEffect(() => {
    if (!playing) return;
    // Step to the next hour that has a schedule, so playback never lands on an empty hour.
    const hrs = slots.map(parseHour);
    const next = (h) => { for (let i = 1; i <= 24; i++) { const c = (h + i) % 24; if (hrs.includes(c)) return c; } return (h + 1) % 24; };
    const t = setInterval(() => setHour((h) => next(h)), SPEEDS[speedIdx].ms);
    return () => clearInterval(t);
  }, [playing, speedIdx, slots]);

  const stepHour = (delta) => { setPlaying(false); setHour((h) => (h + delta + 24) % 24); };
  const applyPreset = (target) => { setPlaying(false); setHour(target); };
  const activeCount = hasSlot ? assignments.filter((x) => x.slot === slot && x.officer_id != null).length : 0;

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
            <div className="seg" role="group" aria-label="Dimension">
              <button type="button" className={!view3d ? "on" : ""} aria-pressed={!view3d} onClick={() => setView3d(false)}>2D</button>
              <button type="button" className={view3d ? "on" : ""} aria-pressed={view3d} onClick={() => setView3d(true)}>3D</button>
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
      <p className="slotsum" aria-live="polite">
        <b>{slot}</b> · {!hasSlot ? "no shift scheduled" : changedN > 0 ? <><span className="chg">{changedN}</span> of {rows.length} posts changed officer</> : hour === firstHour ? "first hour" : "no change from the hour before"}
        {" "}· average hazard <b>{avg.toFixed(2)}</b>{gaps > 0 && <> · <b style={{ color: "#dc2626" }}>{gaps} unstaffed</b></>}
        <span className="hint"> Blue ring = new officer this hour. Label = officer number. Click an officer to follow them.</span>
      </p>
      {sel && (
        <p className="selbar" aria-live="polite">
          <b>{officerNames[sel] || sel}</b>{" "}
          {(() => { const r = rows.find((x) => x.a.officer_id === sel); return r ? <>is at <b>{r.j.name}</b> at {slot} (hazard {r.a.hazard.toFixed(2)})</> : `is not posted at ${slot}`; })()}
          <button type="button" onClick={() => setSel(null)}>Show all</button>
        </p>
      )}
      {view3d ? (
        <Suspense fallback={<div className="livemap tall"><p className="hint" style={{ padding: 16 }}>Loading 3D map…</p></div>}>
          <RosterMap3D rows={rows} names={officerNames} sel={sel} onPick={pick} heat={heatOn ? pts : null} />
        </Suspense>
      ) : (
        <div ref={el} className="livemap tall" role="application" aria-label={`Roster map at ${slot}`} />
      )}
      <HeatBar metric="hazard" show={heatOn} onShow={setHeatOn} note="Colour = expected fog hazard at this hour (estimate between junctions)." />
    </div>
  );
}
