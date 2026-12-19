"""Glue between the store and the core engine (backend <-> core function calls)."""
from datetime import datetime
import math
import os
import time
from zoneinfo import ZoneInfo

from fogpace_core import fuse, hazard, live_alert

TZ = ZoneInfo(os.getenv("FOGPACE_TZ", "Asia/Kolkata"))
_CACHE = {}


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
