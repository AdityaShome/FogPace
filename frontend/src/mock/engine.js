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
const reports = [];
const addedOfficers = [];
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

export const mock = {
  async postReport({ lat, lng, vis_class, speed_kmh }) {
    if (speed_kmh > 5) throw Object.assign(new Error("Reports are accepted only when stopped"), { status: 400 });
    reports.push({ lat, lng, vis_class });
    return delay({ report_id: "rep_" + Math.random().toString(16).slice(2, 8), expires_at: new Date(Date.now() + 15 * 60e3).toISOString() });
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
    return delay([
      { lat: 13.034, lng: 77.594, vis_class: "lt50", age_s: 120 }, { lat: 13.039, lng: 77.601, vis_class: "lt200", age_s: 300 },
      { lat: 12.985, lng: 77.61, vis_class: "lt200", age_s: 600 }, { lat: 12.93, lng: 77.62, vis_class: "lt200", age_s: 60 },
    ]);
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
      return {
        roster_id: "r_mock", feasible: false,
        unmet_rule: `coverage: ${js.length} junctions need an officer each slot, only ${officer_ids.length} officers`,
        assignments: [], metrics: null, stability_pct: null,
        diagnosis: { slot: null, junction_id: null, hazard: null, blocked: [], suggestions: [{ kind: "add_officer", officer_id: null, text: `Add at least ${need} more officer${need > 1 ? "s" : ""}, or reduce the number of junctions.` }] },
        partial_assignments: partial, unstaffed: partial.filter((a) => !a.officer_id).map(({ slot, junction_id }) => ({ slot, junction_id })),
      };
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
    return delay({ roster_id: "r_mock", feasible: true, unmet_rule: null, assignments,
      metrics: { max_exposure: 3.2, worst_post_h: 2, baseline: { max_exposure: 4.6, worst_post_h: 4 } }, stability_pct: 87, custom_weights: custom });
  },
  async alerts() { return delay(alerts.map((a) => ({ ...a }))); },
  async decide(id, action) {
    const a = alerts.find((x) => x.id === id);
    a.status = action === "approve" ? "approved" : "dismissed";
    return delay({ status: a.status });
  },
};
