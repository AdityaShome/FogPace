// Mock of the REST contract so the UI can be built without the backend ("A mocks these shapes").
// Deliberately simple: it is NOT the real roster engine. Every mock value is tagged "simulated".
import junctions from "./junctions.json";
import officers from "./officers.json";

const BANDS = ["none", "shallow", "moderate", "dense", "very_dense"];
// Deterministic for any number of junctions: band from a hash of the id, biased denser in the north.
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
const bandFor = (j) => {
  const north = Math.min(1, Math.max(0, (j.lat - 12.84) / 0.28));       // 0 south .. 1 north (Bengaluru box)
  const u = Math.min(0.999, hash(j.junction_id) * 0.7 + north * 0.3);
  return BANDS[u < 0.3 ? 0 : u < 0.5 ? 1 : u < 0.68 ? 2 : u < 0.85 ? 3 : 4];
};
const state = Object.fromEntries(junctions.map((j) => {
  const band = bandFor(j), k = BANDS.indexOf(band), h = hash("r" + j.junction_id);
  return [j.junction_id, { band, reports: k ? Math.round(h * k * 1.5) : 0, oldest: k ? 60 + Math.round(h * 600) : null }];
}));
// Mock live riders: ~40 simulated riders moving around Bengaluru, positions a function of time.
const BOX = [12.84, 13.12, 77.46, 77.78];
const refl = (x, lo, hi) => { const w = hi - lo, m = (((x - lo) % (2 * w)) + 2 * w) % (2 * w); return lo + (m <= w ? m : 2 * w - m); };
const simRiders = (t) => Array.from({ length: 40 }, (_, i) => {
  const h = (k) => hash(`${k}${i}`), v = h("v") < 0.15 ? 0 : 5 + h("s") * 30, a = h("a") * 2 * Math.PI, d = (v / 3.6) * t;
  return { label: `Rider ${1000 + i}`, lat: +refl(BOX[0] + h("y") * (BOX[1] - BOX[0]) + (d * Math.cos(a)) / 111320, BOX[0], BOX[1]).toFixed(4),
    lng: +refl(BOX[2] + h("x") * (BOX[3] - BOX[2]) + (d * Math.sin(a)) / 108500, BOX[2], BOX[3]).toFixed(4),
    speed_kmh: +v.toFixed(1), age_s: 0, moving: v >= 1, simulated: true };
});
const alerts = [{ id: "al_demo1", junction_id: "J3", band: "very_dense", swap: { out: "O1", in: "O6" }, status: "pending" }];
const SEED = [["rep_s1", 13.034, 77.594, "lt50", "fog", 120], ["rep_s2", 13.039, 77.601, "lt200", "smog", 300],
  ["rep_s3", 12.985, 77.61, "lt200", "fog", 600], ["rep_s4", 12.93, 77.62, "lt200", "rain", 60], ["rep_s5", 13.03, 77.59, "clear", "slippery", 200]];
const reports = SEED.map(([id, lat, lng, vis_class, hazard, age]) => ({ id, lat, lng, vis_class, hazard, confirms: id === "rep_s1" ? 2 : 0, disputes: 0, ts: Date.now() - age * 1e3 }));
const addedOfficers = [];
const CONDITIONS = { respiratory: "Asthma / breathing problem", heart: "Heart condition", eyesight: "Eyesight problem", diabetes: "Diabetes", other: "Other (see note)" };
let myOfficer = null, lastRoster = null;   // the signed-in officer's profile and the newest roster (mock only)
const saved = {};

const hazardOf = (band) => ({ none: 0.1, shallow: 0.3, moderate: 0.5, dense: 0.75, very_dense: 0.95 })[band];
const pace = { very_dense: [null, true], dense: [40, false], moderate: [60, false], shallow: [60, false], none: [null, false] };
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 150));

