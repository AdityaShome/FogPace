"""Glue between the store and the core engine (backend <-> core function calls)."""
from datetime import datetime
import math
import os
import time
from zoneinfo import ZoneInfo

import httpx

from fogpace_core import band_to_vis_m, fuse, hazard, live_alert, safe_pace

TZ = ZoneInfo(os.getenv("FOGPACE_TZ", "Asia/Kolkata"))
OSRM_URL = os.getenv("FOGPACE_OSRM_URL", "https://router.project-osrm.org/route/v1/driving")
NOMINATIM_URL = os.getenv("FOGPACE_GEOCODE_URL", "https://nominatim.openstreetmap.org/search")
FOG_FACTOR = {"none": 1.0, "shallow": 0.90, "moderate": 0.78, "dense": 0.60, "very_dense": 0.35}
VERY_DENSE_MAX_KMH = 15.0
BAND_ORDER = ("none", "shallow", "moderate", "dense", "very_dense")
_CACHE = {}
_ROUTE_CACHE = {}
_GEO_CACHE = {}


def local_hour(now):
    return datetime.fromtimestamp(now, TZ).hour


def _cached(store, kind, ttl, loader):
    k = (id(store), kind)
    hit = _CACHE.get(k)
    if hit and time.monotonic() < hit[0]:
        return hit[1]
    val = loader()
    if val:
        _CACHE[k] = (time.monotonic() + ttl, val)
    return val


def cached_junctions(store, ttl=300):
    return _cached(store, "junctions", ttl, store.list_junctions)


STATION_KM_DEFAULT = 5.0   # demo: stations are assumed near their junctions


