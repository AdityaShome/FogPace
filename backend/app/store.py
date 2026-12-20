"""In-memory store shaped like the 7 DynamoDB tables (system design, contract 3).
Swap for a boto3-backed class with the same methods when D's tables exist."""
import json
import time
import uuid
from importlib import resources

REPORT_TTL_S = 15 * 60
LIVE_TTL_S = 120


def _seed(name):
    with resources.files("fogpace_core.sim").joinpath(name).open() as f:
        return json.load(f)


class MemoryStore:
    def __init__(self, seed=True):
        self.junctions, self.officers = {}, {}
        self.reports, self.station_obs = [], []
        self.junction_state, self.rosters, self.alerts = {}, {}, {}
        self.live = {}
        if seed:
            for j in _seed("junctions.json"):
                self.junctions[j["junction_id"]] = j
            for o in _seed("officers.json"):
                self.officers[o["id"]] = o

    # reports (TTL 15 min, like DynamoDB TTL)
    def put_report(self, junction_id, vis_class, now=None, lat=None, lng=None, reporter_hash=None):
        """lat/lng must already be coarsened by the caller (privacy: ~500 m grid)."""
        now = now or time.time()
        rid = "rep_" + uuid.uuid4().hex[:10]
        if reporter_hash:
            self.reports = [r for r in self.reports
                            if not (r["junction_id"] == junction_id and r.get("reporter_hash") == reporter_hash)]
        row = {"report_id": rid, "junction_id": junction_id, "vis_class": vis_class,
               "ts": now, "expires_at": now + REPORT_TTL_S, "lat": lat, "lng": lng}
        if reporter_hash:
            row["reporter_hash"] = reporter_hash
        self.reports.append(row)
        return rid, now + REPORT_TTL_S

    def live_reports(self, junction_id, now=None):
        now = now or time.time()
        self.reports = [r for r in self.reports if r["expires_at"] > now]
        return [{"vis_class": r["vis_class"], "age_s": now - r["ts"]}
                for r in self.reports if r["junction_id"] == junction_id]

    def recent_reports(self, now=None):
        """Anonymous recent reports for the rider map: no ids, coarse position, age only."""
        now = now or time.time()
        return [{"lat": r["lat"], "lng": r["lng"], "vis_class": r["vis_class"], "age_s": now - r["ts"]}
                for r in self.reports if r["expires_at"] > now and r.get("lat") is not None]

    # live riders (opt-in; one record per session, expires LIVE_TTL_S after last update)
    def put_live(self, session, label, lat, lng, speed_kmh, now=None):
        now = now or time.time()
        self.live[session] = {"session": session, "label": label, "lat": lat, "lng": lng,
                              "speed_kmh": speed_kmh, "updated_at": now, "expires_at": now + LIVE_TTL_S}

    def delete_live(self, session):
        self.live.pop(session, None)

    def list_live(self, now=None):
        now = now or time.time()
        self.live = {k: v for k, v in self.live.items() if v["expires_at"] > now}
        return [dict(v) for v in self.live.values()]

    # stations
    def put_station_obs(self, station_id, vis_m, rh, pm25, ts=None):
        self.station_obs.append({"station_id": station_id, "ts": ts or time.time(),
                                 "vis_m": vis_m, "rh": rh, "pm25": pm25})

    def latest_station(self, station_id):
        obs = [o for o in self.station_obs if o["station_id"] == station_id]
        return max(obs, key=lambda o: o["ts"]) if obs else None

    # alerts
    def open_alert_for(self, junction_id):
        return next((a for a in self.alerts.values()
                     if a["junction_id"] == junction_id and a["status"] == "pending"), None)

    def put_alert(self, junction_id, band, swap):
        aid = "al_" + uuid.uuid4().hex[:8]
        self.alerts[aid] = {"id": aid, "junction_id": junction_id, "band": band,
                            "swap": swap, "status": "pending", "decided_at": None}
        return self.alerts[aid]

    # ---- table-style accessors (shared interface with DynamoStore)
    def list_junctions(self):
        return list(self.junctions.values())

    def list_officers(self):
        return list(self.officers.values())

    def put_officer(self, officer):
        self.officers[officer["id"]] = dict(officer)
        return self.officers[officer["id"]]

    def set_officer_weights(self, oid, weights):
        """Save (or clear, with None) an officer's own fitness weights."""
        if weights is None:
            self.officers[oid].pop("weights", None)
        else:
            self.officers[oid]["weights"] = weights
        return self.officers[oid]

    def get_junction_state(self, jid):
        return self.junction_state.get(jid)

    def list_junction_states(self):
        return dict(self.junction_state)

    def put_junction_state(self, jid, st):
        self.junction_state[jid] = st

    def put_roster(self, rid, payload, created_at):
        self.rosters[rid] = {"payload": payload, "created_at": created_at}

    def latest_roster(self):
        return max(self.rosters.values(), key=lambda r: r["created_at"])["payload"] if self.rosters else None

    def list_alerts(self):
        return list(self.alerts.values())

    def get_alert(self, aid):
        return self.alerts.get(aid)

    def update_alert(self, aid, status, decided_at):
        self.alerts[aid].update(status=status, decided_at=decided_at)
        return self.alerts[aid]


def make_store():
    """FOGPACE_STORE=dynamo uses the DynamoDB tables from infra/template.yaml."""
    import os
    if os.getenv("FOGPACE_STORE") == "dynamo":
        from .dynamo_store import DynamoStore
        return DynamoStore()
    store = MemoryStore()
    if os.getenv("FOGPACE_DEMO") == "1":
        from .demo import load_demo
        load_demo(store)
    return store
