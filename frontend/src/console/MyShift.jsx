import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../api";

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CITY = [12.9716, 77.5946];
const STATE = { now: ["On post now", "#dc2626"], next: ["Next", "#2563eb"], later: ["Later", "#64748b"], earlier: ["Done today", "#94a3b8"] };
const hazardColor = (h) => (h == null ? "#64748b" : h < 0.35 ? "#16a34a" : h < 0.65 ? "#ea580c" : "#dc2626");
const FALLBACK_CONDITIONS = { respiratory: "Asthma / breathing problem", heart: "Heart condition", eyesight: "Eyesight problem", diabetes: "Diabetes", other: "Other (see note)" };
const homeIcon = () => L.divIcon({ className: "", html: '<div class="shiftpin homepin" title="Base">🏠</div>', iconSize: [30, 30], iconAnchor: [15, 15] });

// Click the map (or drag the pin) to set the base location.
function LocationPicker({ value, onChange }) {
  const el = useRef(null), map = useRef(null), pin = useRef(null);
  useEffect(() => {
    map.current = L.map(el.current).setView(value ? [value.lat, value.lng] : CITY, value ? 14 : 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map.current);
    map.current.on("click", (e) => onChange({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }));
    return () => map.current.remove();
  }, []);   // eslint-disable-line
  useEffect(() => {
    if (!value) { pin.current?.remove(); pin.current = null; return; }
    if (!pin.current) {
      pin.current = L.marker([value.lat, value.lng], { icon: homeIcon(), draggable: true }).addTo(map.current);
      pin.current.on("dragend", () => { const p = pin.current.getLatLng(); onChange({ lat: +p.lat.toFixed(5), lng: +p.lng.toFixed(5) }); });
    } else pin.current.setLatLng([value.lat, value.lng]);
    map.current.panTo([value.lat, value.lng]);
  }, [value]);   // eslint-disable-line
  return <div ref={el} className="shiftmap picker" role="application" aria-label="Pick your base location on the map" />;
}

