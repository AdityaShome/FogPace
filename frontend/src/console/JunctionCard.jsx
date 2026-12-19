import { useEffect, useState } from "react";
import { api } from "../api";
import { BAND, PROV } from "../bands";
import { cssColor } from "./heat";

const VIS = { clear: "Clear", lt200: "Under 200 m", lt50: "Under 50 m" };
const ago = (s) => (s < 90 ? "just now" : `${Math.round(s / 60)} min ago`);
const hh = (h) => `${String(h).padStart(2, "0")}:00`;

function Forecast({ rows }) {
  const w = 34, H = 64;
  return (
    <svg className="fc" viewBox={`0 0 ${rows.length * w} ${H + 18}`} role="img" aria-label="Hazard for the next hours">
      {rows.map((r, i) => {
        const h = Math.max(3, r.hazard * H);
        return (
          <g key={r.hour} transform={`translate(${i * w},0)`}>
            <rect x="5" y={H - h} width={w - 10} height={h} rx="3" fill={cssColor("hazard", r.hazard)} />
            <text x={w / 2} y={H - h - 3} textAnchor="middle" className="fcv">{r.hazard.toFixed(2)}</text>
            <text x={w / 2} y={H + 13} textAnchor="middle" className="fct">{i === 0 ? "now" : hh(r.hour).slice(0, 2)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Parts({ parts }) {
  const items = [["Fog", parts.fog, "#64748b"], ["Smog", parts.smog, "#a16207"], ["Night", parts.night, "#4338ca"]];
  return (
    <div>
      <div className="parts" aria-label="Score parts">
        {items.map(([k, v, c]) => <i key={k} style={{ width: `${(v / (parts.total || 1)) * 100}%`, background: c }} title={`${k} ${v.toFixed(2)}`} />)}
      </div>
      <div className="partkey">{items.map(([k, v, c]) => <span key={k}><i style={{ background: c }} />{k} {v.toFixed(2)}</span>)}</div>
    </div>
  );
}

// Card shown after you click a junction. Same card for police and riders;
// riders get no officers and no station details.
export default function JunctionCard({ id, role = "police", onClose }) {
  const [d, setD] = useState(null), [err, setErr] = useState("");
  useEffect(() => {
    let on = true;
    const load = () => (role === "police" ? api.junctionDetail(id) : api.riderJunctionDetail(id))
      .then((x) => { if (on) { setD(x); setErr(""); } }).catch((e) => on && setErr(e.message));
    load();
    const t = setInterval(load, 30000);
    return () => { on = false; clearInterval(t); };
  }, [id, role]);

  if (err) return <div className="jcard"><p className="hint">{err}</p></div>;
  if (!d || d.id !== id) return <div className="jcard"><p className="hint">Loading…</p></div>;
  const b = BAND[d.band], pace = d.safe_pace;
  const prov = PROV[d.provenance] || d.provenance;
  return (
    <div className="jcard" role="region" aria-label={`Details for ${d.name}`}>
      <div className="jhead">
        <div>
          <h3>{d.name}</h3>
          <span className="pill" style={{ background: b.color }}>{b.label}</span>{" "}
          <span className="prov-badge simulated">{prov}</span>
        </div>
        <button type="button" className="detail-close" onClick={onClose} aria-label="Close details">Close</button>
      </div>
      <p className="why">{d.why}</p>

      <div className="jgrid">
        <section>
          <h4>Next {d.forecast.length - 1} hours</h4>
          <Forecast rows={d.forecast} />
          <small className="hint">Estimate from current fog and the usual night pattern.</small>
        </section>
        <section>
          <h4>{role === "police" ? "Why this score" : "Riding here"}</h4>
          {role === "police" && d.parts && <Parts parts={d.parts} />}
          <p className="pace">
            {pace.hold ? <b>Hold if you can do so safely.</b> : pace.max_kmh ? <>Safe pace <b>{pace.max_kmh} km/h</b> or less.</> : "No speed limit advice."}
            {d.pm25 != null && <> Air: PM2.5 <b>{Math.round(d.pm25)}</b>.</>}
          </p>
        </section>
        <section>
          <h4>Rider reports ({d.reports.total})</h4>
          {d.reports.total === 0 ? <p className="hint">None in the last 15 minutes.</p> : (
            <>
              <div className="chips">{Object.entries(d.reports.by_class).map(([k, n]) => <span key={k}>{VIS[k] || k} · {n}</span>)}</div>
              <ul className="recent">{d.reports.recent.map((r, i) => <li key={i}>{VIS[r.vis_class] || r.vis_class}, {ago(r.age_s)}</li>)}</ul>
            </>
          )}
        </section>
        {role === "police" && (
          <section>
            <h4>Officers posted here</h4>
            {!d.posted?.length ? <p className="hint">No roster yet. Make one in the Roster tab.</p> : (
              <ul className="recent">
                {d.posted.map((p) => (
                  <li key={p.slot}>{p.slot} · {p.officer_id ? <><b>{p.name || p.officer_id}</b>{p.fitness != null && ` (fit ${p.fitness.toFixed(2)})`}</> : <b style={{ color: "#dc2626" }}>UNSTAFFED</b>}</li>
                ))}
              </ul>
            )}
            {d.station && <small className="hint">Station {d.station.id}, {d.station.km} km away: visibility {Math.round(d.station.vis_m)} m, humidity {Math.round(d.station.rh)}%, read {ago(d.station.age_s)}.</small>}
          </section>
        )}
      </div>
    </div>
  );
}
