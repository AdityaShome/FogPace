"""Simulated fog/junction data for zones across India (deterministic, no I/O).

Junction layout per city is fixed (seeded by city id only); zoom only controls
how many of the ranked candidates are returned. Fog is smooth lattice value
noise x hour-of-day profile x city fog propensity. Everything is "simulated".
"""
import math
import random

from .hazard import default_profile, hazard

BANDS = ("none", "shallow", "moderate", "dense", "very_dense")
_THRESH = (0.12, 0.30, 0.48, 0.66)   # field value -> band edges
MAX_RESULTS = 400
MAX_PER_CITY = 80

# id, name, state, lat, lng, size (relative population, Delhi=1), fog propensity
_RAW = [
    ("delhi", "Delhi", "Delhi", 28.6139, 77.2090, 1.00, 0.95),
    ("lucknow", "Lucknow", "Uttar Pradesh", 26.8467, 80.9462, 0.45, 0.92),
    ("kanpur", "Kanpur", "Uttar Pradesh", 26.4499, 80.3319, 0.40, 0.90),
    ("varanasi", "Varanasi", "Uttar Pradesh", 25.3176, 82.9739, 0.30, 0.88),
    ("agra", "Agra", "Uttar Pradesh", 27.1767, 78.0081, 0.30, 0.85),
    ("prayagraj", "Prayagraj", "Uttar Pradesh", 25.4358, 81.8463, 0.25, 0.88),
    ("noida", "Noida", "Uttar Pradesh", 28.5355, 77.3910, 0.30, 0.93),
    ("gurugram", "Gurugram", "Haryana", 28.4595, 77.0266, 0.30, 0.92),
    ("chandigarh", "Chandigarh", "Chandigarh", 30.7333, 76.7794, 0.20, 0.85),
    ("amritsar", "Amritsar", "Punjab", 31.6340, 74.8723, 0.20, 0.90),
    ("ludhiana", "Ludhiana", "Punjab", 30.9010, 75.8573, 0.25, 0.88),
    ("jaipur", "Jaipur", "Rajasthan", 26.9124, 75.7873, 0.40, 0.75),
    ("jodhpur", "Jodhpur", "Rajasthan", 26.2389, 73.0243, 0.15, 0.55),
    ("patna", "Patna", "Bihar", 25.5941, 85.1376, 0.40, 0.92),
    ("ranchi", "Ranchi", "Jharkhand", 23.3441, 85.3096, 0.18, 0.65),
    ("kolkata", "Kolkata", "West Bengal", 22.5726, 88.3639, 0.80, 0.60),
    ("guwahati", "Guwahati", "Assam", 26.1445, 91.7362, 0.20, 0.65),
    ("bhubaneswar", "Bhubaneswar", "Odisha", 20.2961, 85.8245, 0.18, 0.40),
    ("bhopal", "Bhopal", "Madhya Pradesh", 23.2599, 77.4126, 0.30, 0.55),
    ("indore", "Indore", "Madhya Pradesh", 22.7196, 75.8577, 0.30, 0.45),
    ("nagpur", "Nagpur", "Maharashtra", 21.1458, 79.0882, 0.28, 0.45),
    ("raipur", "Raipur", "Chhattisgarh", 21.2514, 81.6296, 0.18, 0.50),
    ("ahmedabad", "Ahmedabad", "Gujarat", 23.0225, 72.5714, 0.55, 0.40),
    ("surat", "Surat", "Gujarat", 21.1702, 72.8311, 0.40, 0.25),
    ("mumbai", "Mumbai", "Maharashtra", 19.0760, 72.8777, 0.95, 0.15),
    ("pune", "Pune", "Maharashtra", 18.5204, 73.8567, 0.40, 0.25),
    ("hyderabad", "Hyderabad", "Telangana", 17.3850, 78.4867, 0.65, 0.25),
    ("visakhapatnam", "Visakhapatnam", "Andhra Pradesh", 17.6868, 83.2185, 0.18, 0.20),
    ("bengaluru", "Bengaluru", "Karnataka", 12.9716, 77.5946, 1.00, 0.22),
    ("chennai", "Chennai", "Tamil Nadu", 13.0827, 80.2707, 0.65, 0.10),
    ("kochi", "Kochi", "Kerala", 9.9312, 76.2673, 0.20, 0.08),
    ("thiruvananthapuram", "Thiruvananthapuram", "Kerala", 8.5241, 76.9366, 0.15, 0.08),
    ("coimbatore", "Coimbatore", "Tamil Nadu", 11.0168, 76.9558, 0.18, 0.12),
    ("dehradun", "Dehradun", "Uttarakhand", 30.3165, 78.0322, 0.15, 0.80),
    ("srinagar", "Srinagar", "Jammu and Kashmir", 34.0837, 74.7973, 0.12, 0.70),
]
CITIES = [dict(id=i, name=n, state=s, lat=la, lng=lo, size=sz, fog_propensity=fp)
          for i, n, s, la, lo, sz, fp in _RAW]
# Bengaluru: 80 simulated candidates packed within ~15 km (denser core, thinning outwards).
_RMAX_KM = {"bengaluru": 15.0}
_BY_ID = {c["id"]: c for c in CITIES}
_LAYOUT = {}


def _k_for(city):
    return min(MAX_PER_CITY, max(12, int(10 + 70 * city["size"])))


