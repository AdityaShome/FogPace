import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import HeatBar from "./HeatBar";
import { syncLeafletHeat } from "./heatLayer";

const colorOf = (h) => (h >= 0.8 ? "#dc2626" : h >= 0.6 ? "#ea580c" : h >= 0.4 ? "#d97706" : h >= 0.2 ? "#65a30d" : "#16a34a");
const RosterMap3D = lazy(() => import("./RosterMap3D"));
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

// Roster on a map, one hourly timestamp at a time: each junction shows the officer
// posted there and the hazard expected at that hour. Step with the chips or press Play.
export default function RosterMap({ junctions, assignments, slots, officerNames, focusOfficer = null, active = true }) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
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
  const idx = Math.min(i, slots.length - 1);
  const slot = slots[idx];

  // Rows for this hour. "changed" = a different officer than the hour before.
  const rows = useMemo(() => {
    const prev = idx > 0 ? slots[idx - 1] : null;
    return junctions.flatMap((j) => {
      const a = assignments.find((x) => x.slot === slot && x.junction_id === j.id);
      if (!a) return [];
      const p = prev && assignments.find((x) => x.slot === prev && x.junction_id === j.id);
      return [{ j, a, changed: !!p && p.officer_id !== a.officer_id }];
    });
  }, [junctions, assignments, slots, slot, idx]);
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
        <div className="seg" role="group" aria-label="Dimension">
          <button type="button" className={!view3d ? "on" : ""} aria-pressed={!view3d} onClick={() => setView3d(false)}>2D</button>
          <button type="button" className={view3d ? "on" : ""} aria-pressed={view3d} onClick={() => setView3d(true)}>3D</button>
        </div>
      </div>
      <p className="slotsum" aria-live="polite">
        <b>{slot}</b> · {changedN > 0 ? <><span className="chg">{changedN}</span> of {rows.length} posts changed officer</> : idx === 0 ? "first hour" : "no change from the hour before"}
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
