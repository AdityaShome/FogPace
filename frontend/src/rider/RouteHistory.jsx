import { useMemo } from "react";
import { chartPath } from "./readings";
import { LOOP, placesPassed, routeStats } from "./rideSim";

const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// Past route since the session started: distance, time, speed over time, and the places passed.
export default function RouteHistory({ trail, demo, onDemo, loginAt, junctions }) {
  const stats = useMemo(() => routeStats(trail), [trail]);
  const places = useMemo(() => placesPassed(trail, junctions.length ? junctions.map((j) => ({ name: j.name, lat: j.lat, lng: j.lng })) : LOOP), [trail, junctions]);
  const chart = useMemo(() => chartPath(trail.filter((_, i) => i % 3 === 0).map((p) => p.speed_kmh), 600, 64), [trail]);
  const since = trail.findIndex((p) => p.ts >= loginAt);
  const sinceLogin = since < 0 ? [] : trail.slice(since);
  return (
    <section className="card route-history" aria-label="My route">
      <div className="section-head">
        <h2>My route</h2>
        <span className="prov">{demo ? "Sample ride" : "From GPS"}</span>
      </div>
      <label className="toggle-row">
        <input type="checkbox" checked={demo} onChange={(e) => onDemo(e.target.checked)} />
        <span>Sample ride: a route that keeps moving (no need to travel)</span>
      </label>
      {trail.length < 2 ? <p className="hint">No route yet. Your route appears here as you move.</p> : (
        <>
          <div className="rh-stats">
            <div><b>{stats.km.toFixed(1)}</b><small>km</small></div>
            <div><b>{Math.round(stats.minutes)}</b><small>min</small></div>
            <div><b>{Math.round(stats.avgKmh)}</b><small>avg km/h</small></div>
            <div><b>{stats.stops}</b><small>stops</small></div>
          </div>
          {chart && (
            <div className="lr-graph">
              <div className="lr-ghead"><b style={{ color: "#2563eb" }}>Speed</b><span>{Math.round(trail.at(-1).speed_kmh)} km/h now · max {Math.round(stats.maxKmh)}</span></div>
              <svg viewBox="0 0 600 64" preserveAspectRatio="none" role="img" aria-label="Speed over the route">
                <path d={chart.area} fill="#2563eb" opacity="0.12" /><path d={chart.line} fill="none" stroke="#2563eb" strokeWidth="2" strokeLinejoin="round" />
              </svg>
            </div>
          )}
          <h3 className="rh-h">Places passed</h3>
          <ol className="rh-places">
            {places.slice(-8).reverse().map((p) => <li key={p.name + p.ts}><span>{clock(p.ts)}</span> {p.name}</li>)}
            {!places.length && <li className="hint">No junctions passed yet.</li>}
          </ol>
          <p className="meta">Route since you logged in: {sinceLogin.length ? `${sinceLogin.length} points` : "just started"}. Positions stay on this device.</p>
        </>
      )}
    </section>
  );
}
