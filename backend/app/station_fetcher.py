"""Station fetcher (EventBridge, every 15 min): visibility, humidity, PM2.5 -> station_obs.

Source: Open-Meteo (public, no key). Values are the model analysis at the
station coordinates, not an airport METAR; the provenance label stays 'live'
only because it is current data. Swap in METAR/IMD for ground truth.
PM2.5: if OPENAQ_API_KEY is set, a fresh real sensor reading from OpenAQ replaces the model value."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import time
from importlib import resources

import httpx

from . import openaq

WEATHER = "https://api.open-meteo.com/v1/forecast"
AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"


def load_stations():
    path = os.getenv("STATIONS_FILE")
    if path:
        return json.load(open(path))
    return json.load(resources.files("app").joinpath("stations.json").open())


def fetch_station(client, st):
    w = client.get(WEATHER, params={"latitude": st["lat"], "longitude": st["lng"],
                                    "current": "visibility,relative_humidity_2m"}).json()["current"]
    a = client.get(AIR, params={"latitude": st["lat"], "longitude": st["lng"],
                                "current": "pm2_5"}).json()["current"]
    obs = {"vis_m": w.get("visibility"), "rh": w.get("relative_humidity_2m"), "pm25": a.get("pm2_5"),
           "pm25_src": "Open-Meteo model"}
    key = os.getenv("OPENAQ_API_KEY")
    if key:
        try:
            s = openaq.nearest_pm25(client, key, st["lat"], st["lng"], time.time())
            if s:
                obs["pm25"] = s["value"]
                obs["pm25_src"] = f"OpenAQ sensor: {s['name']} ({s['km']} km)"
        except Exception:        # OpenAQ down or rate-limited: keep the model value
            pass
    return obs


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
                store.put_station_obs(st["station_id"], obs["vis_m"], obs["rh"], obs["pm25"], now, pm25_src=obs.get("pm25_src"))
                written += 1
    finally:
        if own:
            client.close()
    return written
