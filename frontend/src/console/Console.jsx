import MyShift from "./MyShift";
import { useCallback, useEffect, useState } from "react";
import { api, usingMock } from "../api";
import { BAND } from "../bands";
import AlertsPanel from "./AlertsPanel";
import HazardMap from "./HazardMap";
import RosterPanel from "./RosterPanel";
import IndiaMap from "./IndiaMap";

export default function Console() {
  const [tab, setTab] = useState("map");
  const [junctions, setJunctions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [pending, setPending] = useState(0);
  const [err, setErr] = useState("");
  const [updated, setUpdated] = useState(null);
  const load = useCallback(() => api.junctions().then((j) => { setJunctions(j); setUpdated(new Date()); setErr(""); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const worst = [...junctions].sort((a, b) => b.hazard - a.hazard)[0];
  const provKey = usingMock ? "simulated" : junctions[0]?.provenance === "live" ? "live" : junctions[0]?.provenance === "estimate" ? "estimated" : junctions[0]?.provenance ? "simulated" : null;
  const provLabel = provKey === "live" ? "LIVE" : provKey === "estimated" ? "ESTIMATED" : provKey === "simulated" ? "SAMPLE" : null;
  const tabs = [["map", "Hazard map"], ["roster", "Roster"], ["shift", "My shift"], ["india", "India"], ["alerts", `Alerts${pending ? ` (${pending})` : ""}`]];
  return (
    <div className="console">
      <nav className="tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </nav>
      {tab !== "india" && <div className="kpis">
        <Kpi label="Junctions in fog" value={junctions.filter((j) => j.band !== "none").length} of={junctions.length} />
        <Kpi label="Worst junction" value={worst ? worst.name : "-"} small color={worst && BAND[worst.band].color} />
        <Kpi label="Live rider reports" value={junctions.reduce((n, j) => n + j.reports, 0)} />
        <Kpi label="Alerts waiting" value={pending} hot={pending > 0} />
        <Kpi label="Updated" value={updated ? updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "-"} small badge={provLabel && <span className={`prov-badge ${provKey}`}>{provLabel}</span>} />
      </div>}
      {err && <div className="error" role="alert">{err}</div>}
      {tab === "map" && <HazardMap junctions={junctions} selected={selected} onSelect={setSelected} updated={updated} />}
      <div hidden={tab !== "roster"}><RosterPanel junctions={junctions} active={tab === "roster"} /></div>
      {tab === "shift" && <MyShift active />}
      {tab === "india" && <IndiaMap />}
      <div hidden={tab !== "alerts"}><AlertsPanel junctions={junctions} onChange={setPending} /></div>
      <p className="privacy">The control room sees junction-level aggregates only, never rider IDs or trails.</p>
    </div>
  );
}

function Kpi({ label, value, of, small, hot, color, badge }) {
  return (
    <div className={`kpi ${hot ? "hot" : ""}`}>
      <span>{label} {badge}</span>
      <b className={small ? "s" : ""} style={color ? { color } : undefined}>{value}{of != null && <em> / {of}</em>}</b>
    </div>
  );
}
