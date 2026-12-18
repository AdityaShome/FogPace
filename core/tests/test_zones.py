from fogpace_core import zones
from fogpace_core.zones import BANDS, MAX_RESULTS, generate_region, cities_summary

INDIA = (6, 68, 36, 98)


def ids(r):
    return {j["id"]: (j["lat"], j["lng"]) for j in r["junctions"]}


def test_deterministic():
    assert generate_region(*INDIA, 8, hour=6) == generate_region(*INDIA, 8, hour=6)
    assert cities_summary(5) == cities_summary(5)


def test_stable_ids_across_zoom():
    box = (12.7, 77.3, 13.3, 77.9)
    lo, hi = ids(generate_region(*box, 8)), ids(generate_region(*box, 14))
    assert lo and set(lo) <= set(hi)
    assert all(hi[k] == v for k, v in lo.items())


def test_lod_monotonic_and_cap():
    counts = [generate_region(*INDIA, z)["count"] for z in range(1, 16)]
    assert counts == sorted(counts)
    assert max(counts) <= MAX_RESULTS
    assert generate_region(*INDIA, 14)["truncated"] is True
    d = generate_region(12.7, 77.3, 13.3, 77.9, 14)
    assert d["count"] > 40 and not d["truncated"]


def _mean(city_ids, h=6):
    r = generate_region(*INDIA, 12, hour=h)  # truncated, so query per city box
    vals = []
    for cid in city_ids:
        c = zones._BY_ID[cid]
        for n, la, lo, d in zones._layout(c):
            vals.append(zones._field(2026, c, la, lo, h))
    return sum(vals) / len(vals)


def test_north_foggier_than_chennai():
    assert _mean(["delhi", "lucknow", "patna", "amritsar"]) > 3 * _mean(["chennai"])


def test_shape_and_values():
    r = generate_region(*INDIA, 9, hour=6)
    keys = {"id", "city", "name", "lat", "lng", "hazard", "band", "label",
            "reports", "oldest_report_s", "station_km", "provenance"}
    for j in r["junctions"]:
        assert set(j) == keys and j["band"] in BANDS
        assert j["provenance"] == "simulated" and 0 <= j["hazard"] <= 1
        assert j["label"] in ("fog", "smog_haze", "clear")
        if j["band"] == "none":
            assert j["reports"] == 0
    for c in cities_summary():
        assert c["fog_band"] in BANDS and c["junctions"] >= 12
