"""Opt-in live rider locations: consent-based, one record per session, no history.

A rider who switches sharing on sends {lat,lng,speed_kmh,session} every few seconds.
Only the latest point is kept (overwritten), rounded to 4 decimals, and it expires 120 s
after the last update. The server hands out an anonymous label ("Rider 417") per session
and never returns the session id. Fog reports are NOT linked to live riders."""
import hashlib
import math
import os
import random
import time

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from .auth import require

router = APIRouter()

LIVE_TTL_S = 120
SIMULATE = os.getenv("FOGPACE_DEMO") == "1"     # module flag: add ~150 simulated riders
SIM_COUNT = 150
BOX = (12.84, 13.12, 77.46, 77.78)              # lat_min, lat_max, lng_min, lng_max (Bengaluru)
_store = None                                    # tests/main may inject; else main.store


def get_store():
    if _store is not None:
        return _store
    from . import main
    return main.store


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_kmh: float = Field(ge=0, le=300)
    session: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


def label_for(session):
    n = int(hashlib.sha256(session.encode()).hexdigest()[:8], 16)
    return f"Rider {100 + n % 900}"


def _reflect(x, lo, hi):
    w = hi - lo
    m = (x - lo) % (2 * w)
    return lo + (m if m <= w else 2 * w - m)


def _make_sim():
    out = []
    for i in range(SIM_COUNT):
        r = random.Random(i * 7919 + 13)
        out.append({"i": i, "lat": r.uniform(BOX[0], BOX[1]), "lng": r.uniform(BOX[2], BOX[3]),
                    "heading": r.uniform(0, 2 * math.pi),
                    "speed": 0.0 if r.random() < 0.2 else r.uniform(3, 35)})
    return out


_SIM = _make_sim()


def simulated_riders(now):
    res = []
    for s in _SIM:
        d_m = s["speed"] / 3.6 * now
        lat = _reflect(s["lat"] + d_m * math.cos(s["heading"]) / 111320, BOX[0], BOX[1])
        lng = _reflect(s["lng"] + d_m * math.sin(s["heading"]) / (111320 * math.cos(math.radians(13.0))), BOX[2], BOX[3])
        res.append({"label": f"Rider {1000 + s['i']}", "lat": round(lat, 4), "lng": round(lng, 4),
                    "speed_kmh": round(s["speed"], 1), "age_s": 0, "moving": s["speed"] >= 1, "simulated": True})
    return res


def _riders(exclude=None, now=None):
    now = now if now is not None else time.time()
    out = []
    for r in get_store().list_live(now):
        if exclude and r["session"] == exclude:
            continue
        out.append({"label": r["label"], "lat": r["lat"], "lng": r["lng"], "speed_kmh": r["speed_kmh"],
                    "age_s": round(max(0, now - r["updated_at"]), 1), "moving": r["speed_kmh"] >= 1,
                    "simulated": False})
    if SIMULATE:
        out += simulated_riders(now)
    return {"riders": out}


@router.post("/rider/location")
def post_location(body: LocationIn, _=Depends(require("rider"))):
    now = time.time()
    get_store().put_live(body.session, label_for(body.session), round(body.lat, 4), round(body.lng, 4),
                         round(body.speed_kmh, 1), now)
    return {"ok": True, "expires_in_s": LIVE_TTL_S}


@router.delete("/rider/location")
def delete_location(session: str = Query(min_length=8, max_length=64), _=Depends(require("rider"))):
    get_store().delete_live(session)
    return {"ok": True}


@router.get("/rider/live")
def rider_live(session: str = Query(None, max_length=64), _=Depends(require("rider"))):
    return _riders(exclude=session)


@router.get("/live/riders")
def police_live(_=Depends(require("police"))):
    return _riders()
