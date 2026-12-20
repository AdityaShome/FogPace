import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ARROW, chartPath, pushReading, trend } from "./readings";

const POLL_MS = 4000;
const LOG_ROWS = 12;
const SERIES = [
  { key: "fog_pct", label: "Fog", unit: "%", color: "#475569", show: (v) => `${Math.round(v)}%` },
  { key: "aqi", label: "AQI", unit: "", color: "#ea580c", show: (v) => `${Math.round(v)}` },
  { key: "pm25", label: "Pollution (PM2.5)", unit: "µg/m³", color: "#7c3aed", show: (v) => `${v.toFixed(0)} µg/m³` },
];
const clock = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const WORD = { rising: "rising", falling: "falling", steady: "steady" };
const TONE = { rising: "#dc2626", falling: "#16a34a", steady: "#64748b" };   // more fog or smog = worse

function Graph({ s, history }) {
  const vals = history.map((r) => r[s.key]);
  const c = chartPath(vals, 600, 64);
  const t = trend(vals);
  const last = [...vals].reverse().find((v) => v != null);
  return (
    <div className="lr-graph">
      <div className="lr-ghead">
        <b style={{ color: s.color }}>{s.label}</b>
        <span>{last == null ? "no data" : s.show(last)}</span>
        {t && <span className="lr-trend" style={{ color: TONE[t] }} title={WORD[t]}>{ARROW[t]} {WORD[t]}</span>}
      </div>
      {c ? (
        <svg viewBox="0 0 600 64" preserveAspectRatio="none" role="img" aria-label={`${s.label} over the last ${history.length} readings`}>
          <path d={c.area} fill={s.color} opacity="0.12" />
          <path d={c.line} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
          <circle cx={c.last[0]} cy={c.last[1]} r="4" fill={s.color} />
          <text x="4" y="10" className="lr-ax">{s.show(c.max)}</text>
          <text x="4" y="62" className="lr-ax">{s.show(c.min)}</text>
        </svg>
      ) : <p className="hint">{history.length < 2 ? "Waiting for more readings…" : "No data for this reading here."}</p>}
    </div>
  );
}

// History log (newest on top) with live graphs below. A new reading comes in every few seconds.
export default function LiveReadings({ pos }) {
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState("");
  const posRef = useRef(pos);
  useEffect(() => { posRef.current = pos; });

  useEffect(() => {
    let on = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const r = await api.readings({ lat: posRef.current.lat, lng: posRef.current.lng });
        if (on) { setHistory((h) => pushReading(h, r)); setErr(""); }
      } catch (e) { if (on) setErr(e.message); }
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, []);

  const rows = [...history].reverse().slice(0, LOG_ROWS);
  const latest = history[history.length - 1];
  const sim = latest?.simulated;
  return (
    <section className="card live-readings" aria-label="Live readings">
      <div className="section-head">
        <h2>Live readings</h2>
        <span className="prov">{latest ? (sim ? "Sample" : latest.provenance === "live" ? "Live" : "Estimate") : "Loading…"}</span>
      </div>
      {err && <p className="error">{err}</p>}
      {latest && <p className="meta" style={{ marginTop: 0 }}>Nearest junction: <b>{latest.junction}</b> · a new reading every {POLL_MS / 1000} s{sim ? " (sample values)" : ""}{latest.pm25_source ? ` · PM2.5 from ${latest.pm25_source}` : ""}</p>}
      <div className="lr-log" role="log" aria-live="off">
        <table>
          <thead><tr><th>Time</th><th>Fog</th><th>Visibility</th><th>PM2.5</th><th>AQI</th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const p = rows[i + 1];
              const dir = (k) => (p && r[k] != null && p[k] != null && r[k] !== p[k] ? (r[k] > p[k] ? "up" : "down") : "");
              return (
                <tr key={r.ts} className={i === 0 ? "lr-new" : ""}>
                  <td>{clock(r.ts)}</td>
                  <td className={dir("fog_pct")}>{Math.round(r.fog_pct)}%</td>
                  <td>{r.visibility_m == null ? "—" : `${r.visibility_m} m`}</td>
                  <td className={dir("pm25")}>{r.pm25 == null ? "—" : r.pm25.toFixed(0)}</td>
                  <td className={dir("aqi")}>{r.aqi == null ? "—" : <>{r.aqi} <small>{r.aqi_label}</small></>}</td>
                </tr>
              );
            })}
            {!rows.length && !err && <tr><td colSpan="5" className="hint">Waiting for the first reading…</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="lr-graphs">{SERIES.map((s) => <Graph key={s.key} s={s} history={history} />)}</div>
    </section>
  );
}
