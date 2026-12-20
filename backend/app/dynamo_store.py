"""DynamoDB-backed store: same methods as MemoryStore, tables from infra/template.yaml.

Table names come from env vars set by the SAM template. DynamoDB has no float
type, so values are converted to/from Decimal at the boundary."""
import json
import os
import time
import uuid
from decimal import Decimal

from .store import ROAD_HAZARDS, vote_weight, voter_key

REPORT_TTL_S = 15 * 60
LIVE_TTL_S = 120


def to_ddb(x):
    return json.loads(json.dumps(x), parse_float=Decimal)


def from_ddb(x):
    if isinstance(x, Decimal):
        return int(x) if x == x.to_integral_value() else float(x)
    if isinstance(x, dict):
        return {k: from_ddb(v) for k, v in x.items()}
    if isinstance(x, list):
        return [from_ddb(v) for v in x]
    return x


class DynamoStore:
    def __init__(self, resource=None):
        if resource is None:
            import boto3
            resource = boto3.resource("dynamodb")
        t = lambda env: resource.Table(os.environ[env])
        self.t_junctions, self.t_reports = t("T_JUNCTIONS"), t("T_REPORTS")
        self.t_station, self.t_state = t("T_STATION_OBS"), t("T_JUNCTION_STATE")
        self.t_officers, self.t_rosters, self.t_alerts = t("T_OFFICERS"), t("T_ROSTERS"), t("T_ALERTS")
        self.t_live = resource.Table(os.environ["T_LIVE_RIDERS"]) if os.environ.get("T_LIVE_RIDERS") else None

    def _scan(self, table, **kw):
        items, resp = [], table.scan(**kw)
        items += resp["Items"]
        while "LastEvaluatedKey" in resp:
            resp = table.scan(ExclusiveStartKey=resp["LastEvaluatedKey"], **kw)
            items += resp["Items"]
        return [from_ddb(i) for i in items]

    # reports (DynamoDB TTL on expires_at; reads still filter, TTL deletes lazily)
    def put_report(self, junction_id, vis_class, now=None, lat=None, lng=None, hazard="fog", owner_sub=None, reporter_hash=None):
        now = now or time.time()
        rid = "rep_" + uuid.uuid4().hex[:10]
        item = {"junction_id": junction_id, "ts": now, "report_id": rid, "vis_class": vis_class,
                "hazard": hazard, "confirms": 0, "disputes": 0, "expires_at": int(now + REPORT_TTL_S)}
        if lat is not None:
            item.update(lat=lat, lng=lng)       # already coarsened by the caller
        if reporter_hash:
            item["reporter_hash"] = reporter_hash
        item = to_ddb(item)
        if owner_sub is not None:
            item["voters"] = {voter_key(owner_sub, rid)}            # string set: the reporter cannot vote on their own report
        self.t_reports.put_item(Item=item)
        return rid, now + REPORT_TTL_S

    def vote_report(self, report_id, voter, vote, now=None):
        from boto3.dynamodb.conditions import Attr
        now = now or time.time()
        found = [i for i in self._scan(self.t_reports, FilterExpression=Attr("report_id").eq(report_id))
                 if i["report_id"] == report_id]
        if not found or found[0]["expires_at"] <= now:
            return None
        it = found[0]
        field = "confirms" if vote == "confirm" else "disputes"
        try:
            resp = self.t_reports.update_item(
                Key={"junction_id": it["junction_id"], "ts": to_ddb(it["ts"])},
                UpdateExpression=f"ADD {field} :one, voters :v",
                ConditionExpression="attribute_not_exists(voters) OR NOT contains(voters, :h)",
                ExpressionAttributeValues={":one": 1, ":v": {voter}, ":h": voter}, ReturnValues="ALL_NEW")
        except Exception as e:
            if type(e).__name__ == "ConditionalCheckFailedException" or "ConditionalCheck" in str(e):
                return "duplicate"
            raise
        a = from_ddb(resp["Attributes"])
        return {"confirms": a.get("confirms", 0), "disputes": a.get("disputes", 0)}

    @staticmethod
    def _dedup_reports(items):
        """One report per rider, junction and hazard type: the newest wins."""
        out, seen = [], {}
        for i in sorted(items, key=lambda x: float(x["ts"])):
            rh = i.get("reporter_hash")
            if not rh:
                out.append(i)
            else:
                seen[(i["junction_id"], rh, i.get("hazard", "fog"))] = i
        return out + list(seen.values())

    def live_reports(self, junction_id, now=None):
        from boto3.dynamodb.conditions import Key
        now = now or time.time()
        resp = self.t_reports.query(KeyConditionExpression=Key("junction_id").eq(junction_id)
                                    & Key("ts").gt(Decimal(str(now - REPORT_TTL_S))))
        out = []
        for i in self._dedup_reports(resp["Items"]):
            if i.get("hazard", "fog") in ROAD_HAZARDS:
                continue
            w = vote_weight(int(i.get("confirms", 0)), int(i.get("disputes", 0)))
            out += [{"vis_class": i["vis_class"], "age_s": now - float(i["ts"])}] * w
        return out

    def recent_reports(self, now=None):
        from boto3.dynamodb.conditions import Attr
        now = now or time.time()
        fe = Attr("expires_at").gt(Decimal(str(now))) & Attr("lat").exists()
        out = []
        for i in self._dedup_reports(self._scan(self.t_reports, FilterExpression=fe)):
            c, d = int(i.get("confirms", 0)), int(i.get("disputes", 0))
            if i["expires_at"] > now and "lat" in i and vote_weight(c, d) > 0:
                out.append({"id": i["report_id"], "lat": i["lat"], "lng": i["lng"], "vis_class": i["vis_class"],
                            "hazard": i.get("hazard", "fog"), "confirms": c, "disputes": d, "age_s": now - i["ts"]})
        return out

    # live riders (opt-in; keyed by session, TTL attribute expires_at; reads still filter)
    def put_live(self, session, label, lat, lng, speed_kmh, now=None):
        if not self.t_live:
            return
        now = now or time.time()
        self.t_live.put_item(Item=to_ddb({"session": session, "label": label, "lat": lat, "lng": lng,
                                          "speed_kmh": speed_kmh, "updated_at": now,
                                          "expires_at": int(now + LIVE_TTL_S)}))

    def delete_live(self, session):
        if self.t_live:
            self.t_live.delete_item(Key={"session": session})

    def list_live(self, now=None):
        if not self.t_live:
            return []
        now = now or time.time()
        return [i for i in self._scan(self.t_live) if i["updated_at"] + LIVE_TTL_S > now]

    # stations (48h TTL so StationObsTable stays small and free-tier safe)
    def put_station_obs(self, station_id, vis_m, rh, pm25, ts=None):
        t = ts or time.time()
        self.t_station.put_item(Item=to_ddb({"station_id": station_id, "ts": t,
                                             "vis_m": vis_m, "rh": rh, "pm25": pm25,
                                             "expires_at": int(t + 48 * 3600)}))

    def latest_station(self, station_id):
        from boto3.dynamodb.conditions import Key
        r = self.t_station.query(KeyConditionExpression=Key("station_id").eq(station_id),
                                 ScanIndexForward=False, Limit=1)
        return from_ddb(r["Items"][0]) if r["Items"] else None

    # junctions / officers
    def list_junctions(self):
        return self._scan(self.t_junctions)

    def list_officers(self):
        return self._scan(self.t_officers)

    def put_officer(self, officer):
        self.t_officers.put_item(Item=to_ddb(officer))
        return dict(officer)

    def set_officer_weights(self, oid, weights):
        if weights is None:
            resp = self.t_officers.update_item(Key={"id": oid}, UpdateExpression="REMOVE weights", ReturnValues="ALL_NEW")
        else:
            resp = self.t_officers.update_item(Key={"id": oid}, UpdateExpression="SET weights = :w",
                                               ExpressionAttributeValues={":w": to_ddb(weights)}, ReturnValues="ALL_NEW")
        return from_ddb(resp["Attributes"])

    # junction_state
    def get_junction_state(self, jid):
        r = self.t_state.get_item(Key={"junction_id": jid}).get("Item")
        return from_ddb(r) if r else None

    def list_junction_states(self):
        return {i["junction_id"]: i for i in self._scan(self.t_state)}

    def put_junction_state(self, jid, st):
        self.t_state.put_item(Item=to_ddb({**st, "junction_id": jid}))

    # rosters: payload kept as a JSON string + "LATEST" pointer for O(1) lookup (30d TTL on history)
    def put_roster(self, rid, payload, created_at):
        item = {"payload": json.dumps(payload), "created_at": Decimal(str(created_at))}
        self.t_rosters.put_item(Item={"roster_id": rid, "expires_at": int(created_at + 30 * 86400), **item})
        self.t_rosters.put_item(Item={"roster_id": "LATEST", **item})

    def latest_roster(self):
        r = self.t_rosters.get_item(Key={"roster_id": "LATEST"}).get("Item")
        if r:
            return json.loads(r["payload"])
        items = self._scan(self.t_rosters)
        return json.loads(max(items, key=lambda r: r["created_at"])["payload"]) if items else None

    # alerts
    def list_alerts(self):
        return [self._alert(a) for a in self._scan(self.t_alerts)]

    def get_alert(self, aid):
        r = self.t_alerts.get_item(Key={"alert_id": aid}).get("Item")
        return self._alert(from_ddb(r)) if r else None

    @staticmethod
    def _alert(a):
        a = dict(a)
        a["id"] = a.pop("alert_id", a.get("id"))
        return a

    def open_alert_for(self, junction_id):
        return next((a for a in self.list_alerts() if a["junction_id"] == junction_id and a["status"] == "pending"), None)

    def put_alert(self, junction_id, band, swap):
        aid = "al_" + uuid.uuid4().hex[:8]
        self.t_alerts.put_item(Item=to_ddb({"alert_id": aid, "junction_id": junction_id, "band": band,
                                            "swap": swap, "status": "pending"}))
        return {"id": aid, "junction_id": junction_id, "band": band, "swap": swap,
                "status": "pending", "decided_at": None}

    def update_alert(self, aid, status, decided_at):
        self.t_alerts.update_item(Key={"alert_id": aid},
                                  UpdateExpression="SET #s = :s, decided_at = :d",
                                  ExpressionAttributeNames={"#s": "status"},
                                  ExpressionAttributeValues={":s": status, ":d": Decimal(str(decided_at))})
