import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, usingMock } from "../api";
import { BAND } from "../bands";
import { debounce, summaryLine, topRanked } from "./zones";
import HeatBar from "./HeatBar";
import { syncLeafletHeat } from "./heatLayer";

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ago = (s) => (s == null ? "none" : s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`);
const bandOf = (j) => BAND[j.band] || BAND.none;

export default function IndiaMap() {
  if (usingMock) return <p className="hint">This tab needs the backend API.</p>;
  return <IndiaMapLive />;
}

function IndiaMapLive() {
  const el = useRef(null), map = useRef(null), layer = useRef(null), req = useRef(0), onSelRef = useRef(null);
  const [cities, setCities] = useState([]);
  const [city, setCity] = useState("bengaluru");
  const [data, setData] = useState({ zoom: 5, count: 0, truncated: false, junctions: [] });
  const [sel, setSel] = useState(null);
  const [err, setErr] = useState("");
  const [heatOn, setHeatOn] = useState(true);
  const heatRef = useRef(null);
  onSelRef.current = setSel;

  useEffect(() => {
    api.zonesCities().then(setCities).catch((e) => setErr(e.status === 404 ? "Zone data is not available on this server yet." : e.message));
  }, []);

  useEffect(() => {
    const m = L.map(el.current).setView([12.9716, 77.5946], 11);
    map.current = m;
    L.tileLayer(TILES, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    const fetchView = debounce(async () => {
      const mine = ++req.current;
      const bb = m.getBounds(), zoom = m.getZoom();
      try {
        const r = await api.zonesJunctions({ south: bb.getSouth(), west: bb.getWest(), north: bb.getNorth(), east: bb.getEast() }, zoom);
        if (mine !== req.current) return;           // stale response
        setErr(""); setData({ ...r, zoom: r.zoom ?? zoom });
      } catch (e) {
        if (mine === req.current) setErr(e.status === 404 ? "Zone data is not available on this server yet." : e.message);
      }
    }, 300);
    m.on("moveend", fetchView);
    fetchView();
    return () => { fetchView.cancel(); req.current++; m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    syncLeafletHeat(map.current, heatRef, data.junctions.map((j) => ({ lat: j.lat, lng: j.lng, v: j.hazard })), "hazard", heatOn, 200);
  }, [data, heatOn]);

  useEffect(() => {
    if (!layer.current) return;
    layer.current.clearLayers();
    for (const j of data.junctions) {
      const c = bandOf(j).color, on = sel?.id === j.id;
      L.circle([j.lat, j.lng], { radius: 400 + j.hazard * 1500, color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.18 }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], { radius: on ? 9 : 6, color: on ? "#1d4ed8" : "#ffffff", weight: 2, fillColor: c, fillOpacity: 1 })
        .bindTooltip(`${j.name}: ${bandOf(j).label}`, { direction: "top", offset: [0, -6] })
        .on("click", () => onSelRef.current(j)).addTo(layer.current);
    }
  }, [data, sel]);

  function pickCity(id) {
    setCity(id);
    const c = cities.find((x) => x.id === id);
    if (c && map.current) map.current.flyTo([c.lat, c.lng], 11);
  }

  const ranked = topRanked(data.junctions, 12);
  const isLive = data.junctions.some((j) => j.provenance === "live");
  return (
    <div className="mapgrid">
      <div className="panel ranklist">
        <h3>Highest hazard in view</h3>
        {!ranked.length && <p className="hint">No junctions in view. Zoom in or pick a zone.</p>}
        {ranked.map((j) => (
          <button key={j.id} className={`rank ${sel?.id === j.id ? "on" : ""}`} onClick={() => setSel(j)}>
            <span className="dot" style={{ background: bandOf(j).color }} />
            <span className="rname"><b>{j.name}</b><small>{bandOf(j).label} · {j.city}</small></span>
            <span className="hbar" aria-label={`hazard ${j.hazard.toFixed(2)}`}><i style={{ width: `${j.hazard * 100}%`, background: bandOf(j).color }} /></span>
            <span className="hnum">{j.hazard.toFixed(2)}</span>
          </button>
        ))}
      </div>
      <div className="panel mapcol">
        <div className="inline">
          <label>Zone
            <select value={city} onChange={(e) => pickCity(e.target.value)} aria-label="Zone">
              <option value="">All India</option>
              {cities.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.state}</option>)}
            </select>
          </label>
          <span className="pill" style={{ background: isLive ? "#dcfce7" : "#dbeafe", color: isLive ? "#14532d" : "#0b1f3a", border: `1px solid ${isLive ? "#86efac" : "#93c5fd"}` }}>
            {isLive ? "Live weather (Open-Meteo)" : "Simulated data"}
          </span>
        </div>
        {err && <div className="error" role="alert">{err}</div>}
        <div ref={el} className="livemap" role="application" aria-label="Map of India with junction fog levels" />
        <p className="hint" aria-live="polite">{summaryLine(data.count ?? data.junctions.length, data.zoom)}{data.truncated && " · Too many to show: zoom in"}</p>
        <HeatBar metric="hazard" show={heatOn} onShow={setHeatOn} note="Colour = fog hazard (estimate between junctions)." />
        <div className="legend">{Object.entries(BAND).map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.label}</span>)}</div>
        {sel && (
          <div className="detail">
            <div><h3>{sel.name}</h3><span className="pill" style={{ background: bandOf(sel).color }}>{bandOf(sel).label}</span></div>
            <dl>
              <dt>City</dt><dd>{sel.city}</dd>
              <dt>Hazard</dt><dd>{sel.hazard.toFixed(2)}</dd>
              <dt>Rider reports</dt><dd>{sel.reports ?? 0} (oldest {ago(sel.oldest_report_s)})</dd>
              <dt>Station</dt><dd>{sel.station_km != null ? `${sel.station_km} km away` : "none"}</dd>
              <dt>Data</dt><dd>{sel.provenance === "live" ? "Live (Open-Meteo)" : "Simulated"}</dd>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}
