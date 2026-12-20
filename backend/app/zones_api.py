"""Zone data endpoints (police only): live Open-Meteo weather when hour is current, simulated fallback."""
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
import httpx

from fogpace_core import band_from_vis, hazard, zones

from . import service
from .auth import require
from .station_fetcher import AIR, WEATHER

router = APIRouter()
_LIVE_CACHE = {"exp": 0.0, "data": {}}


def fetch_cities_weather(client=None, ttl=900):
    """Fetch current visibility, RH, and PM2.5 for all zones.CITIES in 2 batch HTTP calls."""
    now = time.monotonic()
    if client is None and _LIVE_CACHE["data"] and now < _LIVE_CACHE["exp"]:
        return _LIVE_CACHE["data"]
    lats = ",".join(str(c["lat"]) for c in zones.CITIES)
    lngs = ",".join(str(c["lng"]) for c in zones.CITIES)
    out = {}
    try:
        own = client is None
        c = client or httpx.Client(timeout=4.0)
        try:
            w = c.get(WEATHER, params={"latitude": lats, "longitude": lngs,
                                       "current": "visibility,relative_humidity_2m"}).json()
            a = c.get(AIR, params={"latitude": lats, "longitude": lngs, "current": "pm2_5"}).json()
            w_rows = w if isinstance(w, list) else [w]
            a_rows = a if isinstance(a, list) else [a]
            for city, wr, ar in zip(zones.CITIES, w_rows, a_rows):
                wc, ac = wr.get("current") or {}, ar.get("current") or {}
                if wc.get("visibility") is not None:
                    out[city["id"]] = {"vis_m": wc["visibility"], "rh": wc.get("relative_humidity_2m"),
                                       "pm25": ac.get("pm2_5")}
        finally:
            if own:
                c.close()
    except Exception:
        return _LIVE_CACHE["data"] if client is None else {}
    if out and client is None:
        _LIVE_CACHE["data"] = out
        _LIVE_CACHE["exp"] = now + ttl
    return out


def _live_fields(obs, hours, now_h):
    band = band_from_vis(obs["vis_m"])
    label = "clear" if band == "none" else ("fog" if (obs.get("rh") or 0) >= 75 else "smog_haze")
    scores = hazard({"band": band, "pm25": obs.get("pm25")}, hours, now_hour=now_h)
    return band, label, obs.get("pm25"), scores


def _apply_live(rows, live, now_h):
    out = []
    for j in rows:
        obs = live.get(j["city"])
        if not obs:
            out.append(j)
            continue
        band, label, pm25, scores = _live_fields(obs, [now_h], now_h)
        out.append({**j, "band": band, "label": label, "pm25": pm25, "hazard": scores[0],
                    "reports": 0, "oldest_report_s": 0, "provenance": "live"})
    return out


def city_scores(city_id, hours, client=None):
    """Hourly hazard scores for one city: live Open-Meteo when available, else simulated."""
    if city_id not in {c["id"] for c in zones.CITIES}:
        raise KeyError(city_id)
    live = fetch_cities_weather(client=client)
    obs = live.get(city_id)
    if not obs:
        return zones.city_scores(city_id, hours)
    now_h = service.local_hour(time.time())
    _, _, _, sc = _live_fields(obs, hours, now_h)
    n_j = len(zones.city_junctions(city_id, now_h))
    return {f"{city_id}-{n}": list(sc) for n in range(1, n_j + 1)}


@router.get("/zones/cities")
def zones_cities(hour: Optional[int] = None, _=Depends(require("police"))):
    if hour is not None:
        return zones.cities_summary(hour)
    now_h = service.local_hour(time.time())
    rows = zones.cities_summary(now_h)
    live = fetch_cities_weather()
    for r in rows:
        obs = live.get(r["id"])
        if obs:
            r["fog_band"] = band_from_vis(obs["vis_m"])
            r["provenance"] = "live"
    return rows


@router.get("/zones/city/{city_id}/junctions")
def zones_city_junctions(city_id: str, hour: Optional[int] = None, _=Depends(require("police"))):
    """The posts used for a roster in this city (live weather when hour is omitted)."""
    if hour is not None and not 0 <= hour <= 23:
        raise HTTPException(400, "hour must be 0..23")
    now_h = service.local_hour(time.time()) if hour is None else hour
    try:
        rows = zones.city_junctions(city_id, now_h)
    except KeyError:
        raise HTTPException(400, f"Unknown city: {city_id}")
    if hour is None:
        return _apply_live(rows, fetch_cities_weather(), now_h)
    return rows


@router.get("/zones/junctions")
def zones_junctions(south: float, west: float, north: float, east: float, zoom: int,
                    hour: Optional[int] = None, _=Depends(require("police"))):
    if not (-90 <= south < north <= 90):
        raise HTTPException(400, "south must be < north, within -90..90")
    if not (-180 <= west < east <= 180):
        raise HTTPException(400, "west must be < east, within -180..180")
    if not 1 <= zoom <= 19:
        raise HTTPException(400, "zoom must be 1..19")
    if hour is not None and not 0 <= hour <= 23:
        raise HTTPException(400, "hour must be 0..23")
    now_h = service.local_hour(time.time()) if hour is None else hour
    res = zones.generate_region(south, west, north, east, zoom, hour=now_h)
    if hour is None:
        res["junctions"] = _apply_live(res["junctions"], fetch_cities_weather(), now_h)
    return res
