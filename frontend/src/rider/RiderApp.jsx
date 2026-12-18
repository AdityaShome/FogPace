import { useCallback, useEffect, useRef, useState } from "react";
import { api, usingMock } from "../api";
import { BAND, PROV } from "../bands";
import RiderMap from "./RiderMap";
import { enqueue, flush, pending } from "../queue";
import { CONSENT, newSession } from "../live";

const STOPPED_KMH = 5;
const DEFAULT_POS = { lat: 13.0358, lng: 77.597 };   // demo position (Hebbal Flyover, Bengaluru); real GPS replaces it
const OPTIONS = [
  { v: "clear", label: "Clear", sub: "see far" },
  { v: "lt200", label: "Under 200 m", sub: "fog" },
  { v: "lt50", label: "Under 50 m", sub: "very dense" },
];

export default function RiderApp() {
  const [pos, setPos] = useState(DEFAULT_POS);
  const [gps, setGps] = useState("pending");          // pending | live | unavailable
  const [speed, setSpeed] = useState(0);              // km/h
  const [simSpeed, setSimSpeed] = useState(0);        // dev slider when no GPS
  const [advice, setAdvice] = useState(null);
  const [nearby, setNearby] = useState([]);
  const [others, setOthers] = useState([]);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [queued, setQueued] = useState(pending(localStorage));
  const [online, setOnline] = useState(navigator.onLine);
  const lastReport = useRef(null);
  const [sharing, setSharing] = useState(false);       // opt-in, OFF by default, never persisted
  const [riders, setRiders] = useState([]);
  const session = useRef(null);
  const live = useRef({});
  live.current = { pos, kmh: 0 };

  // GPS: speed from the device when available; otherwise a simulator slider (desktop demo).
  useEffect(() => {
    if (!navigator.geolocation) return setGps("unavailable");
    const id = navigator.geolocation.watchPosition(
      (p) => { setGps("live"); setPos({ lat: p.coords.latitude, lng: p.coords.longitude }); setSpeed((p.coords.speed ?? 0) * 3.6); },
      () => setGps("unavailable"), { enableHighAccuracy: true, maximumAge: 5000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);
  const kmh = gps === "live" ? speed : simSpeed;
  const stopped = kmh < STOPPED_KMH;
  live.current = { pos, kmh };

  // Live sharing: new random session id each time it is switched on; sent every 5 s; DELETE on off.
  useEffect(() => {
    if (!sharing) return;
    const s = (session.current = newSession());
    const tick = async () => {
      try {
        const { pos: p, kmh: v } = live.current;
        await api.shareLocation({ lat: p.lat, lng: p.lng, speed_kmh: Math.round(v), session: s });
        setRiders((await api.liveRiders(s)).riders);
      } catch (e) { setErr(e.message); }
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => { clearInterval(t); session.current = null; api.stopSharing(s).catch(() => {}); setRiders([]); };
  }, [sharing]);
  // Others' dots are shown to everyone who is sharing; stopping removes both.


  const refresh = useCallback(async () => {
    try {
      setAdvice(await api.advice({ lat: pos.lat, lng: pos.lng, speed_kmh: Math.round(kmh) }));
      setNearby(await api.nearby());
      setOthers(await api.reports());
      setErr("");
    }
    catch (e) { setErr(e.message); }
  }, [pos.lat, pos.lng, kmh]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 30000); return () => clearInterval(t); }, [refresh]);

  const sync = useCallback(async () => {
    const r = await flush(localStorage, api.postReport);
    setQueued(r.left);
    if (r.sent) { setToast(`Sent ${r.sent} saved report${r.sent > 1 ? "s" : ""}`); refresh(); }
  }, [refresh]);
  useEffect(() => {
    const on = () => { setOnline(true); sync(); }, off = () => setOnline(false);
    addEventListener("online", on); addEventListener("offline", off);
    if (queued) sync();
    return () => { removeEventListener("online", on); removeEventListener("offline", off); };
  }, [sync]); // eslint-disable-line

  async function report(vis_class) {
    const body = { lat: pos.lat, lng: pos.lng, vis_class, speed_kmh: Math.round(kmh) };
    try {
      if (!navigator.onLine) throw Object.assign(new Error("offline"), { status: 0 });
      await api.postReport({ ...body, ts: new Date().toISOString() });
      setToast("Thanks. Your report is saved for 15 minutes.");
      refresh();
    } catch (e) {
      if (e.status >= 400 && e.status < 500) return setErr(e.message);
      enqueue(localStorage, body); setQueued(pending(localStorage));
      setToast("No network. Saved, will send when you are back online.");
    }
    lastReport.current = vis_class;
  }
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);

  const b = BAND[advice?.band || "none"];
  return (
    <div className="rider">
      {!online && <div className="banner">Offline. Reports will be saved and sent later.</div>}
      <section className="card advice" style={{ "--c": b.color }} aria-live="polite">
        <div className="row"><span className="pill" style={{ background: b.color }}>{b.label}</span><span className="speed">{Math.round(kmh)}<small> km/h</small></span>
          {advice && <span className="prov">{PROV[advice.provenance]}</span>}</div>
        {!advice ? <p>Checking fog near you…</p> : advice.hold ? (
          <><div className="hold">HOLD</div><p>{advice.eta_note}</p></>
        ) : advice.safe_pace_kmh ? (
          <><div className="pace">Slow to {advice.safe_pace_kmh}<small> km/h</small></div><p>{advice.eta_note}</p></>
        ) : <><div className="pace ok">Keep your pace</div><p>{advice.eta_note}</p></>}
        {advice && <p className="meta">Nearest junction {advice.junction_id}{advice.label !== "clear" && ` · ${advice.label.replace("_", "/")}`}</p>}
      </section>

      <section className="card mapcard">
        <RiderMap pos={pos} junctions={nearby} reports={others} riders={riders} nearestId={advice?.junction_id} onMove={gps === "live" ? undefined : setPos} />
        <p className="meta">{gps === "live" ? "Blue dot is you. Dots show fog at nearby junctions." : "Demo: tap the map to move yourself. Big dots show fog at junctions."}</p>
        <p className="meta">Dashed rings are fog reports from other riders in the last 15 minutes. They are anonymous and approximate; they are not linked to any rider.</p>
      </section>

      <section className="card">
        <label className="share"><input type="checkbox" checked={sharing} onChange={(e) => setSharing(e.target.checked)} /> <strong>Share my live location</strong></label>
        <p className="meta">{CONSENT}</p>
        {sharing && <p className="meta">Sharing is on. {riders.length} other rider{riders.length === 1 ? "" : "s"} visible (blue dots; hollow = simulated).</p>}
      </section>

      <section className="card">
        <h2>Report fog here</h2>
        <p className="hint">{stopped ? "You are stopped. Tap what you can see." : "Buttons unlock when you are stopped, so you never report while riding."}</p>
        <div className="reports">
          {OPTIONS.map((o) => (
            <button key={o.v} disabled={!stopped} onClick={() => report(o.v)} className={`big v-${o.v}`}>
              <strong>{o.label}</strong><span>{o.sub}</span>
            </button>
          ))}
        </div>
        {queued > 0 && <p className="meta">{queued} report{queued > 1 ? "s" : ""} waiting to send</p>}
      </section>

      <section className="card dev">
        <h3>{gps === "live" ? "GPS live" : "Demo controls"}</h3>
        <p className="meta">Speed {Math.round(kmh)} km/h · {gps === "live" ? "from device GPS" : "GPS unavailable, simulated"}</p>
        {gps !== "live" && (
          <label>Simulated speed<input type="range" min="0" max="80" value={simSpeed} onChange={(e) => setSimSpeed(+e.target.value)} /></label>
        )}
        {usingMock && <p className="meta">Mock API: data is simulated.</p>}
      </section>
      {err && <div className="error" role="alert">{err}</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
