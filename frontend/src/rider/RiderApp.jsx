import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, usingMock } from "../api";
import { BAND, PROV } from "../bands";
import RiderMap from "./RiderMap";
import JunctionCard from "../console/JunctionCard";
import HeatBar from "../console/HeatBar";
import { enqueue, flush, pending } from "../queue";
import { CONSENT, newSession } from "../live";
import CameraCheck from "./CameraCheck";
import LiveReadings from "./LiveReadings";
import RouteHistory from "./RouteHistory";
import { pastRoute, stepRide } from "./rideSim";
import { HAZARDS, HAZARD, isRoad, loadVoted, saveVoted } from "./hazards";

const STOPPED_KMH = 5;
const DEFAULT_POS = { lat: 13.0358, lng: 77.597 };   // demo position (Hebbal Flyover, Bengaluru); real GPS replaces it
const MY_REPORTS_KEY = "fogpace.my_reports";
const OPTIONS = [
  { v: "clear", label: "Clear", sub: "see far" },
  { v: "lt200", label: "Under 200 m", sub: "fog" },
  { v: "lt50", label: "Under 50 m", sub: "very dense" },
];
const VIS_LABEL = Object.fromEntries(OPTIONS.map((o) => [o.v, o.label]));
const reportWhat = (hazard, vis) => (isRoad(hazard) ? HAZARD[hazard].label : `${HAZARD[hazard]?.label || "Fog"}, ${VIS_LABEL[vis]}`);
const ago = (s) => (s < 90 ? "just now" : `${Math.round(s / 60)} min ago`);

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * s2 * s2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatDistance(km) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function formatTime(isoOrDate) {
  if (!isoOrDate) return "—";
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function loadMyReports() {
  try {
    const raw = JSON.parse(localStorage.getItem(MY_REPORTS_KEY));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveMyReports(list) {
  try {
    localStorage.setItem(MY_REPORTS_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore storage quota errors
  }
}

export default function RiderApp() {
  const [heatOn, setHeatOn] = useState(true);
  const [selJ, setSelJ] = useState(null);           // junction picked on the map (opens the card)
  const [pos, setPos] = useState(DEFAULT_POS);
  const [gps, setGps] = useState("pending");          // pending | live | unavailable
  const [speed, setSpeed] = useState(0);              // km/h
  const [simSpeed, setSimSpeed] = useState(0);        // dev slider when no GPS
  const [advice, setAdvice] = useState(null);
  const [nearby, setNearby] = useState([]);
  const [others, setOthers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [reportConfirm, setReportConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [queued, setQueued] = useState(() => pending(localStorage));
  const [syncedCount, setSyncedCount] = useState(0);
  const [retryStatus, setRetryStatus] = useState(() =>
    pending(localStorage) > 0 ? (navigator.onLine ? "Ready to retry" : "Waiting for connection") : "Idle"
  );
  const [myReports, setMyReports] = useState(loadMyReports);
  const [hazard, setHazard] = useState("fog");
  const [camOpen, setCamOpen] = useState(false);
  const [suggested, setSuggested] = useState(null);     // vis_class the camera suggested; the rider still taps to send
  const [voted, setVoted] = useState(loadVoted);
  const [online, setOnline] = useState(navigator.onLine);
  const lastReport = useRef(null);
  const [sharing, setSharing] = useState(false);       // opt-in, OFF by default, never persisted
  const [riders, setRiders] = useState([]);
  const [addrInput, setAddrInput] = useState("");
  const [destAddress, setDestAddress] = useState("");
  const [destPin, setDestPin] = useState(null);
  const reqSeq = useRef(0);
  const session = useRef(null);
  const live = useRef({});
  // Demo ride: a made-up past route (45 min before this session) that keeps moving, so no one has to travel to demo.
  const [demoRide, setDemoRide] = useState(() => localStorage.getItem("fogpace.demoRide") !== "off");
  const [trail, setTrail] = useState([]);
  const loginAt = useRef(Date.now());
  const ride = useRef(null);
  const demoRef = useRef(demoRide);
  demoRef.current = demoRide;
  const [paused, setPaused] = useState(false);          // demo ride: stop on the spot so you can report
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  live.current = { pos, kmh: 0 };

  // GPS: speed from the device when available; otherwise a simulator slider (desktop demo).
  useEffect(() => {
    if (!navigator.geolocation) return setGps("unavailable");
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGps("live");
        if (demoRef.current) return;                       // the demo ride is driving the position
        const q = { lat: p.coords.latitude, lng: p.coords.longitude, speed_kmh: (p.coords.speed ?? 0) * 3.6, ts: Date.now() };
        setPos({ lat: q.lat, lng: q.lng }); setSpeed(q.speed_kmh); setTrail((tr) => [...tr.slice(-1500), q]);
      },
      () => setGps("unavailable"), { enableHighAccuracy: true, maximumAge: 5000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);
  useEffect(() => {
    localStorage.setItem("fogpace.demoRide", demoRide ? "on" : "off");
    if (!demoRide) return undefined;
    if (!ride.current) {
      const { ride: r, points } = pastRoute(Date.now(), 45, 10);
      ride.current = r;
      setTrail(points);
      setPos({ lat: points.at(-1).lat, lng: points.at(-1).lng });
      setSpeed(points.at(-1).speed_kmh);
    }
    const t = setInterval(() => {
      if (pausedRef.current) return;
      const p = { ...stepRide(ride.current, 12), ts: Date.now() };   // 12 s of riding every 3 s, so the dot visibly moves
      setTrail((tr) => [...tr.slice(-1500), p]);
      setPos({ lat: p.lat, lng: p.lng });
      setSpeed(p.speed_kmh);
    }, 3000);
    return () => clearInterval(t);
  }, [demoRide]);
  const kmh = demoRide || gps === "live" ? speed : simSpeed;
  const stopped = kmh < STOPPED_KMH || (demoRide && paused);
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

  const refresh = useCallback(async () => {
    const seq = ++reqSeq.current;
    try {
      const destQ = destPin && destPin.address === destAddress
        ? { dest_lat: destPin.lat, dest_lng: destPin.lng, ...(destPin.label ? { dest_label: destPin.label } : {}) }
        : destAddress ? { dest_address: destAddress } : {};
      const q = { lat: pos.lat, lng: pos.lng, speed_kmh: Math.round(kmh), ...destQ };
      const [adv, near, reps] = await Promise.all([
        api.advice(q),
        api.nearby(),
        api.reports(),
      ]);
      if (seq !== reqSeq.current) return;
      if (destAddress && !destPin && adv?.dest_lat != null && adv?.dest_lng != null) {
        setDestPin({ address: destAddress, lat: adv.dest_lat, lng: adv.dest_lng, label: adv.dest_label || destAddress });
      }
      setAdvice(adv);
      setNearby(near);
      setOthers(reps);
      setLastUpdated(new Date());
      setErr("");
    } catch (e) {
      if (seq !== reqSeq.current) return;
      if (e.status === 400 && destAddress && !destPin) setDestAddress("");
      setErr(e.message || "Unable to load fog status.");
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }, [pos.lat, pos.lng, kmh, destAddress, destPin]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 30000); return () => clearInterval(t); }, [refresh]);

  const sync = useCallback(async () => {
    const before = pending(localStorage);
    if (!before) {
      setRetryStatus("Idle");
      return;
    }
    setRetryStatus("Syncing…");
    const r = await flush(localStorage, api.postReport);
    setQueued(r.left);
    if (r.sent) {
      setSyncedCount((c) => c + r.sent);
      setMyReports((prev) => {
        let remainingToMark = r.sent;
        const next = prev.map((item) => {
          if (item.syncStatus === "Pending sync" && remainingToMark > 0) {
            remainingToMark -= 1;
            return { ...item, syncStatus: "Synced" };
          }
          return item;
        });
        saveMyReports(next);
        return next;
      });
      setToast(`Sent ${r.sent} saved report${r.sent > 1 ? "s" : ""}`);
      refresh();
    }
    setRetryStatus(r.left > 0 ? (navigator.onLine ? "Retry needed" : "Waiting for connection") : "All reports synced");
  }, [refresh]);

  useEffect(() => {
    const on = () => { setOnline(true); sync(); };
    const off = () => {
      setOnline(false);
      setRetryStatus(pending(localStorage) > 0 ? "Waiting for connection" : "Offline");
    };
    addEventListener("online", on); addEventListener("offline", off);
    if (queued && navigator.onLine) sync();
    return () => { removeEventListener("online", on); removeEventListener("offline", off); };
  }, [sync]); // eslint-disable-line

  const sortedNearby = useMemo(() => {
    return [...nearby]
      .map((j) => ({ ...j, distance_km: distanceKm(pos, j) }))
      .sort((a, b) => a.distance_km - b.distance_km);
  }, [nearby, pos]);

  const nearestJunctionName = useMemo(() => {
    if (!advice?.junction_id) return "Current location";
    return nearby.find((j) => j.id === advice.junction_id)?.name || advice.junction_id;
  }, [advice, nearby]);

  async function report(vis_class) {
    if (!stopped || submitting) return;
    const ts = new Date().toISOString();
    const body = { lat: pos.lat, lng: pos.lng, vis_class: isRoad(hazard) ? "clear" : vis_class, hazard, speed_kmh: Math.round(kmh) };
    setSuggested(null);
    setCamOpen(false);
    setSubmitting(true);
    setReportConfirm("");
    setErr("");
    try {
      if (!navigator.onLine) throw Object.assign(new Error("offline"), { status: 0 });
      const res = await api.postReport({ ...body, ts });
      const entry = {
        id: res?.report_id || `rep_${Date.now()}`,
        junctionName: nearestJunctionName,
        vis_class,
        hazard,
        timestamp: ts,
        syncStatus: "Synced",
      };
      setMyReports((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        saveMyReports(next);
        return next;
      });
      setSyncedCount((c) => c + 1);
      setRetryStatus(queued > 0 ? retryStatus : "All reports synced");
      setReportConfirm(`Report submitted for ${nearestJunctionName} (${reportWhat(hazard, vis_class)}). Active for 15 minutes.`);
      setToast("Thanks. Your report is saved for 15 minutes.");
      refresh();
    } catch (e) {
      if (e.status >= 400 && e.status < 500) {
        setErr(e.message);
        setSubmitting(false);
        return;
      }
      enqueue(localStorage, body);
      const left = pending(localStorage);
      setQueued(left);
      setRetryStatus(navigator.onLine ? "Retry needed" : "Waiting for connection");
      const entry = {
        id: `queued_${Date.now()}`,
        junctionName: nearestJunctionName,
        vis_class,
        hazard,
        timestamp: ts,
        syncStatus: "Pending sync",
      };
      setMyReports((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        saveMyReports(next);
        return next;
      });
      setReportConfirm(`Saved offline for ${nearestJunctionName} (${reportWhat(hazard, vis_class)}). Will sync automatically.`);
      setToast("No network. Saved, will send when you are back online.");
    } finally {
      setSubmitting(false);
    }
    lastReport.current = vis_class;
  }

  const myIds = useMemo(() => new Set(myReports.map((r) => r.id)), [myReports]);
  const checkable = useMemo(() => others
    .filter((r) => r.id && !myIds.has(r.id))
    .map((r) => ({ ...r, distance_km: distanceKm(pos, r) }))
    .filter((r) => r.distance_km <= 5)
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, 6), [others, myIds, pos]);

  async function vote(r, v) {
    if (!stopped) return;
    try {
      await api.voteReport(r.id, v);
      setToast(v === "confirm" ? "Thanks. Marked as still there." : "Thanks. Marked as not here.");
    } catch (e) {
      if (e.status === 404) setToast("That report has expired.");
      else if (e.status !== 400) { setErr(e.message); return; }
      else setToast("You already voted on that report.");
    }
    setVoted((prev) => { const next = [...prev, r.id]; saveVoted(next); return next; });
    refresh();
  }

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);

  const b = BAND[advice?.band || "none"];
  const advisoryState = advice?.hold
    ? { cls: "stop", label: "Hold — Do not proceed" }
    : advice?.band && advice.band !== "none"
      ? { cls: "caution", label: "Proceed with caution" }
      : { cls: "proceed", label: "Clear to proceed" };

  return (
    <div className="rider">
      {!online && <div className="banner" role="status">Offline. Reports will be saved and sent later.</div>}
      {err && <div className="error" role="alert">{err}</div>}

      <div className="rider-grid">
        <div className="rider-col">
          {/* 5. TRAVEL ADVISORY */}
          <section className="card advice" style={{ "--c": b.color }} aria-live="polite">
            <div className="section-head">
              <h3>Travel advisory</h3>
              <div className="row" style={{ gap: 8 }}>
                {advice && <span className={`advisory-badge ${advisoryState.cls}`}>{advisoryState.label}</span>}
                <span className="speed">{Math.round(kmh)}<small> km/h</small></span>
              </div>
            </div>
            {loading && !advice ? (
              <p className="hint">Checking fog near you…</p>
            ) : !advice ? (
              <div className="empty-state">Travel advisory is currently unavailable.</div>
            ) : advice.hold ? (
              <>
                <div className="hold">HOLD</div>
                <p className="meta">Max safe speed: <strong>Hold (or &le; 15 km/h crawl if moving safely)</strong></p>
                <p>{advice.eta_note}</p>
              </>
            ) : advice.safe_pace_kmh ? (
              <>
                <div className="pace">Slow to {advice.safe_pace_kmh}<small> km/h</small></div>
                <p className="meta">Max safe speed limit: <strong>{advice.max_speed_kmh} km/h</strong></p>
                <p>{advice.eta_note}</p>
              </>
            ) : (
              <>
                <div className="pace ok">Keep your pace</div>
                {advice.max_speed_kmh != null && (
                  <p className="meta">Max safe speed limit: <strong>{advice.max_speed_kmh} km/h</strong></p>
                )}
                <p>{advice.eta_note}</p>
              </>
            )}
            {advice && (
              <>
                <p className="meta">
                  Nearest junction: <strong>{nearestJunctionName}</strong> ({advice.junction_id})
                </p>
                {advice.band && advice.band !== "none" && (
                  <div className={`fog-guidance ${advice.band === "very_dense" || advice.band === "dense" ? "severe" : "moderate"}`}>
                    <strong>
                      {advice.band === "very_dense"
                        ? "Dense fog safety guidance (visibility under 50 m)"
                        : advice.band === "dense"
                          ? "Dense fog safety guidance"
                          : "Fog safety guidance"}
                    </strong>
                    <p>
                      {advice.band === "very_dense"
                        ? "Pull over safely off the carriageway, switch on your hazard lights, and wait until visibility improves before riding."
                        : advice.band === "dense"
                          ? `Reduce your speed to ${advice.safe_pace_kmh ? `${advice.safe_pace_kmh} km/h` : "a safe pace (40 km/h or lower)"}, use low-beam headlights, and double your following distance.`
                          : `Maintain ${advice.safe_pace_kmh ? `a pace of ${advice.safe_pace_kmh} km/h or lower` : "a cautious pace"}, use low-beam headlights, and watch for slower vehicles ahead.`}
                    </p>
                    {advice.provenance !== "live" && (
                      <small>
                        Based on {PROV[advice.provenance]?.toLowerCase() || "sample"} conditions — not a confirmed live road measurement.
                      </small>
                    )}
                  </div>
                )}
              </>
            )}
            {advice?.distance_km != null && (
              <div className="status-grid" style={{ marginTop: 8 }}>
                <div className="stat-mini">
                  <span>Drop-off</span>
                  <b>{advice.dest_label || "Destination"}</b>
                </div>
                <div className="stat-mini">
                  <span>Distance</span>
                  <b>{advice.distance_km} km</b>
                </div>
                <div className="stat-mini">
                  <span>Estimated ETA</span>
                  <b>{advice.eta_minutes} min</b>
                </div>
                <div className="stat-mini">
                  <span>Delay due to fog</span>
                  <b>+{advice.fog_delay_min} min</b>
                </div>
              </div>
            )}
            <form className="inline" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); setDestPin(null); setDestAddress(addrInput.trim()); }}>
              <input
                type="text"
                aria-label="Drop-off address"
                placeholder="Drop-off address or lat, lng (e.g. Indiranagar, Bengaluru)"
                value={addrInput}
                onChange={(e) => setAddrInput(e.target.value)}
                style={{ flex: 1, minWidth: 180 }}
              />
              <button type="submit" disabled={!addrInput.trim()}>Get ETA</button>
              {destAddress && (
                <button type="button" onClick={() => { setAddrInput(""); setDestAddress(""); setDestPin(null); }}>Clear</button>
              )}
            </form>
          </section>

          {/* 1. LIVE FOG STATUS */}
          <section className="card" aria-live="polite">
            <div className="section-head">
              <h2>Live fog status</h2>
              {advice ? (
                <span className="prov">{PROV[advice.provenance]}</span>
              ) : (
                <span className="meta">Loading…</span>
              )}
            </div>
            {loading && !advice ? (
              <p className="hint">Loading live fog status…</p>
            ) : !advice ? (
              <div className="empty-state">No fog status data available right now.</div>
            ) : (
              <div className="status-grid">
                <div className="stat-mini">
                  <span>Visibility &amp; intensity</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 2 }}>
                    <span className="pill" style={{ background: b.color }}>{b.label}</span>
                    <b>{advice.label === "clear" ? "Clear" : "Foggy"}</b>
                  </div>
                </div>
                <div className="stat-mini">
                  <span>Recent reports (15m)</span>
                  <b>{others.length}</b>
                </div>
                <div className="stat-mini">
                  <span>Last updated</span>
                  <b>{formatTime(lastUpdated)}</b>
                </div>
                <div className="stat-mini">
                  <span>Data provenance</span>
                  <b>{PROV[advice.provenance] || "Unknown"}</b>
                </div>
              </div>
            )}
          </section>

          {/* 1b. LIVE READINGS: history log + graphs */}
          <LiveReadings pos={pos} />

          <RouteHistory trail={trail} demo={demoRide} onDemo={setDemoRide} loginAt={loginAt.current} junctions={nearby} />

          {/* 2. NEARBY JUNCTIONS + INTERACTIVE MAP */}
          <section className="card mapcard">
            <div style={{ padding: "16px 16px 10px" }}>
              <div className="section-head" style={{ marginBottom: 4 }}>
                <h2>Nearby junctions</h2>
                <span className="meta">{sortedNearby.length} monitored</span>
              </div>
              <p className="meta" style={{ margin: 0 }}>
                {gps === "live"
                  ? "Blue dot is you. Dots show fog at nearby junctions."
                  : "Tap the map to move yourself. Big dots show fog at junctions."}
              </p>
            </div>

            <RiderMap
              pos={pos}
              junctions={nearby}
              reports={others}
              riders={riders}
              nearestId={advice?.junction_id}
              routeCoords={advice?.route_coords}
              onMove={gps === "live" || demoRide ? undefined : setPos}
              trail={trail}
              onSelect={setSelJ}
              showHeat={heatOn}
            />
            <HeatBar metric="hazard" show={heatOn} onShow={setHeatOn} note="Colour = fog hazard near you (estimate between junctions)." />
            {selJ && <JunctionCard key={selJ} id={selJ} role="rider" onClose={() => setSelJ(null)} />}

            <div style={{ padding: "10px 16px 16px" }}>
              <p className="meta" style={{ marginTop: 0 }}>
                Dashed rings are anonymous fog reports from other riders in the last 15 minutes.
              </p>
              {loading && !sortedNearby.length ? (
                <p className="hint">Loading nearby junctions…</p>
              ) : !sortedNearby.length ? (
                <div className="empty-state">No nearby junctions found for this area.</div>
              ) : (
                <ul className="junction-list">
                  {sortedNearby.map((j) => {
                    const jb = BAND[j.band || "none"];
                    const isNearest = j.id === advice?.junction_id;
                    return (
                      <li key={j.id} className={`junction-item ${isNearest ? "nearest" : ""}`}>
                        <div className="junction-main">
                          <span className="junction-dot" style={{ background: jb.color }} aria-hidden="true" />
                          <div>
                            <b>{j.name}{isNearest ? " (Nearest)" : ""}</b>
                            <small>
                              {formatDistance(j.distance_km)} away · Updated {formatTime(j.updated_at || lastUpdated)}
                            </small>
                          </div>
                        </div>
                        <div className="junction-meta">
                          <span className="pill" style={{ background: jb.color }}>{jb.label}</span>
                          {j.provenance && <small>{PROV[j.provenance]}</small>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        <div className="rider-col">
          {/* REPORT FOG HERE */}
          <section className="card">
            <div className="section-head">
              <h2>Report a hazard here</h2>
              <span className={`advisory-badge ${stopped ? "proceed" : "caution"}`}>
                {stopped ? "Stopped · Ready" : `Moving (${Math.round(kmh)} km/h)`}
              </span>
            </div>
            <p className="hint">
              {stopped
                ? "You are stopped. Tap what you can see."
                : "Report buttons are disabled while moving, so you never report while riding."}
            </p>
            {demoRide && (
              <button type="button" className="pausebtn" onClick={() => { setPaused((x) => !x); setSpeed(0); }}>
                {paused ? "▶ Resume the ride" : "⏸ Stop the ride here to report"}
              </button>
            )}
            <div className="hazard-chips" role="radiogroup" aria-label="Hazard type">
              {HAZARDS.map((h) => (
                <button key={h.v} type="button" role="radio" aria-checked={hazard === h.v}
                  className={hazard === h.v ? "on" : ""} onClick={() => { setHazard(h.v); setSuggested(null); }}>
                  <span aria-hidden="true">{h.icon}</span> {h.label}
                </button>
              ))}
            </div>
            {!isRoad(hazard) && (
              <div className="camrow">
                <button type="button" disabled={submitting} onClick={() => setCamOpen((o) => !o)}>
                  {camOpen ? "Close camera" : "📷 Detect with camera"}
                </button>
                <small>Judges haze on your phone or laptop camera. Photos are never saved. A photo leaves your device only if you ask AWS to double-check it.</small>
              </div>
            )}
            {camOpen && !isRoad(hazard) && (
              <CameraCheck onClose={() => setCamOpen(false)} onUse={(v) => { setSuggested(v); setCamOpen(false); }} />
            )}
            {suggested && !isRoad(hazard) && (
              <p className="hint">Camera suggests <b>{VIS_LABEL[suggested]}</b>. Tap it below to send, or pick another.</p>
            )}
            <div className="reports">
              {isRoad(hazard) ? (
                <button disabled={!stopped || submitting} onClick={() => report("clear")} className="big v-lt200">
                  <strong>Report {HAZARD[hazard].label.toLowerCase()}</strong>
                  <span>{submitting ? "Sending…" : "Shown to nearby riders for 15 min"}</span>
                </button>
              ) : OPTIONS.map((o) => (
                <button
                  key={o.v}
                  disabled={!stopped || submitting}
                  onClick={() => report(o.v)}
                  className={`big v-${o.v}${suggested === o.v ? " suggested" : ""}`}
                >
                  <strong>{o.label}</strong>
                  <span>{submitting ? "Sending…" : suggested === o.v ? "camera suggestion" : o.sub}</span>
                </button>
              ))}
            </div>
            {reportConfirm && (
              <div className="confirm-box" role="status">
                {reportConfirm}
              </div>
            )}
          </section>

          {/* CHECK OTHER RIDERS' REPORTS */}
          <section className="card">
            <div className="section-head">
              <h2>Check nearby reports</h2>
              <span className="meta">{checkable.length} within 5 km</span>
            </div>
            <p className="hint">
              {stopped ? "Is it still like this? Your answer makes the map more trustworthy." : "Voting is disabled while moving."}
            </p>
            {!checkable.length ? (
              <div className="empty-state">No other reports near you right now.</div>
            ) : (
              <ul className="report-history">
                {checkable.map((r) => {
                  const done = voted.includes(r.id);
                  return (
                    <li key={r.id} className="report-item">
                      <div>
                        <b>{HAZARD[r.hazard]?.icon} {reportWhat(r.hazard || "fog", r.vis_class)}</b>
                        <small>
                          {formatDistance(r.distance_km)} away · {ago(r.age_s)}
                          {r.confirms > 0 && ` · ${r.confirms} confirmed`}{r.disputes > 0 && ` · ${r.disputes} disputed`}
                        </small>
                      </div>
                      {done ? <span className="sync-pill synced">Voted</span> : (
                        <div className="votes">
                          <button type="button" disabled={!stopped} onClick={() => vote(r, "confirm")}>Still here</button>
                          <button type="button" disabled={!stopped} onClick={() => vote(r, "dispute")}>Not here</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 3. OFFLINE REPORT STATUS */}
          <section className="card">
            <div className="section-head">
              <h2>Offline report status</h2>
              <span className={`advisory-badge ${online ? "proceed" : "caution"}`}>
                {online ? "Online" : "Offline"}
              </span>
            </div>
            <div className="status-grid">
              <div className="stat-mini">
                <span>Pending reports</span>
                <b>{queued}</b>
              </div>
              <div className="stat-mini">
                <span>Synced this session</span>
                <b>{syncedCount}</b>
              </div>
              <div className="stat-mini">
                <span>Connection</span>
                <b>{online ? "Connected" : "No network"}</b>
              </div>
              <div className="stat-mini">
                <span>Retry status</span>
                <b>{retryStatus}</b>
              </div>
            </div>
            {queued > 0 && online && (
              <button type="button" className="primary" style={{ marginTop: 12, width: "100%" }} onClick={sync}>
                Retry pending reports now
              </button>
            )}
          </section>

          {/* 4. MY FOG REPORTS */}
          <section className="card">
            <div className="section-head">
              <h2>My fog reports</h2>
              <span className="meta">{myReports.length} recorded</span>
            </div>
            {!myReports.length ? (
              <div className="empty-state">No fog reports submitted yet.</div>
            ) : (
              <ul className="report-history">
                {myReports.map((r) => (
                  <li key={r.id} className="report-item">
                    <div>
                      <b>{r.junctionName}</b>
                      <small>
                        {reportWhat(r.hazard || "fog", r.vis_class)} · {formatTime(r.timestamp)}
                      </small>
                    </div>
                    <span className={`sync-pill ${r.syncStatus === "Synced" ? "synced" : "pending"}`}>
                      {r.syncStatus}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* PRIVACY-PRESERVING LOCATION SHARING */}
          <section className="card">
            <label className="share">
              <input type="checkbox" checked={sharing} onChange={(e) => setSharing(e.target.checked)} />{" "}
              <strong>Share my live location</strong>
            </label>
            <p className="meta">{CONSENT}</p>
            {sharing && (
              <p className="meta">
                Sharing is on. {riders.length} other rider{riders.length === 1 ? "" : "s"} visible (blue dots; hollow = sample).
              </p>
            )}
          </section>

          {/* DEMO CONTROLS */}
          <section className="card dev">
            <div className="section-head">
              <h3>{gps === "live" ? "GPS live" : "Ride controls"}</h3>
              <span className="demo-tag">{gps === "live" && !usingMock ? "Live GPS" : "Sample ride"}</span>
            </div>
            <p className="meta">
              Speed {Math.round(kmh)} km/h · {demoRide ? "sample ride" : gps === "live" ? "from device GPS" : "GPS unavailable, sample speed"}
            </p>
            {gps !== "live" && (
              <label>
                Sample speed
                <input type="range" min="0" max="80" value={simSpeed} onChange={(e) => setSimSpeed(+e.target.value)} />
              </label>
            )}
            {usingMock && <p className="meta">Mock API active: junction and advisory data is sample data.</p>}
          </section>
        </div>
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
