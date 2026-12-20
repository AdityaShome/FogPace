import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import RosterMap from "./RosterMap";
import { download, rosterToCsv, sameShare } from "./csv";

const WEIGHTS = [["age", "Age", 0.167], ["health", "Health", 0.333], ["skill", "Skill", 0.25], ["freshness", "Freshness", 0.25]];
const TIERS = ["standard", "sensitive", "restricted"];
const bandColor = (h) => (h >= 0.8 ? "#dc2626" : h >= 0.6 ? "#ea580c" : h >= 0.4 ? "#d97706" : h >= 0.2 ? "#65a30d" : "#16a34a");
const slotList = (start, n) => Array.from({ length: n }, (_, i) => `${String((start + i) % 24).padStart(2, "0")}:00`);

export default function RosterPanel({ junctions: bengaluru, active = true }) {
  const [officers, setOfficers] = useState([]);
  const [picked, setPicked] = useState(new Set());
  const [start, setStart] = useState(0);
  const [count, setCount] = useState(24);
  const [weights, setWeights] = useState(Object.fromEntries(WEIGHTS.map(([k, , d]) => [k, d])));
  const [tiers, setTiers] = useState({});
  const [ow, setOw] = useState({});                 // request-only per-officer overrides: {id: weights | null}
  const [open, setOpen] = useState(new Set());
  const [filter, setFilter] = useState("");
  const [res, setRes] = useState(null);
  const [prev, setPrev] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [newO, setNewO] = useState({ name: "", tier: "standard", skill: 0.75, age: 35, exposure_today: 0 });
  const seq = useRef(0);
  const hadRoster = useRef(false);
  const [city, setCity] = useState("bengaluru");      // "bengaluru" = the live data; any other city is simulated
  const [cities, setCities] = useState([]);
  const [cityJ, setCityJ] = useState([]);
  const junctions = city === "bengaluru" ? bengaluru : cityJ;

  useEffect(() => { api.zonesCities?.().then((c) => setCities(c.filter((x) => x.id !== "bengaluru").sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {}); }, []);
  useEffect(() => {
    if (city === "bengaluru") {
      if (hadRoster.current && picked.size) generate(false, "bengaluru");
      return;
    }
    let on = true;
    if (hadRoster.current) setBusy(true);
    api.zonesCityJunctions(city, start).then((j) => {
      if (!on) return;
      setCityJ(j);
      if (hadRoster.current && picked.size) generate(false, city);
    }).catch((e) => {
      if (!on) return;
      setErr(e.message);
      setBusy(false);
    });
    return () => { on = false; };
  }, [city, start]); // eslint-disable-line
  function pickCity(id) { setCity(id); setRes(null); setPrev(null); setErr(""); if (id === "bengaluru") setCityJ([]); }

  // Load the officer list when the tab opens. Officers who signed up since last time (My shift) are added and ticked;
  // ticks you changed are kept.
  const knownIds = useRef(new Set());
  useEffect(() => {
    if (!active) return;
    api.officers().then((o) => {
      setOfficers(o);
      const fresh = o.map((x) => x.id).filter((id) => !knownIds.current.has(id));
      fresh.forEach((id) => knownIds.current.add(id));
      setPicked((prev) => new Set([...prev, ...fresh]));
    }).catch((e) => setErr(e.message));
  }, [active]);
  const oName = useMemo(() => Object.fromEntries(officers.map((o) => [o.id, o.name])), [officers]);
  const jName = useMemo(() => Object.fromEntries(junctions.map((j) => [j.id, j.name])), [junctions]);
  const slots = slotList(start, count);

  async function generate(keepPrev, targetCity = city, officerIds = null) {
    hadRoster.current = true;
    const mine = ++seq.current;
    setBusy(true); setErr("");
    try {
      const overrides = Object.fromEntries(Object.entries(tiers).filter(([id, t]) => t !== officers.find((o) => o.id === id)?.tier));
      const r = await api.roster({ slots, officer_ids: officerIds || [...picked], weights, tier_overrides: overrides, ...(targetCity !== "bengaluru" ? { city: targetCity } : {}), ...(Object.keys(ow).length ? { officer_weights: ow } : {}) });
      if (mine !== seq.current) return;                 // a newer request superseded this one
      if (keepPrev && res?.feasible) setPrev(res.assignments); else setPrev(null);
      setRes(r);
    } catch (e) { if (mine === seq.current) setErr(e.message); }
    finally { if (mine === seq.current) setBusy(false); }
  }

  async function addNewOfficer(e) {
    e.preventDefault();
    if (!newO.name.trim()) return;
    setErr("");
    try {
      const created = await api.addOfficer({ ...newO, name: newO.name.trim() });
      setOfficers((l) => [...l, created]);
      const nextPicked = new Set([...picked, created.id]);
      setPicked(nextPicked);
      setNewO({ name: "", tier: "standard", skill: 0.75, age: 35, exposure_today: 0 });
      setShowAdd(false);
      if (hadRoster.current) generate(true, city, [...nextPicked]);
    } catch (x) { setErr(x.message); }
  }

  // What-if: re-run shortly after a weight or tier change, once a roster exists.
  const first = useRef(true);
  useEffect(() => {
    if (first.current || !res) { first.current = false; return; }
    const t = setTimeout(() => generate(true), 350);
    return () => clearTimeout(t);
  }, [weights, tiers, ow]); // eslint-disable-line

  const isCustom = (o) => (ow[o.id] === undefined ? !!o.weights : !!ow[o.id]);
  const effW = (o) => (ow[o.id] === undefined ? o.weights : ow[o.id]) || weights;
  const setOne = (o, k, v) => setOw((m) => ({ ...m, [o.id]: { ...effW(o), [k]: v } }));
  const toggleOpen = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  async function saveDefault(o) {
    const w = ow[o.id] === undefined ? o.weights : ow[o.id];
    try {
      const r = await api.saveOfficerWeights(o.id, w ?? null);
      setOfficers((l) => l.map((x) => (x.id === o.id ? { ...x, weights: r.weights ?? null } : x)));
      setOw((m) => { const n = { ...m }; delete n[o.id]; return n; });
    } catch (e) { setErr(e.message); }
  }
  const shown = officers.filter((o) => `${o.name} ${o.id}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const same = sameShare(prev, res?.assignments);
  const sortedJ = [...junctions].sort((a, b) => b.hazard - a.hazard);
  const usedIds = useMemo(() => {
    const list = res?.feasible ? res.assignments : res?.partial_assignments;
    return new Set((list || []).map((a) => a.officer_id).filter(Boolean));
  }, [res]);
  const unused = useMemo(() => officers.filter((o) => picked.has(o.id) && !usedIds.has(o.id)), [officers, picked, usedIds]);
  const blockedUnused = useMemo(() => {
    const minH = sortedJ.length ? sortedJ[sortedJ.length - 1].hazard : 0;
    const maxH = sortedJ.length ? sortedJ[0].hazard : 0;
    return unused.filter((o) => {
      const t = tiers[o.id] || o.tier;
      return (t === "restricted" && minH > 0.35) || (t === "sensitive" && minH > 0.65) || (o.skill < 0.5 && maxH >= 0.6);
    }).length;
  }, [unused, sortedJ, tiers]);
  const cell = (slot, jid) => res.assignments.find((a) => a.slot === slot && a.junction_id === jid);

  return (
    <div className="roster">
      <div className="panel">
        <h3>Location</h3>
        <label className="citypick">City
          <select value={city} onChange={(e) => pickCity(e.target.value)} aria-label="City for the roster">
            <option value="bengaluru">Bengaluru (live data)</option>
            {cities.length > 0 && <optgroup label="Other cities (sample data)">
              {cities.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.state}</option>)}
            </optgroup>}
          </select>
        </label>
        {city !== "bengaluru" && <p className="hint">{junctions[0]?.provenance === "live" ? "Live weather (Open-Meteo)" : "Sample fog"} for this city. Same officers; posts are its {junctions.length || "top"} busiest junctions.</p>}
        <h3>Shift</h3>
        <div className="inline">
          <label>Start hour<input type="number" min="0" max="23" value={start} onChange={(e) => setStart(Math.max(0, Math.min(23, +e.target.value)))} /></label>
          <label>Hourly slots (24 = full day)<input type="number" min="1" max="24" value={count} onChange={(e) => setCount(Math.max(1, Math.min(24, +e.target.value)))} /></label>
        </div>
        <h3>What-if weights</h3>
        {WEIGHTS.map(([k, label]) => (
          <label key={k} className="slider">{label} <b>{weights[k].toFixed(2)}</b>
            <input type="range" min="0" max="1" step="0.01" value={weights[k]} onChange={(e) => setWeights({ ...weights, [k]: +e.target.value })} />
          </label>
        ))}
        <p className="hint">Weights are policy choices, not science. Hard rules always apply.</p>
        <div className="offhead">
          <h3>Officers ({picked.size}/{officers.length})</h3>
          <button type="button" className="linkbtn" onClick={() => setShowAdd((v) => !v)}>{showAdd ? "Close" : "+ Add officer"}</button>
        </div>
        {showAdd && (
          <form onSubmit={addNewOfficer} className="addoff">
            <label>Name<input type="text" required placeholder="e.g. Officer 81" value={newO.name} onChange={(e) => setNewO({ ...newO, name: e.target.value })} /></label>
            <div className="inline">
              <label>Tier
                <select value={newO.tier} onChange={(e) => setNewO({ ...newO, tier: e.target.value })}>
                  {TIERS.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label>Skill (0–1)<input type="number" min="0" max="1" step="0.05" value={newO.skill} onChange={(e) => setNewO({ ...newO, skill: +e.target.value })} /></label>
            </div>
            <div className="inline">
              <label>Age<input type="number" min="18" max="75" value={newO.age} onChange={(e) => setNewO({ ...newO, age: +e.target.value })} /></label>
              <label>Exposure today<input type="number" min="0" max="24" step="0.1" value={newO.exposure_today} onChange={(e) => setNewO({ ...newO, exposure_today: +e.target.value })} /></label>
            </div>
            <div className="inline">
              <button type="submit" className="primary">Save officer</button>
              <button type="button" onClick={() => setShowAdd(false)}>Cancel</button>
            </div>
          </form>
        )}
        <div className="inline">
          <button type="button" onClick={() => setPicked(new Set(officers.map((o) => o.id)))}>Select all</button>
          <button type="button" onClick={() => setPicked(new Set())}>Select none</button>
          <input type="search" placeholder="Filter officers" aria-label="Filter officers" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="officers">
          {shown.map((o) => (
            <div key={o.id} className="off">
              <label><input type="checkbox" checked={picked.has(o.id)} onChange={() => toggle(o.id)} /> {o.name} {isCustom(o) && <span className="pill custom">Custom</span>}</label>
              <select value={tiers[o.id] || o.tier} onChange={(e) => setTiers({ ...tiers, [o.id]: e.target.value })} aria-label={`Tier for ${o.name}`}>
                {TIERS.map((t) => <option key={t}>{t}</option>)}
              </select>
              <small>skill {o.skill} <button type="button" className="linkbtn" aria-expanded={open.has(o.id)} aria-label={`Weights for ${o.name}`} onClick={() => toggleOpen(o.id)}>Weights</button></small>
              {open.has(o.id) && (
                <div className="ow">
                  {WEIGHTS.map(([k, label]) => (
                    <label key={k} className="slider">{label} <b>{effW(o)[k].toFixed(2)}</b>
                      <input type="range" min="0" max="1" step="0.01" aria-label={`${label} weight for ${o.name}`} value={effW(o)[k]} onChange={(e) => setOne(o, k, +e.target.value)} />
                    </label>
                  ))}
                  <div className="inline">
                    <button type="button" onClick={() => setOw((m) => ({ ...m, [o.id]: null }))}>Use global weights</button>
                    <button type="button" onClick={() => saveDefault(o)}>Save as default</button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {!shown.length && <p className="hint">No officers match.</p>}
        </div>
        <button className="primary" disabled={busy || !picked.size} onClick={() => generate(false)}>{busy ? "Working…" : "Generate roster"}</button>
      </div>

      <div className="result">
        {err && <div className="error" role="alert">{err}</div>}
        {!res && !busy && <p className="hint">Generate a roster to compare it with round-robin.</p>}
        {!res && busy && <p className="hint">Generating roster…</p>}
        {res && !res.feasible && (<>
          <div className="error" role="alert"><strong>Roster is infeasible.</strong> Unmet rule: {res.unmet_rule}. A human needs to decide how to resolve this. Your options are below; the number of officers is unchanged.</div>
          <Diagnosis d={res.diagnosis} oName={oName} jName={jName} />
          {res.partial_assignments && (
            <section className="partial">
              <h3>Partial roster: gaps are marked UNSTAFFED</h3>
              <p className="hint">{res.unstaffed.length} post{res.unstaffed.length === 1 ? "" : "s"} could not be covered under the hard rules. Everything else is assigned. A human must fill the gaps.</p>
              <RosterMap key={city} active={active} focusOfficer={picked.size === 1 ? [...picked][0] : null} junctions={junctions} assignments={res.partial_assignments} slots={slots} officerNames={oName} />
              <RosterTable assignments={res.partial_assignments} slots={slots} junctions={sortedJ} oName={oName} />
              <button onClick={() => download("fogpace-roster-partial.csv", rosterToCsv(res.partial_assignments, jName, oName))}>Export partial CSV</button>
            </section>
          )}
        </>)}
        {res?.custom_weights?.length > 0 && (
          <div className="hint note" role="status">{res.custom_weights.length} officer{res.custom_weights.length === 1 ? "" : "s"} use their own weights, so this roster is not uniform. Hard rules still apply.</div>
        )}
        {res?.feasible && (<>
          <div className="stats">
            <Stat label="Max officer exposure" unit="lower is better" now={res.metrics.max_exposure} base={res.metrics.baseline.max_exposure} fair={res.metrics.baseline_fair?.max_exposure} violations={res.metrics.baseline.rule_violations} />
            <Stat label="Hours at worst post" unit="lower is better" now={res.metrics.worst_post_h} base={res.metrics.baseline.worst_post_h} fair={res.metrics.baseline_fair?.worst_post_h} />
            <div className="stat"><span>Stability (±20% weights)</span><b>{res.stability_pct}%</b><small>assignments unchanged</small></div>
            {same != null && <div className="stat"><span>Same as before your change</span><b>{same}%</b><small>what-if result</small></div>}
          </div>
          <RosterMap key={city} active={active} focusOfficer={picked.size === 1 ? [...picked][0] : null} junctions={junctions} assignments={res.assignments} slots={slots} officerNames={oName} />
          <RosterTable assignments={res.assignments} slots={slots} junctions={sortedJ} oName={oName} />
          <p className="hint" role="status">
            Scheduled <b>{usedIds.size}</b> of <b>{picked.size}</b> selected officers across {junctions.length} posts
            {unused.length > 0 && ` (${unused.length} in reserve: ${blockedUnused ? `${blockedUnused} restricted/low-skill for foggy posts, ` : ""}${unused.length - blockedUnused} rested with higher prior exposure / surplus capacity)`}.
          </p>
          <button onClick={() => download("fogpace-roster.csv", rosterToCsv(res.assignments, jName, oName))}>Export CSV</button>
          <p className="hint">Advisory only. Hazard values: {junctions[0]?.provenance === "simulated" ? "sample" : "from the live fusion map"}.</p>
        </>)}
      </div>
    </div>
  );
}

function Stat({ label, unit, now, base, fair, violations }) {
  // fair = round-robin that follows the same hard rules; base = plain round-robin (ignores them)
  const ref = fair ?? base;
  const max = Math.max(now, base, fair ?? 0, 0.001);
  const verdict = now < ref ? "better than round-robin that follows the rules" : now === ref ? "same as round-robin that follows the rules" : "worse than round-robin that follows the rules";
  const bar = (v, cls) => <div className="bar"><i className={cls} style={{ width: `${(v / max) * 100}%` }} /></div>;
  return (
    <div className="stat">
      <span>{label}</span>
      <div className="cmp"><em>FogPace</em>{bar(now, now < ref ? "win" : "")}<b>{now}</b></div>
      {fair != null && <div className="cmp"><em>Round-robin, follows rules</em>{bar(fair, "base")}<b>{fair}</b></div>}
      <div className="cmp"><em>Round-robin, ignores rules</em>{bar(base, "base ghost")}<b>{base}</b></div>
      <small>{verdict}{violations != null ? `. Plain round-robin breaks hard rules ${violations} times.` : ""}</small>
    </div>
  );
}

const REASON = {
  tier: "tier limit", skill: "skill too low", repeat_worst_post: "had the worst post last hour",
  needed_elsewhere: "needed at another post",
};

function RosterTable({ assignments, slots, junctions, oName }) {
  const cell = (slot, jid) => assignments.find((a) => a.slot === slot && a.junction_id === jid);
  return (
    <div className="tablewrap">
      <table>
        <thead><tr><th>Junction</th>{slots.map((s) => <th key={s}>{s}</th>)}</tr></thead>
        <tbody>
          {junctions.map((j) => (
            <tr key={j.id}><th scope="row">{j.name}<small>hazard {j.hazard.toFixed(2)}</small></th>
              {slots.map((s) => {
                const a = cell(s, j.id);
                if (a && a.officer_id == null) return <td key={s} className="heat gap" style={{ "--c": "#dc2626" }}><span>UNSTAFFED</span></td>;
                return (
                  <td key={s} className="heat" style={a ? { "--c": bandColor(a.hazard) } : undefined} title={a ? `fitness ${a.fitness}` : ""}>
                    {a ? <><span>{oName[a.officer_id] || a.officer_id}</span><i style={{ width: `${Math.round((a.fitness ?? 0) * 100)}%` }} /></> : "\u2014"}
                  </td>);
              })}
            </tr>))}
        </tbody>
      </table>
    </div>
  );
}

function Diagnosis({ d, oName, jName }) {
  if (!d) return null;
  return (
    <section className="diagnosis panel">
      {d.junction_id && <>
        <h3>Why it failed</h3>
        <p>First gap: <b>{jName[d.junction_id] || d.junction_id}</b> at <b>{d.slot}</b> (hazard {d.hazard.toFixed(2)}). Nobody could take it:</p>
        <ul className="blocked">
          {d.blocked.map((b) => (
            <li key={b.officer_id}><b>{oName[b.officer_id] || b.officer_id}</b>
              {b.reasons.map((r) => <span key={r} className={`chip ${r}`}>{REASON[r] || r}</span>)}</li>))}
        </ul>
      </>}
      <h3>Ways to fix it</h3>
      <ol className="fixes">
        {d.suggestions.map((x, n) => <li key={n}><span className={`kind ${x.kind}`}>{x.kind.replace("_", " ")}</span> {x.text}</li>)}
      </ol>
      <p className="hint">Do not change a tier or allow an exception just to make the roster work. Those need a proper review and approval.</p>
    </section>
  );
}