const CLASS_OF = { very_dense: "lt50", dense: "lt200", moderate: "lt200", shallow: "lt200", none: "clear" };
function detailOf(id, police) {
  const j = junctions.find((x) => x.junction_id === id), s = state[id];
  const h0 = new Date().getHours(), base = hazardOf(s.band);
  const forecast = Array.from({ length: 7 }, (_, i) => ({ hour: (h0 + i) % 24, hazard: +Math.min(1, base * (0.85 + 0.3 * Math.sin((h0 + i - 3) / 3.8))).toFixed(2) }));
  const [kmh, hold] = pace[s.band], cls = CLASS_OF[s.band], n = s.reports || 0;
  const d = {
    id, name: j.name, band: s.band, label: s.band === "none" ? "clear" : "fog", hazard: base, pm25: 55 + ([...id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 70),
    provenance: "simulated",
    why: s.band === "none" ? "No fog is reported here." : `${s.band.replace("_", " ")} fog: ${n} rider reports, humidity 90%.`.replace(/^./, (c) => c.toUpperCase()),
    reports: { total: n, by_class: n ? { [cls]: n } : {}, recent: Array.from({ length: Math.min(n, police ? 5 : 3) }, (_, i) => ({ vis_class: cls, age_s: 90 + i * 140 })) },
    forecast, safe_pace: { max_kmh: kmh, hold },
  };
  if (!police) return d;
  const fog = { none: 0, shallow: 0.25, moderate: 0.5, dense: 0.75, very_dense: 1 }[s.band] * 0.6;
  return { ...d, parts: { fog: +fog.toFixed(3), smog: 0.07, night: 0.1, total: +(fog + 0.17).toFixed(3) },
    station: { id: "S1", km: 3.1, vis_m: 800, rh: 90, pm25: d.pm25, age_s: 420 },
    posted: ["00:00", "01:00", "02:00"].map((slot, i) => ({ slot, officer_id: officers[i]?.id ?? null, name: officers[i]?.name ?? null, fitness: 0.7 - i * 0.05 })) };
}

// Mock live reading: the nearest junction's fog level with a slow, repeatable wiggle.
function mockReading({ lat, lng }) {
  const j = junctions.reduce((a, b) => (Math.hypot(a.lat - lat, a.lng - lng) < Math.hypot(b.lat - lat, b.lng - lng) ? a : b));
  const now = Date.now() / 1000, ph = [...j.junction_id].reduce((h, c) => h + c.charCodeAt(0), 0) * 0.37;
  const w = (k) => Math.sin(now / 47 + ph + k) * 0.65 + Math.sin(now / 11 + ph * 2 + k) * 0.25 + Math.sin(now / 3.1 + k) * 0.1;
  const band = state[j.junction_id].band, base = { none: 8, shallow: 28, moderate: 50, dense: 70, very_dense: 88 }[band];
  const pm25 = Math.max(5, (55 + ([...j.junction_id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 70)) * (1 + 0.14 * w(2)));
  const aqi = Math.round(pm25 <= 30 ? pm25 * 50 / 30 : pm25 <= 60 ? 51 + (pm25 - 30) * 49 / 30 : pm25 <= 90 ? 101 + (pm25 - 60) * 99 / 30 : pm25 <= 120 ? 201 + (pm25 - 90) * 99 / 30 : 301 + Math.min(pm25 - 120, 130) * 99 / 130);
  return { ts: Math.round(now * 10) / 10, junction_id: j.junction_id, junction: j.name, band, fog_pct: +Math.max(0, Math.min(100, base + 9 * w(1))).toFixed(1),
    visibility_m: Math.round(Math.max(20, 800 * (1 - 0.25 * w(1)))), pm25: +pm25.toFixed(1), aqi,
    aqi_label: aqi <= 50 ? "Good" : aqi <= 100 ? "Satisfactory" : aqi <= 200 ? "Moderate" : aqi <= 300 ? "Poor" : aqi <= 400 ? "Very poor" : "Severe",
    humidity: 90, provenance: "simulated", simulated: true };
}

export const mock = {
  async readings(q) { return delay(mockReading(q)); },
  async photoCheck() { throw new Error("The AWS photo check needs the backend (set VITE_API_URL)."); },
  async postReport({ lat, lng, vis_class, speed_kmh, hazard }) {
    if (speed_kmh > 5) throw Object.assign(new Error("Reports are accepted only when stopped"), { status: 400 });
    const id = "rep_" + Math.random().toString(16).slice(2, 8);
    const road = hazard === "slippery" || hazard === "waterlogging";
    reports.push({ id, lat, lng, vis_class: road ? "clear" : vis_class, hazard: hazard || "fog", confirms: 0, disputes: 0, ts: Date.now(), mine: true });
    return delay({ report_id: id, expires_at: new Date(Date.now() + 15 * 60e3).toISOString() });
  },
  async voteReport(id, vote) {
    const r = reports.find((x) => x.id === id);
    if (!r) throw Object.assign(new Error("Report not found or expired"), { status: 404 });
    if (r.mine || r.voted) throw Object.assign(new Error("You already voted on this report"), { status: 400 });
    r.voted = true;
    r[vote === "confirm" ? "confirms" : "disputes"] += 1;
    return delay({ report_id: id, confirms: r.confirms, disputes: r.disputes });
  },
  async advice({ lat, lng, speed_kmh, dest_address, dest_junction_id, dest_lat, dest_lng }) {
    const j = junctions.reduce((a, b) => (Math.hypot(a.lat - lat, a.lng - lng) < Math.hypot(b.lat - lat, b.lng - lng) ? a : b));
    const s = state[j.junction_id];
    const [kmh, hold] = pace[s.band];
    const dj = dest_junction_id ? junctions.find((x) => x.junction_id === dest_junction_id) : null;
    let dlat = dj ? dj.lat : dest_lat, dlng = dj ? dj.lng : dest_lng, destLabel = dj?.name;
    if (dest_address && dlat == null) {
      const m = dest_address.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (m) { dlat = +m[1]; dlng = +m[2]; destLabel = dest_address.trim(); }
      else {
        const hit = junctions.find((x) => x.name.toLowerCase().includes(dest_address.trim().toLowerCase()));
        const u = hash(dest_address.trim().toLowerCase());
        dlat = hit ? hit.lat : +(12.90 + u * 0.16).toFixed(4);
        dlng = hit ? hit.lng : +(77.50 + hash("x" + dest_address) * 0.18).toFixed(4);
        destLabel = hit ? hit.name : dest_address.trim();
      }
    }
    const extra = {};
    if (dlat != null && dlng != null) {
      const distKm = +(Math.hypot((dlat - lat) * 111, (dlng - lng) * 108) * 1.3).toFixed(2);
      const baseMin = +((distKm / 30) * 60).toFixed(1);
      const mult = s.band === "very_dense" ? 2.86 : s.band === "dense" ? 1.67 : s.band === "moderate" ? 1.28 : s.band === "shallow" ? 1.11 : 1;
      const etaMin = +(baseMin * mult).toFixed(1);
      Object.assign(extra, {
        dest_label: destLabel, dest_lat: dlat, dest_lng: dlng,
        distance_km: distKm, baseline_eta_min: baseMin, eta_minutes: etaMin,
        fog_delay_min: +(etaMin - baseMin).toFixed(1),
        route_source: "estimate", route_band: s.band, route_hold: hold,
        route_coords: [[lat, lng], [dlat, dlng]],
      });
    }
    return delay({
      junction_id: j.junction_id, band: s.band, label: s.band === "none" ? "clear" : "fog",
      safe_pace_kmh: kmh && kmh < speed_kmh ? kmh : null, max_speed_kmh: kmh, hold,
      eta_note: extra.eta_minutes != null
        ? `ETA ${extra.eta_minutes} min (${extra.distance_km} km, +${extra.fog_delay_min} min fog delay).`
        : hold ? "Very dense fog ahead: hold if you can do so safely. Enter a drop-off address for route ETA."
        : s.band === "none" ? "No fog reported near you." : "Fog ahead; enter a drop-off address for route ETA.",
      provenance: "simulated",
      ...extra,
    });
  },
  async shareLocation() { return delay({ ok: true, expires_in_s: 120 }); },
  async stopSharing() { return delay({ ok: true }); },
  async liveRiders() { return delay({ riders: simRiders(Date.now() / 1000) }); },
  async liveRidersPolice() { return delay({ riders: simRiders(Date.now() / 1000) }); },
  async reports() {
    const now = Date.now();
    return delay(reports.filter((r) => now - r.ts < 15 * 60e3 && r.disputes - r.confirms < 2)
      .map(({ id, lat, lng, vis_class, hazard, confirms, disputes, ts }) => ({ id, lat, lng, vis_class, hazard, confirms, disputes, age_s: (now - ts) / 1000 })));
  },
  async nearby() {
    return delay(junctions.map((j) => ({ id: j.junction_id, name: j.name, lat: j.lat, lng: j.lng,
      band: state[j.junction_id].band, label: state[j.junction_id].band === "none" ? "clear" : "fog", provenance: "simulated" })));
  },
  async junctions() {
    return delay(junctions.map((j) => {
      const s = state[j.junction_id];
      return { id: j.junction_id, name: j.name, lat: j.lat, lng: j.lng, hazard: hazardOf(s.band), band: s.band,
        label: s.band === "none" ? "clear" : "fog", pm25: 55 + ([...j.junction_id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 70), reports: s.reports, oldest_report_s: s.oldest, station_km: 3.1, provenance: "simulated" };
    }));
  },
  async junctionDetail(id) { return delay(detailOf(id, true)); },
  async riderJunctionDetail(id) { return delay(detailOf(id, false)); },
  async officers() {
    return delay([...officers, ...addedOfficers].map(({ id, name, tier, skill, exposure_today }) => ({ id, name, tier, skill, exposure_today, weights: saved[id] ?? null })));
  },
  async addOfficer(b) {
    const all = [...officers, ...addedOfficers];
    let n = all.length + 1;
    while (all.some((o) => o.id === `O${n}`)) n++;
    const o = { id: b.id || `O${n}`, name: b.name.trim(), age: b.age ?? 35, tier: b.tier || "standard", skill: +(b.skill ?? 0.75), exposure_today: +(b.exposure_today ?? 0), weights: null };
    addedOfficers.push(o);
    return delay({ id: o.id, name: o.name, tier: o.tier, skill: o.skill, exposure_today: o.exposure_today, weights: null });
  },
  async saveOfficerWeights(id, weights) { saved[id] = weights; return delay({ id, weights }); },
  async zonesCities() { return delay([{ id: "bengaluru", name: "Bengaluru", state: "Karnataka", fog_band: "moderate" }]); },
  async zonesCityJunctions() { return this.junctions(); },
  async zonesJunctions() { return delay({ zoom: 5, count: 0, truncated: false, junctions: [] }); },
  async roster({ slots, officer_ids, weights, tier_overrides, officer_weights }) {
    const js = (await this.junctions()).sort((a, b) => b.hazard - a.hazard);
    if (officer_ids.length < js.length) {
      const need = js.length - officer_ids.length;
      const ids = officer_ids;
      const partial = slots.flatMap((slot) => js.map((j, i) => ({ slot, junction_id: j.id, officer_id: ids[i] ?? null, fitness: ids[i] ? 0.6 : null, hazard: j.hazard })));
      return (lastRoster = {
        roster_id: "r_mock", feasible: false,
        unmet_rule: `coverage: ${js.length} junctions need an officer each slot, only ${officer_ids.length} officers`,
        assignments: [], metrics: null, stability_pct: null,
        diagnosis: { slot: null, junction_id: null, hazard: null, blocked: [], suggestions: [{ kind: "add_officer", officer_id: null, text: `Add at least ${need} more officer${need > 1 ? "s" : ""}, or reduce the number of junctions.` }] },
        partial_assignments: partial, unstaffed: partial.filter((a) => !a.officer_id).map(({ slot, junction_id }) => ({ slot, junction_id })),
      });
    }
    const pool = [...officers, ...addedOfficers].filter((o) => officer_ids.includes(o.id));
    const w = { skill: 0.25, ...(weights || {}) };
    const skillW = (o) => { const ow = (officer_weights || {})[o.id]; const own = ow === undefined ? saved[o.id] : ow; return own ? own.skill : w.skill; };
    const custom = pool.filter((o) => { const ow = (officer_weights || {})[o.id]; return (ow === undefined ? saved[o.id] : ow); }).map((o) => o.id);
    const fit = (o) => skillW(o) * o.skill + 0.333 * ({ standard: 1, sensitive: 0.5, restricted: 0 }[(tier_overrides || {})[o.id] || o.tier]) - 0.02 * o.exposure_today;
    const ranked = [...pool].sort((a, b) => fit(b) - fit(a));
    const assignments = slots.flatMap((slot, t) =>
      js.map((j, i) => {
        const o = ranked[(i + t) % ranked.length];
        return { slot, junction_id: j.id, officer_id: o.id, fitness: +(0.5 + fit(o) / 2).toFixed(2), hazard: j.hazard };
      }));
    return delay(lastRoster = { roster_id: "r_mock", feasible: true, unmet_rule: null, assignments,
      metrics: { max_exposure: 3.2, worst_post_h: 2, baseline: { max_exposure: 4.6, worst_post_h: 4 } }, stability_pct: 87, custom_weights: custom });
  },
  async me() { return delay({ linked: !!myOfficer, officer: myOfficer, conditions: CONDITIONS }); },
  async saveProfile({ name, tier = "standard", skill = 0.75, age = 35, officer_id, police_id, station, lat, lng, conditions = [], note }) {
    if (!name || !name.trim()) throw new Error("Enter your name");
    if ((lat == null) !== (lng == null)) throw new Error("Give both latitude and longitude for your base location");
    const t = conditions.length && tier === "standard" ? "sensitive" : tier;
    const extra = { police_id: police_id?.trim() || null, station: station?.trim() || null, home: lat == null ? null : { lat, lng },
      conditions: [...new Set(conditions)].sort(), health_note: note?.trim() || null };
    const pick = officer_id && [...officers, ...addedOfficers].find((o) => o.id === officer_id);
    myOfficer = myOfficer ? { ...myOfficer, name: name.trim(), age, tier: t, skill, ...extra }
      : pick ? { ...pick, name: name.trim(), ...extra }
      : { id: `O${officers.length + addedOfficers.length + 1}`, name: name.trim(), age, tier: t, skill, exposure_today: 0, ...extra };
    return delay({ linked: true, officer: myOfficer });
  },
  async myShift() {
    if (!myOfficer) throw Object.assign(new Error("No officer profile yet. Create your profile first."), { status: 404 });
    if (!lastRoster) return delay({ officer: myOfficer, home: myOfficer.home, station: myOfficer.station, roster_id: null, city: null, shifts: [], note: "No roster has been published yet." });
    const rows = (lastRoster.assignments.length ? lastRoster.assignments : lastRoster.partial_assignments).filter((a) => a.officer_id === myOfficer.id);
    const hour = new Date().getHours();
    const shifts = rows.sort((a, b) => a.slot.localeCompare(b.slot)).map((a) => {
      const j = junctions.find((x) => x.junction_id === a.junction_id || x.id === a.junction_id) || {};
      const h = parseInt(a.slot, 10);
      return { slot: a.slot, junction_id: a.junction_id, junction: j.name || a.junction_id, lat: j.lat, lng: j.lng, hazard: a.hazard, state: h === hour ? "now" : h < hour ? "earlier" : "later" };
    });
    const nxt = shifts.find((s) => s.state === "later"); if (nxt) nxt.state = "next";
    return delay({ officer: myOfficer, home: myOfficer.home, station: myOfficer.station, roster_id: lastRoster.roster_id, city: "bengaluru", feasible: lastRoster.feasible, shifts, note: shifts.length ? null : "You are not posted in the latest roster." });
  },
  async alerts() { return delay(alerts.map((a) => ({ ...a }))); },
  async decide(id, action) {
    const a = alerts.find((x) => x.id === id);
    a.status = action === "approve" ? "approved" : "dismissed";
    return delay({ status: a.status });
  },
};
