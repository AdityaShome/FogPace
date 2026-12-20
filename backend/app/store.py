"""In-memory store shaped like the 7 DynamoDB tables (system design, contract 3).
Swap for a boto3-backed class with the same methods when D's tables exist."""
import json
import time
import uuid
from importlib import resources

REPORT_TTL_S = 15 * 60
LIVE_TTL_S = 120

# Hazards that reduce visibility feed the fog fusion. Road hazards are shown to riders but never change a fog band.
ROAD_HAZARDS = ("slippery", "waterlogging")
MAX_CONFIRM_BONUS = 2      # each confirmation counts as one extra corroborating report, up to this many
DISPUTE_DROP = 2           # a report with this many more disputes than confirmations stops counting


def vote_weight(confirms, disputes):
    """How many fusion entries a report is worth: 0 = disputed away, 1 = normal, up to 1 + MAX_CONFIRM_BONUS."""
    net = confirms - disputes
    if net <= -DISPUTE_DROP:
        return 0
    return 1 + min(max(net, 0), MAX_CONFIRM_BONUS)


def voter_key(sub, report_id):
    """Dedupe token only: one vote per account per report. Salted hash, expires with the report."""
    import hashlib
    import os
    return hashlib.sha256(f"{os.getenv('FOGPACE_VOTE_SALT', 'fogpace')}:{sub}:{report_id}".encode()).hexdigest()[:24]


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
    def put_report(self, junction_id, vis_class, now=None, lat=None, lng=None, hazard="fog", owner_sub=None, reporter_hash=None):
        """lat/lng must already be coarsened by the caller (privacy: ~500 m grid).
        owner_sub only stops the reporter voting on their own report (stored as a salted hash).
        reporter_hash: one rider counts once per junction and hazard type, so a newer report replaces their older one."""
        now = now or time.time()
        rid = "rep_" + uuid.uuid4().hex[:10]
        if reporter_hash:
            self.reports = [r for r in self.reports
                            if not (r["junction_id"] == junction_id and r.get("reporter_hash") == reporter_hash
                                    and r.get("hazard", "fog") == hazard)]
        row = {"report_id": rid, "junction_id": junction_id, "vis_class": vis_class,
               "ts": now, "expires_at": now + REPORT_TTL_S, "lat": lat, "lng": lng,
               "hazard": hazard, "confirms": 0, "disputes": 0,
               "voters": {voter_key(owner_sub, rid)} if owner_sub is not None else set()}
        if reporter_hash:
            row["reporter_hash"] = reporter_hash
        self.reports.append(row)
        return rid, now + REPORT_TTL_S

    def vote_report(self, report_id, voter, vote, now=None):
        """Returns {confirms, disputes}; None if unknown/expired; 'duplicate' if this voter already voted."""
        now = now or time.time()
        r = next((x for x in self.reports if x["report_id"] == report_id and x["expires_at"] > now), None)
        if r is None:
            return None
        if voter in r["voters"]:
            return "duplicate"
        r["voters"].add(voter)
        r["confirms" if vote == "confirm" else "disputes"] += 1
        return {"confirms": r["confirms"], "disputes": r["disputes"]}

    def live_reports(self, junction_id, now=None):
        now = now or time.time()
        self.reports = [r for r in self.reports if r["expires_at"] > now]
        out = []
        for r in self.reports:
            if r["junction_id"] != junction_id or r.get("hazard", "fog") in ROAD_HAZARDS:
                continue
            out += [{"vis_class": r["vis_class"], "age_s": now - r["ts"]}] * vote_weight(r.get("confirms", 0), r.get("disputes", 0))
        return out

    def recent_reports(self, now=None):
        """Anonymous recent reports for the rider map: no ids, coarse position, age only."""
        now = now or time.time()
        return [{"id": r["report_id"], "lat": r["lat"], "lng": r["lng"], "vis_class": r["vis_class"],
                 "hazard": r.get("hazard", "fog"), "confirms": r.get("confirms", 0), "disputes": r.get("disputes", 0),
                 "age_s": now - r["ts"]}
                for r in self.reports if r["expires_at"] > now and r.get("lat") is not None
                and vote_weight(r.get("confirms", 0), r.get("disputes", 0)) > 0]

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
    def put_station_obs(self, station_id, vis_m, rh, pm25, ts=None, pm25_src=None):
        self.station_obs.append({"station_id": station_id, "ts": ts or time.time(),
                                 "vis_m": vis_m, "rh": rh, "pm25": pm25, "pm25_src": pm25_src})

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
