"""Load the simulated rider reports as live demo data (no rider ids are ever stored)."""
import json
import time
from importlib import resources

from .store import REPORT_TTL_S


def _coarse(x, step=0.005):
    # same ~500 m grid as main.coarse(); duplicated to avoid importing main
    return round(round(x / step) * step, 3)


def load_demo(store, now=None):
    now = now if now is not None else time.time()
    with resources.files("fogpace_core.sim").joinpath("sample_reports.json").open(encoding="utf-8") as f:
        reports = json.load(f)
    loaded = skipped = 0
    for r in reports:
        age = r.get("age_s", 0)
        if age >= REPORT_TTL_S:
            skipped += 1
            continue
        store.put_report(r["junction_id"], r["vis_class"], now=now - age,
                         lat=_coarse(r["lat"]), lng=_coarse(r["lng"]))
        loaded += 1
    store.put_station_obs("S1", vis_m=1500, rh=82, pm25=70, ts=now)
    store.put_station_obs("S2", vis_m=800, rh=94, pm25=60, ts=now)
    # more points so the pollution map has real variation (simulated values; Peenya is industrial)
    for sid, vis, rh, pm in (("S3", 1100, 88, 118), ("S4", 1500, 80, 88), ("S5", 1500, 79, 74), ("S6", 900, 92, 96)):
        store.put_station_obs(sid, vis_m=vis, rh=rh, pm25=pm, ts=now)
    return {"reports": loaded, "skipped": skipped, "stations": 6}
