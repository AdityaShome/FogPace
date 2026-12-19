import { lazy, Suspense, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BAND } from "../bands";
import { api, usingMock } from "../api";
import { PRIVACY_NOTE, riderTip } from "../live";
import { METRICS, cssGradient, heatImage } from "./heat";

const Map3D = lazy(() => import("./Map3D"));

const ago = (s) => (s == null ? "none" : s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`);
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const LEGEND_TIERS = [
  { color: BAND.none.color, text: "Green – Low / Clear hazard (No fog, Shallow)" },
  { color: BAND.dense.color, text: "Orange – Moderate hazard (Moderate, Dense)" },
  { color: BAND.very_dense.color, text: "Red – High / Severe hazard (Very dense)" },
];

function provenanceInfo(provenance) {
  if (usingMock || provenance === "simulated") return { cls: "simulated", label: "SIMULATED" };
  if (provenance === "estimate") return { cls: "estimated", label: "ESTIMATED" };
  if (provenance === "live") return { cls: "live", label: "LIVE" };
  return { cls: "simulated", label: "SIMULATED" };
}

function formatUpdated(ts) {
  if (!ts) return "—";
  const d = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// Real map (Leaflet + OpenStreetMap data). Each junction is a dot coloured by fog band,
// with a soft circle around it that grows with hazard.
function LiveMap({ junctions, selectedId, onSelect, riders = [], metric = "hazard", showHeat = false }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), fitted = useRef(false), rl = useRef(null), heat = useRef(null);

  useEffect(() => {
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([12.9716, 77.5946], 11);
    L.tileLayer(TILES, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    rl.current = L.layerGroup().addTo(map.current);
    return () => { map.current.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    if (heat.current) { heat.current.remove(); heat.current = null; }
    const img = showHeat ? heatImage(junctions, metric) : null;
    if (img) {
      const { south, north, west, east } = img.bounds;
      heat.current = L.imageOverlay(img.url, [[south, west], [north, east]], { opacity: 0.9, interactive: false }).addTo(map.current);
      heat.current.bringToBack();
    }
  }, [junctions, metric, showHeat]);

  useEffect(() => {
    if (!map.current) return;
    layer.current.clearLayers();
    for (const j of junctions) {
      const c = BAND[j.band].color, on = j.id === selectedId;
      L.circle([j.lat, j.lng], {
        radius: 500 + j.hazard * 1800,
        color: on ? "#1d4ed8" : c,
        weight: on ? 2 : 1,
        opacity: on ? 0.85 : 0.5,
        fillColor: c,
        fillOpacity: on ? 0.28 : 0.18,
      }).addTo(layer.current);
      L.circleMarker([j.lat, j.lng], {
        radius: on ? 12 : 8,
        color: on ? "#1d4ed8" : "#ffffff",
        weight: on ? 4 : 3,
        fillColor: c,
        fillOpacity: 1,
      })
        .bindTooltip(`${j.name}: ${BAND[j.band].label} (${j.hazard.toFixed(2)})`, { direction: "top", offset: [0, -8] })
        .on("click", () => onSelect(j.id))
        .addTo(layer.current);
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
      L.circleMarker([r.lat, r.lng], {
        radius: 4,
        color: "#1d4ed8",
        weight: 2,
        fillColor: "#1d4ed8",
        fillOpacity: r.simulated ? 0 : 0.9,
      })
        .bindTooltip(riderTip(r), { direction: "top" })
        .addTo(rl.current);
    }
  }, [riders]);

  return <div ref={el} className="livemap" role="application" aria-label="Map of junctions coloured by fog level" />;
}

export default function HazardMap({ junctions, selected, onSelect, updated }) {
  const [showRiders, setShowRiders] = useState(false);
  const [riders, setRiders] = useState([]);
  const [view3d, setView3d] = useState(false);
  const [metric, setMetric] = useState("hazard");
  const [showHeat, setShowHeat] = useState(true);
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
  const sel = selected ? junctions.find((j) => j.id === selected) : null;
  const mapProv = provenanceInfo(junctions[0]?.provenance);
  const selProv = sel ? provenanceInfo(sel.provenance) : null;

  return (
    <div className="mapgrid">
      <div className="panel ranklist">
        <div className="row" style={{ marginBottom: 4 }}>
          <h3 style={{ margin: 0 }}>Highest hazard first</h3>
          <span className={`prov-badge ${mapProv.cls}`}>{mapProv.label}</span>
        </div>
        {ranked.map((j) => (
          <button
            key={j.id}
            className={`rank ${sel?.id === j.id ? "on" : ""}`}
            aria-pressed={sel?.id === j.id}
            onClick={() => onSelect(sel?.id === j.id ? null : j.id)}
          >
            <span className="dot" style={{ background: BAND[j.band].color }} />
            <span className="rname">
              <b>{j.name}</b>
              <small>{BAND[j.band].label} · {j.reports} report{j.reports === 1 ? "" : "s"}</small>
            </span>
            <span className="hbar" aria-label={`hazard ${j.hazard.toFixed(2)}`}>
              <i style={{ width: `${j.hazard * 100}%`, background: BAND[j.band].color }} />
            </span>
            <span className="hnum">{j.hazard.toFixed(2)}</span>
          </button>
        ))}
      </div>

      <div className="panel mapcol">
        <div className="row" style={{ padding: "12px 16px 4px" }}>
          <label className="share">
            <input type="checkbox" checked={showRiders} onChange={(e) => setShowRiders(e.target.checked)} /> Show live riders
            {showRiders && (
              <b>
                {" "}· {riders.length} shown ({riders.filter((r) => !r.simulated).length} real, {riders.filter((r) => r.simulated).length} simulated)
              </b>
            )}
          </label>
          <span className={`prov-badge ${mapProv.cls}`}>{mapProv.label}</span>
        </div>
        <p className="hint">{PRIVACY_NOTE}</p>
        <div className="maptools" role="group" aria-label="Map view">
          <div className="seg" role="group" aria-label="Layer">
            {Object.entries(METRICS).map(([k, m]) => (
              <button key={k} type="button" className={metric === k ? "on" : ""} aria-pressed={metric === k} onClick={() => setMetric(k)}>{m.label}</button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Dimension">
            <button type="button" className={!view3d ? "on" : ""} aria-pressed={!view3d} onClick={() => setView3d(false)}>2D</button>
            <button type="button" className={view3d ? "on" : ""} aria-pressed={view3d} onClick={() => setView3d(true)}>3D</button>
          </div>
          <label className="share"><input type="checkbox" checked={showHeat} onChange={(e) => setShowHeat(e.target.checked)} /> Colour gradient</label>
        </div>
        {view3d ? (
          <Suspense fallback={<div className="livemap"><p className="hint" style={{ padding: 16 }}>Loading 3D map…</p></div>}>
            <Map3D junctions={junctions} metric={metric} showHeat={showHeat} selectedId={sel?.id} onSelect={onSelect} riders={riders} />
          </Suspense>
        ) : (
          <LiveMap junctions={junctions} selectedId={sel?.id} onSelect={onSelect} riders={riders} metric={metric} showHeat={showHeat} />
        )}
        <div className="scale" aria-label={`${METRICS[metric].label} colour scale`}>
          <span>{METRICS[metric].min === 0 ? "Low" : `${METRICS[metric].min}`}</span>
          <i style={{ background: cssGradient(metric) }} />
          <span>{metric === "pm25" ? `${METRICS[metric].max}+ µg/m³ (high)` : "High"}</span>
          <small>{view3d ? "Column height = same value. " : ""}Colours between points are an estimate.</small>
        </div>
        <div className="legend" aria-label="Hazard severity legend">
          {LEGEND_TIERS.map((t) => (
            <span key={t.text}>
              <i style={{ background: t.color }} />
              {t.text}
            </span>
          ))}
        </div>

        {sel ? (
          <div className="detail" role="region" aria-label={`Details for ${sel.name}`}>
            <div className="detail-head">
              <div>
                <h3>{sel.name}</h3>
                <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}>
                  <span className="pill" style={{ background: BAND[sel.band].color }}>{BAND[sel.band].label}</span>
                  <span className={`prov-badge ${selProv.cls}`}>{selProv.label}</span>
                </div>
              </div>
              <button type="button" className="detail-close" onClick={() => onSelect(null)} aria-label="Close junction details">
                Close
              </button>
            </div>
            <dl style={{ gridColumn: "1 / -1" }}>
              <dt>Hazard severity</dt><dd>{BAND[sel.band].label}</dd>
              <dt>Hazard score</dt><dd>{sel.hazard.toFixed(2)}</dd>
              {sel.pm25 != null && <><dt>PM2.5</dt><dd>{Math.round(sel.pm25)} µg/m³</dd></>}
              <dt>Rider reports</dt><dd>{sel.reports} (oldest {ago(sel.oldest_report_s)})</dd>
              {sel.label && <><dt>Visibility</dt><dd>{sel.label.replace("_", "/")}</dd></>}
              <dt>Last updated</dt><dd>{formatUpdated(sel.updated_at || updated)}</dd>
              <dt>Data source</dt>
              <dd>
                {selProv.label}
                {sel.station_km != null ? ` · station ${sel.station_km} km away` : ""}
              </dd>
            </dl>
          </div>
        ) : (
          <p className="hint" style={{ padding: "10px 16px", margin: 0, borderTop: "1px solid var(--line)" }}>
            Click any junction marker on the map or in the list to view details.
          </p>
        )}
      </div>
    </div>
  );
}
