"""OpenAQ v3: real PM2.5 sensor readings (government monitors such as CPCB/KSPCB).

Used on top of the Open-Meteo model value: if a sensor within RADIUS_KM reported in the last
MAX_AGE_S, its value replaces the model value and the source is recorded. Needs OPENAQ_API_KEY.
Many OpenAQ locations stopped reporting years ago, so freshness is checked per reading."""
import math
from datetime import datetime, timezone

BASE = "https://api.openaq.org/v3"
PM25_PARAMETER_ID = 2
RADIUS_KM = 12
MAX_AGE_S = 3 * 3600


def _km(lat1, lng1, lat2, lng2):
    p = math.pi / 180
    a = math.sin((lat2 - lat1) * p / 2) ** 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lng2 - lng1) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(a))


def _age_s(utc, now):
    return now - datetime.fromisoformat(utc.replace("Z", "+00:00")).astimezone(timezone.utc).timestamp()


def nearest_pm25(client, key, lat, lng, now):
    """-> {"value", "name", "km", "age_s", "location_id"} for the closest fresh PM2.5 sensor, or None."""
    headers = {"X-API-Key": key}
    r = client.get(f"{BASE}/locations", headers=headers, params={
        "coordinates": f"{lat},{lng}", "radius": RADIUS_KM * 1000, "parameters_id": PM25_PARAMETER_ID, "limit": 100})
    r.raise_for_status()
    cands = []
    for loc in r.json().get("results", []):
        last = (loc.get("datetimeLast") or {}).get("utc")
        sensor = next((s["id"] for s in loc.get("sensors", []) if s["parameter"]["name"] == "pm25"), None)
        if not last or sensor is None or _age_s(last, now) > MAX_AGE_S:
            continue
        c = loc["coordinates"]
        cands.append((_km(lat, lng, c["latitude"], c["longitude"]), loc, sensor))
    for km, loc, sensor in sorted(cands, key=lambda t: t[0])[:3]:      # nearest first; a few tries
        lr = client.get(f"{BASE}/locations/{loc['id']}/latest", headers=headers)
        lr.raise_for_status()
        for row in lr.json().get("results", []):
            if row.get("sensorsId") == sensor and row.get("value") is not None and 0 <= row["value"] <= 1500:
                age = _age_s(row["datetime"]["utc"], now)
                if age <= MAX_AGE_S:
                    return {"value": float(row["value"]), "name": loc["name"], "km": round(km, 1),
                            "age_s": int(age), "location_id": loc["id"]}
    return None
