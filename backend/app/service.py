"""Glue between the store and the core engine (backend <-> core function calls)."""
import math
import time

from fogpace_core import fuse, hazard, live_alert

STATION_KM_DEFAULT = 5.0   # demo: stations are assumed near their junctions


def haversine_km(lat1, lng1, lat2, lng2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def nearest_junction(store, lat, lng):
    return min(store.list_junctions(), key=lambda j: haversine_km(lat, lng, j["lat"], j["lng"]))


def station_for(store, junction, now):
    obs = store.latest_station(junction["station_id"])
    if not obs:
        return None
    return {"vis_m": obs["vis_m"], "rh": obs["rh"], "pm25": obs["pm25"],
            "dist_km": junction.get("station_km", STATION_KM_DEFAULT), "age_s": now - obs["ts"]}


def fuse_junction(store, junction, now=None):
    now = now or time.time()
    reports = store.live_reports(junction["junction_id"], now)
    station = station_for(store, junction, now)
    state = fuse(reports, station)
    provenance = "live" if state["confidence"] == "ok" else "estimate"
    return {**state, "pm25": station["pm25"] if station else None,
            "n_reports": len(reports), "oldest_report_s": max((r["age_s"] for r in reports), default=None),
            "station_km": station["dist_km"] if station else None, "provenance": provenance}


def state_for(store, junction, now=None):
    """Saved junction state, or a fresh one (fused + scored) if the fusion job has not run yet."""
    st = store.get_junction_state(junction["junction_id"])
    if st:
        return st
    now = now or time.time()
    hour = time.gmtime(now).tm_hour
    st = fuse_junction(store, junction, now)
    st["score"] = hazard(st, [hour], now_hour=hour)[0]
    return st


def run_fusion(store, now=None):
    """Fusion job (every 5 min): writes junction_state, raises live alerts."""
    now = now or time.time()
    hour = time.gmtime(now).tm_hour
    for j in store.list_junctions():
        jid = j["junction_id"]
        st = fuse_junction(store, j, now)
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
    hour = time.gmtime(now).tm_hour
    hours = [slot_hour(s) for s in slots]
    out = {}
    for j in store.list_junctions():
        jid = j["junction_id"]
        st = state_for(store, j)
        out[jid] = hazard(st, hours, now_hour=hour)
    return out
