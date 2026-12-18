"""Station fetcher (EventBridge, every 15 min): visibility, humidity, PM2.5 -> station_obs.

Source: Open-Meteo (public, no key). Values are the model analysis at the
station coordinates, not an airport METAR; the provenance label stays 'live'
only because it is current data. Swap in METAR/IMD for ground truth."""
import json
import os
import time
from importlib import resources

import httpx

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
    return {"vis_m": w.get("visibility"), "rh": w.get("relative_humidity_2m"), "pm25": a.get("pm2_5")}


def run(store, client=None, stations=None):
    stations = stations or load_stations()
    own = client is None
    client = client or httpx.Client(timeout=12)
    written = 0
    try:
        for st in stations:
            try:
                obs = fetch_station(client, st)
            except Exception:      # one station down must not stop the others
                continue
            if obs["vis_m"] is None:
                continue
            store.put_station_obs(st["station_id"], obs["vis_m"], obs["rh"], obs["pm25"], time.time())
            written += 1
    finally:
        if own:
            client.close()
    return written