def haversine_km(lat1, lng1, lat2, lng2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def nearest_junction(store, lat, lng):
    return min(cached_junctions(store), key=lambda j: haversine_km(lat, lng, j["lat"], j["lng"]))


def station_for(store, junction, now, obs_cache=None):
    sid = junction["station_id"]
    if obs_cache is not None and sid in obs_cache:
        obs = obs_cache[sid]
    else:
        obs = store.latest_station(sid)
        if obs_cache is not None:
            obs_cache[sid] = obs
    if not obs:
        return None
    return {"vis_m": obs["vis_m"], "rh": obs["rh"], "pm25": obs["pm25"],
            "dist_km": junction.get("station_km", STATION_KM_DEFAULT), "age_s": now - obs["ts"]}


def fuse_junction(store, junction, now=None, obs_cache=None):
    now = now or time.time()
    reports = store.live_reports(junction["junction_id"], now)
    station = station_for(store, junction, now, obs_cache=obs_cache)
    state = fuse(reports, station)
    provenance = "live" if state["confidence"] == "ok" else "estimate"
    return {**state, "pm25": station["pm25"] if station else None,
            "n_reports": len(reports), "oldest_report_s": max((r["age_s"] for r in reports), default=None),
            "station_km": station["dist_km"] if station else None, "provenance": provenance}


def state_for(store, junction, now=None, obs_cache=None):
    """Saved junction state, or a fresh one (fused + scored) if the fusion job has not run yet."""
    st = store.get_junction_state(junction["junction_id"])
    if st:
        return st
    now = now or time.time()
    hour = local_hour(now)
    st = fuse_junction(store, junction, now, obs_cache=obs_cache)
    st["score"] = hazard(st, [hour], now_hour=hour)[0]
    return st


def states_for_all(store, junctions, now=None, ttl=15):
    """Load all junction states in 1 batch read (with a short warm-container cache)."""
    def load():
        saved = store.list_junction_states()
        t = now or time.time()
        hour = local_hour(t)
        obs_cache, out = {}, {}
        for j in junctions:
            jid = j["junction_id"]
            st = saved.get(jid)
            if not st:
                st = fuse_junction(store, j, t, obs_cache=obs_cache)
                st["score"] = hazard(st, [hour], now_hour=hour)[0]
            out[jid] = st
        return out
    return load() if now is not None else _cached(store, "states", ttl, load)


def run_fusion(store, now=None):
    """Fusion job (every 5 min): writes junction_state, raises live alerts."""
    _CACHE.pop((id(store), "states"), None)
    now = now or time.time()
    hour = local_hour(now)
    obs_cache = {}
    for j in cached_junctions(store):
        jid = j["junction_id"]
        st = fuse_junction(store, j, now, obs_cache=obs_cache)
        st["score"] = hazard(st, [hour], now_hour=hour)[0]
        st["updated_at"] = now
        store.put_junction_state(jid, st)
        _maybe_alert(store, jid, st)


def _maybe_alert(store, jid, st):
    latest = store.latest_roster()
    if latest is None or store.open_alert_for(jid):
        return
    # an officer already proposed in a pending swap cannot be proposed again
    busy = {x for a in store.list_alerts() if a["status"] == "pending"
            for x in (a["swap"]["out"], a["swap"]["in"])}
    out = live_alert(latest, {"junction_id": jid, "band": st["band"], "confidence": st["confidence"]},
                     officers=store.list_officers(), exclude=busy)
    if out:
        store.put_alert(jid, st["band"], out["swap"])


def slot_hour(slot):
    return int(slot.split(":")[0]) % 24


def junction_scores(store, slots, now=None):
    now = now or time.time()
    hour = local_hour(now)
    hours = [slot_hour(s) for s in slots]
    junctions = cached_junctions(store)
    states = states_for_all(store, junctions, now=now)
    return {j["junction_id"]: hazard(states[j["junction_id"]], hours, now_hour=hour) for j in junctions}


def _subdivide(coords, max_step_km=0.5):
    out = [coords[0]]
    for (a_lat, a_lng), (b_lat, b_lng) in zip(coords, coords[1:]):
        d = haversine_km(a_lat, a_lng, b_lat, b_lng)
        n = max(1, math.ceil(d / max_step_km))
        for k in range(1, n + 1):
            t = k / n
            out.append([round(a_lat + (b_lat - a_lat) * t, 5), round(a_lng + (b_lng - a_lng) * t, 5)])
    return out


def fetch_route(lat1, lng1, lat2, lng2, client=None):
    """Real road route from OSRM (no key); falls back to Haversine x 1.3 if unreachable."""
    key = (round(lat1, 4), round(lng1, 4), round(lat2, 4), round(lng2, 4))
    if client is None:
        hit = _ROUTE_CACHE.get(key)
        if hit and time.monotonic() < hit[0]:
            return hit[1]
    if haversine_km(lat1, lng1, lat2, lng2) < 0.01:
        return {"distance_km": 0.0, "baseline_s": 0.0, "coords": [[lat1, lng1]], "route_source": "osrm"}
    res = None
    try:
        own = client is None
        c = client or httpx.Client(timeout=5.0)
        try:
            r = c.get(f"{OSRM_URL}/{lng1},{lat1};{lng2},{lat2}",
                      params={"overview": "full", "geometries": "geojson"})
            r.raise_for_status()
            route = r.json()["routes"][0]
            coords = [[p[1], p[0]] for p in route["geometry"]["coordinates"]]
            res = {"distance_km": route["distance"] / 1000.0, "baseline_s": float(route["duration"]),
                   "coords": coords, "route_source": "osrm"}
        finally:
            if own:
                c.close()
    except Exception:
        dist_km = haversine_km(lat1, lng1, lat2, lng2) * 1.3
        res = {"distance_km": dist_km, "baseline_s": dist_km / 30.0 * 3600.0,
               "coords": [[lat1, lng1], [lat2, lng2]], "route_source": "estimate"}
    if client is None and res["route_source"] == "osrm":
        if len(_ROUTE_CACHE) > 256:
            _ROUTE_CACHE.clear()
        _ROUTE_CACHE[key] = (time.monotonic() + 300, res)
    return res


def route_eta(store, lat1, lng1, lat2, lng2, client=None):
    """Adjust real road route ETA using FogPace junction states along the path."""
    rt = fetch_route(lat1, lng1, lat2, lng2, client=client)
    dist_km, base_s, raw_coords = rt["distance_km"], rt["baseline_s"], rt["coords"]
    if dist_km <= 0 or len(raw_coords) < 2:
        return {"distance_km": 0.0, "baseline_eta_min": 0.0, "eta_minutes": 0.0, "fog_delay_min": 0.0,
                "route_source": rt["route_source"], "route_band": "none", "route_hold": False,
                "hold_junction": None, "route_coords": raw_coords}
    pts = _subdivide(raw_coords)
    segs = [((a, b), haversine_km(a[0], a[1], b[0], b[1])) for a, b in zip(pts, pts[1:])]
    geom_km = sum(d for _, d in segs) or 1e-6
    base_kmh = dist_km / (base_s / 3600.0) if base_s > 0 else 30.0
    juncs = cached_junctions(store)
    states = states_for_all(store, juncs)
    worst_idx, hold_j, fog_s = 0, None, 0.0
    for (a, b), d_seg in segs:
        if d_seg <= 0:
            continue
        mlat, mlng = (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0
        nearest = min(juncs, key=lambda j: haversine_km(mlat, mlng, j["lat"], j["lng"]))
        band = states[nearest["junction_id"]]["band"] if haversine_km(mlat, mlng, nearest["lat"], nearest["lng"]) <= 1.5 else "none"
        worst_idx = max(worst_idx, BAND_ORDER.index(band))
        pace = safe_pace(band_to_vis_m(band))
        if pace["hold"]:
            hold_j = hold_j or nearest["name"]
            eff_kmh = min(base_kmh * FOG_FACTOR[band], VERY_DENSE_MAX_KMH)
        else:
            eff_kmh = base_kmh * FOG_FACTOR[band]
            if pace["max_kmh"] is not None:
                eff_kmh = min(eff_kmh, pace["max_kmh"])
        fog_s += (d_seg * (dist_km / geom_km)) / max(eff_kmh, 1.0) * 3600.0
    base_min = round(base_s / 60.0, 1)
    eta_min = round(max(fog_s / 60.0, base_min), 1)
    delay_min = round(max(0.0, eta_min - base_min), 1)
    step = max(1, len(raw_coords) // 80)
    sampled = raw_coords[::step]
    if sampled[-1] != raw_coords[-1]:
        sampled.append(raw_coords[-1])
    return {"distance_km": round(dist_km, 2), "baseline_eta_min": base_min, "eta_minutes": eta_min,
            "fog_delay_min": delay_min, "route_source": rt["route_source"],
            "route_band": BAND_ORDER[worst_idx], "route_hold": bool(hold_j),
            "hold_junction": hold_j, "route_coords": sampled}


def geocode_address(store, query, near_lat=None, near_lng=None, client=None):
    """Resolve a drop-off address (or 'lat, lng') via Nominatim, with local junction fallback."""
    q = " ".join((query or "").strip().split())
    if not q:
        return None
    parts = [p.strip() for p in q.split(",")]
    if len(parts) == 2:
        try:
            lat, lng = float(parts[0]), float(parts[1])
            if -90 <= lat <= 90 and -180 <= lng <= 180:
                return {"lat": lat, "lng": lng, "label": f"{lat:.4f}, {lng:.4f}"}
        except ValueError:
            pass
    key = q.lower()
    if client is None:
        hit = _GEO_CACHE.get(key)
        if hit and time.monotonic() < hit[0]:
            return hit[1]
    res = None
    try:
        params = {"q": q, "format": "jsonv2", "limit": 1, "countrycodes": "in"}
        if near_lat is not None and near_lng is not None:
            params["viewbox"] = f"{near_lng - 0.5},{near_lat + 0.5},{near_lng + 0.5},{near_lat - 0.5}"
        own = client is None
        c = client or httpx.Client(timeout=6.0)
        try:
            r = c.get(NOMINATIM_URL, params=params, headers={"User-Agent": "FogPace/0.1"})
            r.raise_for_status()
            rows = r.json()
            if (not rows and "," not in q and near_lat is not None and near_lng is not None
                    and 12.7 <= near_lat <= 13.3 and 77.3 <= near_lng <= 77.9):
                r2 = c.get(NOMINATIM_URL, params={**params, "q": f"{q}, Bengaluru"},
                           headers={"User-Agent": "FogPace/0.1"})
                r2.raise_for_status()
                rows = r2.json()
            if rows:
                label = ", ".join(s.strip() for s in rows[0].get("display_name", q).split(",")[:2]) or q
                res = {"lat": float(rows[0]["lat"]), "lng": float(rows[0]["lon"]), "label": label}
        finally:
            if own:
                c.close()
    except Exception:
        pass
    if not res:
        ql = q.lower()
        match = next((j for j in cached_junctions(store) if ql in j["name"].lower() or ql == j["junction_id"].lower()), None)
        if match:
            res = {"lat": match["lat"], "lng": match["lng"], "label": match["name"]}
    if res and client is None:
        if len(_GEO_CACHE) > 256:
            _GEO_CACHE.clear()
        _GEO_CACHE[key] = (time.monotonic() + 3600, res)
    return res


def _why(j, st, n_by_class, station):
    """One plain sentence that says why the junction has this score."""
    band = st["band"].replace("_", " ")
    n = sum(n_by_class.values())
    if st["band"] == "none":
        base = "No fog is reported here" + (f" ({n} fresh rider report{'s' if n != 1 else ''})." if n else ".")
    else:
        worst = next((k for k in ("lt50", "lt200", "clear") if n_by_class.get(k)), None)
        who = f"{n} rider report{'s' if n != 1 else ''} (lowest: {worst.replace('lt', '<') + ' m' if worst and worst != 'clear' else 'clear'})" if n else "Weather station data only"
        base = f"{band.capitalize()} fog: {who}"
        if station and station.get("rh") is not None:
            base += f", humidity {round(station['rh'])}%"
        base += "."
    pm = st.get("pm25")
    if pm is not None and pm >= 90:
        base += f" Air is also polluted (PM2.5 {round(pm)})."
    return base


def junction_detail(store, jid, now=None, ahead=6):
    """Everything the map card shows for one junction."""
    from fogpace_core import explain, safe_pace, band_to_vis_m
    now = now or time.time()
    j = next((x for x in cached_junctions(store) if x["junction_id"] == jid), None)
    if j is None:
        return None
    st = state_for(store, j, now)
    hour = local_hour(now)
    hours = [(hour + i) % 24 for i in range(ahead + 1)]
    scores = hazard(st, hours, now_hour=hour)
    reps = sorted(store.live_reports(jid, now), key=lambda r: r["age_s"])
    by_class = {}
    for r in reps:
        by_class[r["vis_class"]] = by_class.get(r["vis_class"], 0) + 1
    station = station_for(store, j, now)
    pace = safe_pace(band_to_vis_m(st["band"]))
    posted = []
    ro = store.latest_roster()
    if ro:
        names = {o["id"]: o["name"] for o in store.list_officers()}
        rows = ro.get("assignments") or ro.get("partial_assignments") or []
        posted = [{"slot": a["slot"], "officer_id": a["officer_id"], "name": names.get(a["officer_id"]),
                   "fitness": a.get("fitness")} for a in rows if a["junction_id"] == jid]
    return {
        "id": jid, "name": j["name"], "band": st["band"], "label": st["label"], "hazard": st["score"],
        "pm25": st.get("pm25"), "provenance": st["provenance"],
        "why": _why(j, st, by_class, station),
        "parts": explain(st, hour, now_hour=hour),
        "reports": {"total": len(reps), "by_class": by_class,
                    "recent": [{"vis_class": r["vis_class"], "age_s": round(r["age_s"])} for r in reps[:5]]},
        "station": None if not station else {"id": j["station_id"], "km": station["dist_km"], "vis_m": station["vis_m"],
                                              "rh": station["rh"], "pm25": station["pm25"], "age_s": round(station["age_s"])},
        "forecast": [{"hour": h, "hazard": s} for h, s in zip(hours, scores)],
        "safe_pace": pace,
        "posted": posted,
    }
