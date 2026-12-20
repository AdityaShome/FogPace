// Demo ride: a made-up route for the rider's trip history, so the app has a past route and a live moving dot
// without anyone driving around. Everything here is simulated and labelled that way in the UI.
// Pure functions (no browser APIs) so they are unit-tested, and the mobile app uses the same code.

// A loop through north and central Bengaluru (Hebbal -> Mekhri Circle -> Malleswaram -> Majestic -> MG Road -> Indiranagar -> back).
export const LOOP = [
  { name: "Hebbal Flyover", lat: 13.0358, lng: 77.597 },
  { name: "Mekhri Circle", lat: 13.0131, lng: 77.5817 },
  { name: "Malleswaram 18th Cross", lat: 13.0035, lng: 77.5707 },
  { name: "Majestic", lat: 12.9772, lng: 77.5726 },
  { name: "Cubbon Park", lat: 12.9763, lng: 77.5929 },
  { name: "MG Road", lat: 12.9756, lng: 77.6068 },
  { name: "Indiranagar 100ft Rd", lat: 12.9784, lng: 77.6408 },
  { name: "Old Airport Road", lat: 12.9609, lng: 77.6485 },
  { name: "Domlur", lat: 12.9609, lng: 77.6387 },
  { name: "Richmond Circle", lat: 12.9632, lng: 77.5956 },
  { name: "Cantonment", lat: 12.9952, lng: 77.5993 },
  { name: "Palace Grounds", lat: 13.0072, lng: 77.5878 },
];

const R = 6371000, rad = Math.PI / 180;
export function distM(a, b) {
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function geometry(loop) {
  const segs = loop.map((p, i) => ({ a: p, b: loop[(i + 1) % loop.length], len: distM(p, loop[(i + 1) % loop.length]) }));
  let acc = 0;
  for (const s of segs) { s.start = acc; acc += s.len; }
  return { segs, total: acc };
}

export function posAt(geo, s) {
  const d = ((s % geo.total) + geo.total) % geo.total;
  const seg = geo.segs.find((x) => d < x.start + x.len) || geo.segs[geo.segs.length - 1];
  const f = (d - seg.start) / seg.len;
  return { lat: seg.a.lat + (seg.b.lat - seg.a.lat) * f, lng: seg.a.lng + (seg.b.lng - seg.a.lng) * f, seg };
}

const DWELL_S = 25;   // waiting at a junction
/** Speed in m/s: cruises, slows towards the next junction and into traffic. */
function speedMs(geo, s, tSec) {
  const d = ((s % geo.total) + geo.total) % geo.total;
  const seg = geo.segs.find((x) => d < x.start + x.len) || geo.segs[geo.segs.length - 1];
  const toEnd = seg.start + seg.len - d, fromStart = d - seg.start;
  const base = 6.2 + 1.6 * Math.sin(tSec / 90) + 0.8 * Math.sin(tSec / 23);       // about 20 to 30 km/h
  return Math.max(1.2, base * Math.min(1, toEnd / 120, 0.35 + fromStart / 90));
}

export function newRide(startS = 0, loop = LOOP) {
  const geo = geometry(loop);
  return { geo, s: startS, t: 0, dwell: 0, atSeg: posAt(geo, startS).seg };
}

/** Advance by dt seconds. Returns {lat,lng,speed_kmh}. */
export function stepRide(r, dt) {
  r.t += dt;
  const here = posAt(r.geo, r.s);
  if (r.dwell > 0) {
    r.dwell -= dt;
    return { lat: here.lat, lng: here.lng, speed_kmh: 0 };
  }
  const v = speedMs(r.geo, r.s, r.t);
  const next = r.s + v * dt;
  const p = posAt(r.geo, next);
  if (p.seg !== r.atSeg) {            // crossed a junction: stop there for a while
    r.atSeg = p.seg;
    r.s = p.seg.start;
    r.dwell = DWELL_S;
    const q = posAt(r.geo, r.s);
    return { lat: q.lat, lng: q.lng, speed_kmh: 0 };
  }
  r.s = next;
  return { lat: p.lat, lng: p.lng, speed_kmh: +(v * 3.6).toFixed(1) };
}

/** A past route that ends now: `minutes` of riding, one point every `every` seconds. Returns { ride, points }. */
export function pastRoute(nowMs, minutes = 45, every = 10) {
  const r = newRide(0);
  const n = Math.round((minutes * 60) / every);
  const points = [];
  for (let i = 0; i < n; i++) {
    const p = stepRide(r, every);
    points.push({ ...p, ts: nowMs - (n - 1 - i) * every * 1000 });
  }
  return { ride: r, points };
}

/** Distance, time, speeds and stops for a list of {lat,lng,speed_kmh,ts}. */
export function routeStats(points) {
  if (points.length < 2) return { km: 0, minutes: 0, avgKmh: 0, maxKmh: 0, stops: 0 };
  let m = 0, stops = 0, wasStopped = false, moving = 0;
  for (let i = 1; i < points.length; i++) {
    m += distM(points[i - 1], points[i]);
    const st = points[i].speed_kmh < 1;
    if (st && !wasStopped) stops++;
    wasStopped = st;
    if (!st) moving += (points[i].ts - points[i - 1].ts) / 1000;
  }
  const minutes = (points[points.length - 1].ts - points[0].ts) / 60000;
  return { km: m / 1000, minutes, avgKmh: moving ? (m / moving) * 3.6 : 0, maxKmh: Math.max(...points.map((p) => p.speed_kmh)), stops };
}

/** Which named junctions the route passed, in order, with the time of the closest point. */
export function placesPassed(points, places, withinM = 450) {
  const out = [];
  for (const p of points) {
    let best = null;
    for (const pl of places) {
      const d = distM(p, pl);
      if (d <= withinM && (!best || d < best.d)) best = { pl, d };
    }
    if (best && out[out.length - 1]?.name !== best.pl.name) out.push({ name: best.pl.name, ts: p.ts });
  }
  return out;
}
