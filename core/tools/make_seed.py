"""Generate the simulated seed data (reproducible). Run: python tools/make_seed.py

Everything here is SIMULATED: officers, junction list, and rider fog reports.
Junction positions are approximate; no real person or report is represented."""
import json
import math
import random
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "fogpace_core" / "sim"
rng = random.Random(2026)

# SIMULATED seed: ~28 real Bengaluru junctions (approximate coordinates). J3 = Hebbal Flyover is the fog hotspot.
JUNCTIONS = [
    ("J1", "Silk Board", 12.9177, 77.6238), ("J2", "KR Puram", 13.0012, 77.6970),
    ("J3", "Hebbal Flyover", 13.0358, 77.5970), ("J4", "Marathahalli", 12.9591, 77.6974),
    ("J5", "Electronic City Toll", 12.8452, 77.6602), ("J6", "Majestic / KSR", 12.9767, 77.5713),
    ("J7", "MG Road", 12.9756, 77.6066), ("J8", "Indiranagar 100 Feet Rd", 12.9719, 77.6412),
    ("J9", "Koramangala", 12.9352, 77.6245), ("J10", "Jayanagar 4th Block", 12.9250, 77.5938),
    ("J11", "Banashankari", 12.9255, 77.5468), ("J12", "Yeshwanthpur", 13.0285, 77.5409),
    ("J13", "Mekhri Circle", 13.0145, 77.5800), ("J14", "Tin Factory", 13.0000, 77.6690),
    ("J15", "Whitefield", 12.9698, 77.7500), ("J16", "Bellandur", 12.9304, 77.6784),
    ("J17", "Agara / Sarjapur Rd", 12.9210, 77.6480), ("J18", "Madiwala", 12.9226, 77.6174),
    ("J19", "Domlur", 12.9609, 77.6387), ("J20", "Richmond Circle", 12.9660, 77.5960),
    ("J21", "Nagawara", 13.0450, 77.6200), ("J22", "Yelahanka", 13.1005, 77.5963),
    ("J23", "Peenya", 13.0285, 77.5197), ("J24", "Nayandahalli", 12.9430, 77.5300),
    ("J25", "Kengeri", 12.9177, 77.4830), ("J26", "Meenakshi Mall, Bannerghatta Rd", 12.8950, 77.5970),
    ("J27", "Hennur", 13.0390, 77.6400), ("J28", "Kempegowda Airport Rd", 13.1986, 77.7066),
]
# Open-Meteo grid points (simulated stations) spread over Bengaluru, so air quality differs by area.
STATIONS = {"S1": (12.9500, 77.6680), "S2": (13.1986, 77.7066), "S3": (13.0285, 77.5197),
            "S4": (12.9250, 77.5938), "S5": (12.9698, 77.7500), "S6": (13.0358, 77.5970)}

def nearest_station(lat, lng):
    return min(STATIONS, key=lambda s: math.hypot(lat - STATIONS[s][0], lng - STATIONS[s][1]))

junctions = [{"junction_id": i, "name": n, "lat": la, "lng": ln, "station_id": nearest_station(la, ln)}
             for i, n, la, ln in JUNCTIONS]

N_OFFICERS = 80
officers = []
for k in range(1, N_OFFICERS + 1):
    tier = rng.choices(["standard", "sensitive", "restricted"], [0.72, 0.20, 0.08])[0]
    officers.append({"id": f"O{k}", "name": f"Officer {k}", "age": rng.randint(24, 58), "tier": tier,
                     "skill": round(rng.uniform(0.25, 0.97), 2), "exposure_today": round(rng.uniform(0, 2.5), 1)})

# Rider fog reports: 400 simulated riders. Each junction has one TRUE fog level from a north-heavy
# gradient (Hebbal / airport side foggiest, south and west clearest): about a third dense, a third
# mild, a third clear. Riders mostly report that level; some under-report, none over-report,
# because the fusion rule trusts the lowest visibility.
def fog_weight(j):
    return max(0.0, min(1.0, (j["lat"] - 12.89) / 0.16 * 0.85 + (j["lng"] - 77.45) / 0.30 * 0.15))
SEVERITY = ["clear", "lt200", "lt50"]
ranked = sorted(junctions, key=lambda j: fog_weight(j) + rng.uniform(-0.10, 0.10), reverse=True)
n_third = len(ranked) // 3
truth = {}
for i, j in enumerate(ranked):
    truth[j["junction_id"]] = "lt50" if i < n_third else ("lt200" if i < 2 * n_third else "clear")
truth["J3"] = "lt50"
# Airport Rd riders see clear air, but the airport station (S2, vis 800 m) still reports haze,
# so fusion yields a 'shallow' band there: demo data then shows three bands, not only dense ones.
truth["J28"] = "clear"
reports = []
for r in range(1, 401):
    j = rng.choices(junctions, [0.3 + 2.0 * fog_weight(j) for j in junctions])[0]
    t = SEVERITY.index(truth[j["junction_id"]])
    k = t if rng.random() < 0.7 else rng.randint(0, t)        # 30%: reports the same or a milder level
    reports.append({"rider": f"R{r:03d}", "junction_id": j["junction_id"], "vis_class": SEVERITY[k],
                    "lat": round(j["lat"] + rng.uniform(-0.012, 0.012), 5),
                    "lng": round(j["lng"] + rng.uniform(-0.012, 0.012), 5),
                    "age_s": rng.randint(5, 840)})

for name, data in (("junctions.json", junctions), ("officers.json", officers), ("sample_reports.json", reports)):
    (OUT / name).write_text(json.dumps(data, indent=1), encoding="utf-8")
print(len(junctions), "junctions,", len(officers), "officers,", len(reports), "rider reports")
