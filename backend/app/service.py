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