def _layout(city):
    """Stable ranked candidates [(n, lat, lng, dist_km)], n=1 most important."""
    cid = city["id"]
    if cid in _LAYOUT:
        return _LAYOUT[cid]
    rng = random.Random(f"{cid}")
    rmax = _RMAX_KM.get(cid, 6 + 22 * city["size"])   # km
    pts = []
    for _ in range(_k_for(city)):
        d = rmax * rng.random() ** 1.6          # density decays with distance
        a = rng.uniform(0, 2 * math.pi)
        pts.append((d, a))
    pts.sort()
    out = []
    for n, (d, a) in enumerate(pts, 1):
        dlat = d * math.cos(a) / 111.0
        dlng = d * math.sin(a) / (111.0 * math.cos(math.radians(city["lat"])))
        out.append((n, round(city["lat"] + dlat, 5), round(city["lng"] + dlng, 5), d))
    _LAYOUT[cid] = out
    return out


def _lattice(seed, ix, iy):
    h = (ix * 374761393 + iy * 668265263 + seed * 2246822519) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h ^= h >> 16
    return h / 0xFFFFFFFF


def _noise(seed, lat, lng, scale=0.6):
    x, y = lng / scale, lat / scale
    x0, y0 = math.floor(x), math.floor(y)
    fx, fy = x - x0, y - y0
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a = _lattice(seed, x0, y0)
    b = _lattice(seed, x0 + 1, y0)
    c = _lattice(seed, x0, y0 + 1)
    d = _lattice(seed, x0 + 1, y0 + 1)
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy


def _hour(hour):
    return 6 if hour is None else int(hour) % 24


def _field(seed, city, lat, lng, hour):
    prof = default_profile()
    hf = prof[hour] / max(prof)
    n = 0.7 * _noise(seed, lat, lng) + 0.3 * _noise(seed + 1, lat, lng, 0.15)
    return min(1.0, city["fog_propensity"] * (0.35 + 0.9 * n) * (0.25 + 0.75 * hf) * 1.1)


def _band(v):
    return BANDS[sum(v >= t for t in _THRESH)]


def _poisson(rng, lam):
    if lam <= 0:
        return 0
    l, k, p = math.exp(-min(lam, 30)), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l:
            return k
        k += 1


def _junction(seed, city, n, lat, lng, dist, hour):
    v = _field(seed, city, lat, lng, hour)
    band = _band(v)
    humid = city["fog_propensity"] * (0.6 + 0.4 * _noise(seed + 2, lat, lng, 0.8))
    pm25 = round(60 + 220 * city["fog_propensity"] * _noise(seed + 3, lat, lng, 0.4), 1)
    label = "clear" if band == "none" else ("fog" if humid >= 0.35 else "smog_haze")
    rng = random.Random(f"{seed}-{city['id']}-{n}-{hour}")
    reports = _poisson(rng, v * city["size"] * 10 * (1 + 3 * (band != "none"))) if band != "none" else 0
    oldest = int(rng.uniform(60, 1800)) if reports else 0
    return {
        "id": f"{city['id']}-{n}", "city": city["id"],
        "name": f"{city['name']} Junction {n}",
        "lat": lat, "lng": lng,
        "hazard": hazard({"band": band, "pm25": pm25}, [hour])[0],
        "band": band, "label": label, "reports": reports,
        "oldest_report_s": oldest,
        "station_km": round(2 + dist * 0.6 + rng.uniform(0, 4), 1),
        "provenance": "simulated",
    }


def _per_city(zoom):
    if zoom >= 12:
        return MAX_PER_CITY
    return {11: 40, 10: 24, 9: 14, 8: 8, 7: 5}.get(zoom, 3 if zoom <= 6 else 3)


def generate_region(south, west, north, east, zoom, seed=2026, hour=None):
    h = _hour(hour)
    per = _per_city(int(zoom))
    cand = []
    for city in CITIES:
        for n, lat, lng, d in _layout(city)[:per]:
            if south <= lat <= north and west <= lng <= east:
                cand.append((n, city["id"], city, lat, lng, d))
    cand.sort(key=lambda t: (t[0], t[1]))
    truncated = len(cand) > MAX_RESULTS
    cand = cand[:MAX_RESULTS]
    js = [_junction(seed, c, n, la, lo, d, h) for n, _, c, la, lo, d in cand]
    return {"zoom": int(zoom), "count": len(js), "truncated": truncated, "junctions": js}


def cities_summary(hour=None, seed=2026):
    h = _hour(hour)
    out = []
    for c in CITIES:
        lay = _layout(c)
        vals = [_field(seed, c, la, lo, h) for _, la, lo, _ in lay[:10]]
        out.append({"id": c["id"], "name": c["name"], "state": c["state"],
                    "lat": c["lat"], "lng": c["lng"],
                    "fog_band": _band(sum(vals) / len(vals)), "junctions": len(lay)})
    return out


ROSTER_JUNCTIONS = 20   # posts per city in a roster: the most important candidates


def city_junctions(city_id, hour=None, seed=2026, limit=ROSTER_JUNCTIONS):
    """Simulated junctions of one city, most important first. KeyError for an unknown city."""
    city = _BY_ID[city_id]
    h = _hour(hour)
    return [_junction(seed, city, n, la, lo, d, h) for n, la, lo, d in _layout(city)[:limit]]


def city_scores(city_id, hours, seed=2026, limit=ROSTER_JUNCTIONS):
    """{junction_id: [hazard for each hour]} for roster(). KeyError for an unknown city."""
    city = _BY_ID[city_id]
    return {f"{city_id}-{n}": [_junction(seed, city, n, la, lo, d, _hour(h))["hazard"] for h in hours]
            for n, la, lo, d in _layout(city)[:limit]}
