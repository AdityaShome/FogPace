"""One live reading for the rider's nearest junction: fog level, PM2.5 and AQI.

In real mode the numbers are the fused state (they move when reports or weather change).
In demo mode (FOGPACE_DEMO=1) a slow, repeatable wiggle is added on top so the live graph moves
during a demo. Those readings are flagged "simulated": true."""
import math
import os
import time

from fogpace_core import aqi_from_pm25, aqi_label

from . import service

BAND_FOG_PCT = {"none": 8, "shallow": 28, "moderate": 50, "dense": 70, "very_dense": 88}   # centres, so the demo wiggle has room both ways


def _wiggle(now, jid, seed):
    ph = (sum(ord(c) for c in jid) * 0.37 + seed) % 6.283
    return math.sin(now / 47 + ph) * 0.65 + math.sin(now / 11 + ph * 2) * 0.25 + math.sin(now / 3.1 + ph * 3) * 0.1


def reading_for(store, lat, lng, now=None, simulate=None):
    now = now or time.time()
    simulate = (os.getenv("FOGPACE_DEMO") == "1") if simulate is None else simulate
    j = service.nearest_junction(store, lat, lng)
    st = service.state_for(store, j, now)
    stn = service.station_for(store, j, now)
    jid = j["junction_id"]
    fog = float(BAND_FOG_PCT[st["band"]])
    vis = stn["vis_m"] if stn else None
    pm25 = st.get("pm25")
    rh = stn["rh"] if stn else None
    if simulate:
        fog = max(0.0, min(100.0, fog + 9 * _wiggle(now, jid, 1)))
        if pm25 is not None:
            pm25 = max(5.0, pm25 * (1 + 0.14 * _wiggle(now, jid, 2)))
        if vis is not None:
            vis = max(20.0, vis * (1 - 0.25 * _wiggle(now, jid, 1)))
    aqi = aqi_from_pm25(pm25)
    return {"ts": round(now, 1), "junction_id": jid, "junction": j["name"], "band": st["band"],
            "fog_pct": round(fog, 1), "visibility_m": None if vis is None else round(vis),
            "pm25": None if pm25 is None else round(pm25, 1), "aqi": aqi, "aqi_label": aqi_label(aqi),
            "humidity": None if rh is None else round(rh),
            "pm25_source": (stn or {}).get("pm25_src") or None, "provenance": st["provenance"], "simulated": bool(simulate)}