function ProfileForm({ initial, conditions, onSaved, onCancel }) {
  const [f, setF] = useState({
    name: initial?.name || "", police_id: initial?.police_id || "", station: initial?.station || "",
    tier: initial?.tier || "standard", skill: initial?.skill ?? 0.75, age: initial?.age ?? 35,
    conditions: initial?.conditions || [], note: initial?.health_note || "",
  });
  const [loc, setLoc] = useState(initial?.home || null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [gpsMsg, setGpsMsg] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (c) => set("conditions", f.conditions.includes(c) ? f.conditions.filter((x) => x !== c) : [...f.conditions, c]);
  const labels = conditions || FALLBACK_CONDITIONS;

  function useMyLocation() {
    if (!navigator.geolocation) { setGpsMsg("This browser cannot share its location. Click the map instead."); return; }
    setGpsMsg("Finding you…");
    navigator.geolocation.getCurrentPosition(
      (p) => { setLoc({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) }); setGpsMsg(""); },
      () => setGpsMsg("Could not get your location. Click the map instead."),
      { timeout: 8000 });
  }
  async function save(e) {
    e.preventDefault();
    if (!loc) { setErr("Set your base location: click the map or use your current location."); return; }
    setBusy(true); setErr("");
    try {
      onSaved(await api.saveProfile({
        name: f.name.trim(), police_id: f.police_id.trim(), station: f.station.trim() || undefined,
        lat: loc.lat, lng: loc.lng, tier: f.tier, skill: f.skill, age: f.age,
        conditions: f.conditions, note: f.note.trim() || undefined,
      }));
    } catch (x) { setErr(x.message); }
    setBusy(false);
  }
  return (
    <section className="card">
      <div className="section-head"><h2>{initial ? "Edit your officer profile" : "Create your officer profile"}</h2></div>
      <p className="hint">Once your profile exists, the roster can post you, and this tab shows your upcoming places and times on a map.</p>
      <form className="myprofile wide" onSubmit={save}>
        <div className="row2">
          <label>Full name<input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Asha Rao" maxLength={80} required /></label>
          <label>Police ID / badge number<input value={f.police_id} onChange={(e) => set("police_id", e.target.value)} placeholder="e.g. KA-1234" maxLength={24} pattern="[A-Za-z0-9 ./_\-]{2,24}" required /></label>
        </div>
        <div className="row2">
          <label>Station / unit<input value={f.station} onChange={(e) => set("station", e.target.value)} placeholder="e.g. Hebbal Traffic Police Station" maxLength={80} /></label>
          <label>Age<input type="number" min="18" max="75" value={f.age} onChange={(e) => set("age", Math.max(18, Math.min(75, +e.target.value || 18)))} /></label>
        </div>

        <fieldset>
          <legend>Base location (where you start from)</legend>
          <div className="locbar">
            <button type="button" onClick={useMyLocation}>Use my current location</button>
            <span className="meta">{loc ? `Selected: ${loc.lat}, ${loc.lng}` : "Click the map to place the pin."}</span>
            {gpsMsg && <span className="meta">{gpsMsg}</span>}
          </div>
          <LocationPicker value={loc} onChange={setLoc} />
        </fieldset>

        <fieldset>
          <legend>Health (private)</legend>
          <p className="hint" style={{ margin: "0 0 6px" }}>Only you can see this. It is used for one thing: keeping you off the highest-hazard posts. Other officers and the roster list never show it.</p>
          <div className="condgrid">
            {Object.entries(labels).map(([k, l]) => (
              <label key={k} className="check"><input type="checkbox" checked={f.conditions.includes(k)} onChange={() => toggle(k)} /> {l}</label>
            ))}
          </div>
          <label>Note (optional, private)<input value={f.note} onChange={(e) => set("note", e.target.value)} maxLength={200} placeholder="e.g. Carries an inhaler" /></label>
          {f.conditions.length > 0 && f.tier === "standard" && <p className="meta">Because you listed a condition, your duty tier will be set to <b>Sensitive</b> (no high-hazard posts).</p>}
        </fieldset>

        <div className="row2">
          <label>Duty tier
            <select value={f.tier} onChange={(e) => set("tier", e.target.value)}>
              <option value="standard">Standard (any junction)</option>
              <option value="sensitive">Sensitive (no high hazard)</option>
              <option value="restricted">Restricted (low hazard only)</option>
            </select>
          </label>
          <label>Experience: {Math.round(f.skill * 100)}%<input type="range" min="0.1" max="1" step="0.05" value={f.skill} onChange={(e) => set("skill", +e.target.value)} /></label>
        </div>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row2">
          <button type="submit" className="primary" disabled={busy || !f.name.trim() || !f.police_id.trim()}>{busy ? "Saving…" : "Save profile"}</button>
          {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        </div>
      </form>
    </section>
  );
}

// Base location + numbered posts + dashed route, on one map.
function ShiftMap({ shifts, home, station, hour }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), ring = useRef(null);
  useEffect(() => {
    map.current = L.map(el.current, { zoomControl: true }).setView(CITY, 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => map.current.remove();
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    const pts = shifts.filter((s) => s.lat != null);
    const line = [];
    if (home) {
      L.marker([home.lat, home.lng], { icon: homeIcon() }).bindTooltip(`Base${station ? ` · ${station}` : ""}`).addTo(layer.current);
      line.push([home.lat, home.lng]);
    }
    pts.forEach((s, i) => {
      const [, c] = STATE[s.state];
      L.marker([s.lat, s.lng], { icon: L.divIcon({ className: "", html: `<div class="shiftpin" style="background:${c}">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
        .bindTooltip(`${s.slot} · ${s.junction}`).addTo(layer.current);
      line.push([s.lat, s.lng]);
    });
    if (line.length > 1) L.polyline(line, { color: "#2563eb", weight: 3, dashArray: "6 6", opacity: 0.7 }).addTo(layer.current);
    map.current.invalidateSize();
    if (line.length) map.current.fitBounds(L.latLngBounds(line).pad(0.3), { maxZoom: 14, animate: false });
  }, [shifts, home, station]);
  // Ring around where I am posted at the chosen hour (moves as the slider or Play moves).
  useEffect(() => {
    ring.current?.remove(); ring.current = null;
    const at = shifts.find((x) => x.lat != null && parseInt(x.slot, 10) === hour);
    if (!at) return;
    ring.current = L.circleMarker([at.lat, at.lng], { radius: 20, color: "#dc2626", weight: 3, fillColor: "#dc2626", fillOpacity: 0.12 })
      .bindTooltip(`${at.slot} · ${at.junction}`, { permanent: true, direction: "top", offset: [0, -18] }).addTo(map.current);
  }, [shifts, hour]);
  return <div ref={el} className="shiftmap" role="img" aria-label="Map of my base and upcoming posts" />;
}

const DAY = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

// Make a full-day roster from everyone on the officer list (so the new officer gets posted too).
async function publishDayRoster() {
  const all = await api.officers();
  return api.roster({ slots: DAY, officer_ids: all.map((o) => o.id) });
}

const hh = (h) => `${String(h).padStart(2, "0")}:00`;

// 24-hour timeline for my postings: slider, Play, and what I am doing at the chosen hour.
function Timeline({ shifts, hour, setHour }) {
  const [playing, setPlaying] = useState(false);
  const [fast, setFast] = useState(false);
  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => setHour((h) => (h + 1) % 24), fast ? 450 : 1100);
    return () => clearInterval(t);
  }, [playing, fast, setHour]);
  const posted = new Set(shifts.map((x) => parseInt(x.slot, 10)));
  const at = shifts.find((x) => parseInt(x.slot, 10) === hour);
  return (
    <div className="mytimeline">
      <div className="tlbar">
        <button type="button" className="play" aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</button>
        <button type="button" onClick={() => { setPlaying(false); setHour((h) => (h + 23) % 24); }} aria-label="Previous hour">‹</button>
        <b className="tlhour">{hh(hour)}</b>
        <button type="button" onClick={() => { setPlaying(false); setHour((h) => (h + 1) % 24); }} aria-label="Next hour">›</button>
        <button type="button" aria-pressed={fast} onClick={() => setFast((f) => !f)}>{fast ? "2x" : "1x"}</button>
        <input type="range" min="0" max="23" step="1" value={hour} aria-label="Hour of day"
          onChange={(e) => { setPlaying(false); setHour(+e.target.value); }} />
      </div>
      <div className="tlticks" aria-hidden="true">
        {Array.from({ length: 24 }, (_, h) => <i key={h} className={posted.has(h) ? "on" : ""} title={hh(h)} />)}
      </div>
      <p className="tlnow">
        {at
          ? <><b>{hh(hour)}</b>: posted at <b>{at.junction}</b> · hazard <span style={{ color: hazardColor(at.hazard) }}>{at.hazard == null ? "—" : Math.round(at.hazard * 100) + "%"}</span></>
          : <><b>{hh(hour)}</b>: not posted (off duty or on break)</>}
      </p>
    </div>
  );
}

// Police "My shift" tab: profile sign-up, then my base, the places and times I am posted to, all on a map.
export default function MyShift({ active }) {
  const [me, setMe] = useState(undefined);       // undefined = loading, null = no profile
  const [conds, setConds] = useState(null);
  const [shift, setShift] = useState(null);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState("");
  const [making, setMaking] = useState(false);
  const [hour, setHour] = useState(() => new Date().getHours());

  async function load() {
    try {
      const m = await api.me();
      setConds(m.conditions || null);
      setMe(m.linked ? m.officer : null);
      setShift(m.linked ? await api.myShift() : null);
      setErr("");
    } catch (e) { setErr(e.message); }
  }
  useEffect(() => { if (active) load(); }, [active]);   // eslint-disable-line

  async function makeSchedule() {
    setMaking(true); setErr("");
    try { await publishDayRoster(); await load(); } catch (e) { setErr(e.message); }
    setMaking(false);
  }

  if (err) return <section className="card"><p className="error">{err}</p></section>;
  if (me === undefined) return <section className="card"><p className="hint">Loading your profile…</p></section>;
  if (me === null || editing) {
    return <ProfileForm initial={me} conditions={conds} onCancel={me ? () => setEditing(false) : null}
      onSaved={async () => { setEditing(false); await makeSchedule(); }} />;
  }
  const s = shift?.shifts || [];
  const nxt = s.find((x) => x.state === "now") || s.find((x) => x.state === "next");
  const labels = conds || FALLBACK_CONDITIONS;
  return (
    <div className="myshift">
      <section className="card">
        <div className="section-head"><h2>{me.name}</h2><span className="prov">{me.police_id ? `ID ${me.police_id} · ` : ""}{me.id} · {me.tier}</span></div>
        <p className="meta" style={{ marginTop: 0 }}>
          {me.station ? `${me.station}` : "No station set"}
          {me.home ? ` · base ${me.home.lat}, ${me.home.lng}` : ""}
          {me.age ? ` · age ${me.age}` : ""}
        </p>
        {me.conditions?.length > 0 && (
          <p className="meta" style={{ marginTop: 0 }}>
            <span className="pill custom">Private</span> Health: {me.conditions.map((c) => labels[c] || c).join(", ")}{me.health_note ? ` (${me.health_note})` : ""}. Kept off the highest-hazard posts.
          </p>
        )}
        {nxt
          ? <p className="nextpost"><b>{nxt.state === "now" ? "On post now" : "Next post"}:</b> {nxt.junction} at {nxt.slot}</p>
          : <p className="hint">{shift?.note || "No upcoming posts."}</p>}
        {s.length === 0 && (
          <button type="button" className="primary" disabled={making} onClick={makeSchedule}>{making ? "Building your schedule…" : "Build today's roster with me in it"}</button>
        )}
        <p className="meta">{shift?.roster_id ? `From roster ${shift.roster_id}${shift.city && shift.city !== "bengaluru" ? ` (${shift.city})` : ""}.` : ""}</p>
        <div className="row2" style={{ justifyContent: "flex-start", gap: 8 }}>
          <button type="button" onClick={load}>Refresh</button>
          <button type="button" onClick={() => setEditing(true)}>Edit profile</button>
        </div>
      </section>
      <section className="card">
        <div className="section-head"><h2>My postings</h2><span className="meta">🏠 base · numbered pins are my posts, in time order</span></div>
        <ShiftMap shifts={s} home={shift?.home || me.home} station={shift?.station || me.station} hour={hour} />
        {s.length > 0 && <Timeline shifts={s} hour={hour} setHour={setHour} />}
        {s.length === 0 && <p className="hint">Your postings will appear here, with times and places, once a roster includes you.</p>}
        {s.length > 0 && (
          <ol className="shiftlist">
            {s.map((x, i) => (
              <li key={x.slot + x.junction_id} className={`${x.state}${parseInt(x.slot, 10) === hour ? " at" : ""}`}>
                <span className="shiftpin" style={{ background: STATE[x.state][1] }}>{i + 1}</span>
                <div><b>{x.slot}</b> · {x.junction}<br /><small>{STATE[x.state][0]} · hazard <span style={{ color: hazardColor(x.hazard) }}>{x.hazard == null ? "—" : Math.round(x.hazard * 100) + "%"}</span></small></div>
                {x.lat != null && <a href={`https://www.google.com/maps/dir/?api=1&destination=${x.lat},${x.lng}`} target="_blank" rel="noreferrer">Directions</a>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
