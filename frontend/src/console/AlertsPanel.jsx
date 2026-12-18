import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { BAND } from "../bands";

export default function AlertsPanel({ junctions, onChange }) {
  const [alerts, setAlerts] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api.alerts().then((a) => { setAlerts(a); onChange?.(a.filter((x) => x.status === "pending").length); }).catch((e) => setErr(e.message)), [onChange]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  const name = (id) => junctions.find((j) => j.id === id)?.name || id;

  async function decide(id, action) {
    try { await api.decide(id, action); load(); } catch (e) { setErr(e.message); load(); }
  }
  if (!alerts) return <p className="hint">Loading alerts…</p>;
  return (
    <div className="alerts">
      {err && <div className="error" role="alert">{err}</div>}
      {!alerts.length && <div className="panel empty"><b>No alerts</b><p className="hint">Dense fog confirmed by 2+ reports or a station will raise a swap suggestion here.</p></div>}
      {alerts.map((a) => (
        <article key={a.id} className={`alert ${a.status}`}>
          <div className="ahead"><span className="pill" style={{ background: BAND[a.band].color }}>{BAND[a.band].label}</span><strong>{name(a.junction_id)}</strong></div>
          <div className="swap"><span className="out">{a.swap.out}</span><span className="arrow" aria-label="replaced by">→</span><span className="in">{a.swap.in}</span><small>out / in</small></div>
          {a.status === "pending" ? (
            <div className="inline"><button className="primary" onClick={() => decide(a.id, "approve")}>Approve swap</button>
              <button onClick={() => decide(a.id, "dismiss")}>Dismiss</button></div>
          ) : <p className="meta">Decision logged: {a.status}</p>}
        </article>))}
    </div>
  );
}
