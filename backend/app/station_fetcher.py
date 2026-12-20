"""Station fetcher (EventBridge, every 15 min): visibility, humidity, PM2.5 -> station_obs.

Uses Open-Meteo for visibility & humidity (plus PM2.5 fallback), and OpenAQ v3
for live PM2.5 when OPENAQ_API_KEY is configured."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import time
from importlib import resources

import httpx

WEATHER = "https://api.open-meteo.com/v1/forecast"
AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"
OPENAQ = "https://api.openaq.org/v3"


def _openaq_key():
    key = os.getenv("OPENAQ_API_KEY")
    if key:
        return key
    for p in (Path(".env"), Path(__file__).resolve().parents[2] / ".env"):
        if p.is_file():
            for line in p.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line.startswith("OPENAQ_API_KEY="):
                    return line.split("=", 1)[1].strip().strip("\"'")
    return None


def _openaq_pm25(client, lat, lng, api_key):
    if not api_key:
        return None
    headers = {"X-API-Key": api_key}
    locs = client.get(
        f"{OPENAQ}/locations",
        params={"coordinates": f"{lat},{lng}", "radius": 15000, "limit": 3},
        headers=headers,
    ).json().get("results", [])
    for loc in locs:
        pm25_ids = {s["id"] for s in loc.get("sensors", []) if s.get("parameter", {}).get("name") == "pm25"}
        if not pm25_ids:
            continue
        latest = client.get(f"{OPENAQ}/locations/{loc['id']}/latest", headers=headers).json().get("results", [])
        for row in latest:
            if row.get("sensorsId") in pm25_ids and row.get("value") is not None:
                return float(row["value"])
    return None


def load_stations():
    path = os.getenv("STATIONS_FILE")
    if path:
        return json.load(open(path))
    return json.load(resources.files("app").joinpath("stations.json").open())


def fetch_station(client, st):
    w = client.get(WEATHER, params={"latitude": st["lat"], "longitude": st["lng"],
                                    "current": "visibility,relative_humidity_2m"}).json()["current"]
    pm25 = None
    try:
        pm25 = _openaq_pm25(client, st["lat"], st["lng"], _openaq_key())
    except Exception:
        pm25 = None
    if pm25 is None:
        a = client.get(AIR, params={"latitude": st["lat"], "longitude": st["lng"],
                                    "current": "pm2_5"}).json()["current"]
        pm25 = a.get("pm2_5")
    return {"vis_m": w.get("visibility"), "rh": w.get("relative_humidity_2m"), "pm25": pm25}


def _fetch_safe(client, st):
    try:
        return st, fetch_station(client, st)
    except Exception:      # one station down must not stop the others
        return st, None


def run(store, client=None, stations=None):
    stations = stations or load_stations()
    if not stations:
        return 0
    own = client is None
    client = client or httpx.Client(timeout=12)
    written = 0
    try:
        with ThreadPoolExecutor(max_workers=min(8, len(stations))) as pool:
            results = list(pool.map(lambda st: _fetch_safe(client, st), stations))
        now = time.time()
        for st, obs in results:
            if obs and obs["vis_m"] is not None:
                store.put_station_obs(st["station_id"], obs["vis_m"], obs["rh"], obs["pm25"], now)
                written += 1
    finally:
        if own:
            client.close()
    return written
