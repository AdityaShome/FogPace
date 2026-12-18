import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BAND, PROV } from "../bands";
import { api } from "../api";
import { PRIVACY_NOTE, riderTip } from "../live";

const ago = (s) => (s == null ? "none" : s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`);
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

// Real map (Leaflet + OpenStreetMap data). Each junction is a dot coloured by fog band,
// with a soft circle around it that grows with hazard.
function LiveMap({ junctions, selectedId, onSelect, riders = [] }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), fitted = useRef(false), rl = useRef(null);

  useEffect(() => {
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([12.9716, 77.5946], 11);
    L.tileLayer(TILES, { maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    rl.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    for (const j of junctions) {
      const c = BAND[j.band].color, on = j.id === selectedId;
      L.circle([j.lat, j.lng], { radius: 500 + j.hazard * 1800, color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.18 }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], { radius: on ? 11 : 8, color: on ? "#fff" : "#0b1118", weight: 3, fillColor: c, fillOpacity: 1 })
        .bindTooltip(`${j.name}: ${BAND[j.band].label}`, { direction: "top", offset: [0, -8] })
        .on("click", () => onSelect(j.id)).addTo(layer.current);
    }
    if (!fitted.current && junctions.length) {
      map.current.fitBounds(L.latLngBounds(junctions.map((j) => [j.lat, j.lng])), { padding: [50, 50] });
      fitted.current = true;
    }
  }, [junctions, selectedId, onSelect]);

  useEffect(() => {
    if (!map.current) return;
    rl.current.clearLayers();
    for (const r of riders) {
      L.circleMarker([r.lat, r.lng], { radius: 4, color: "#3b9eff", weight: 2, fillColor: "#3b9eff", fillOpacity: r.simulated ? 0 : 0.9 })
        .bindTooltip(riderTip(r), { direction: "top" }).addTo(rl.current);
    }
  }, [riders]);

  return <div ref={el} className="livemap" role="application" aria-label="Map of junctions coloured by fog level" />;
}

export default function HazardMap({ junctions, selected, onSelect }) {
  const [showRiders, setShowRiders] = useState(false);
  const [riders, setRiders] = useState([]);
  useEffect(() => {
    if (!showRiders) { setRiders([]); return; }
    let on = true;
    const tick = () => api.liveRidersPolice().then((r) => on && setRiders(r.riders)).catch(() => {});
    tick();
    const t = setInterval(tick, 5000);
    return () => { on = false; clearInterval(t); };
  }, [showRiders]);
  if (!junctions.length) return <p className="hint">Loading junctions…</p>;
  const ranked = [...junctions].sort((a, b) => b.hazard - a.hazard);
  const sel = junctions.find((j) => j.id === selected) || ranked[0];

  return (
    <div className="mapgrid">
      <div className="panel ranklist">
        <h3>Highest hazard first</h3>
        {ranked.map((j) => (
          <button key={j.id} className={`rank ${sel.id === j.id ? "on" : ""}`} onClick={() => onSelect(j.id)}>
            <span className="dot" style={{ background: BAND[j.band].color }} />
            <span className="rname"><b>{j.name}</b><small>{BAND[j.band].label} · {j.reports} report{j.reports === 1 ? "" : "s"}</small></span>
            <span className="hbar" aria-label={`hazard ${j.hazard.toFixed(2)}`}><i style={{ width: `${j.hazard * 100}%`, background: BAND[j.band].color }} /></span>
            <span className="hnum">{j.hazard.toFixed(2)}</span>
          </button>
        ))}
      </div>

      <div className="panel mapcol">
        <label className="share"><input type="checkbox" checked={showRiders} onChange={(e) => setShowRiders(e.target.checked)} /> Show live riders{showRiders && <b> · {riders.length} shown ({riders.filter((r) => !r.simulated).length} real, {riders.filter((r) => r.simulated).length} simulated)</b>}</label>
        <p className="hint">{PRIVACY_NOTE}</p>
        <LiveMap junctions={junctions} selectedId={sel.id} onSelect={onSelect} riders={riders} />
        <div className="legend">{Object.entries(BAND).map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.label}</span>)}</div>
        <div className="detail">
          <div><h3>{sel.name}</h3><span className="pill" style={{ background: BAND[sel.band].color }}>{BAND[sel.band].label}</span></div>
          <dl>
            <dt>Type</dt><dd>{sel.label.replace("_", "/")}</dd>
            <dt>Hazard</dt><dd>{sel.hazard.toFixed(2)}</dd>
            <dt>Rider reports</dt><dd>{sel.reports} (oldest {ago(sel.oldest_report_s)})</dd>
            <dt>Station</dt><dd>{sel.station_km != null ? `${sel.station_km} km away` : "none"}</dd>
            <dt>Data</dt><dd>{PROV[sel.provenance]}</dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
