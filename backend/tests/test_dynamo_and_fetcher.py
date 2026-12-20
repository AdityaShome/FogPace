"""DynamoStore against a tiny in-process fake of the boto3 Table API (no AWS, no moto)."""
import os
import time
from decimal import Decimal

import pytest

from app import station_fetcher
from app.dynamo_store import DynamoStore, from_ddb, to_ddb


class FakeTable:
    def __init__(self, keys):
        self.keys, self.items = keys, {}

    def _k(self, item):
        return tuple(item[k] for k in self.keys)

    def put_item(self, Item):
        for v in Item.values():
            assert not isinstance(v, float), "DynamoDB rejects floats"
        self.items[self._k(Item)] = dict(Item)

    def get_item(self, Key):
        i = self.items.get(tuple(Key[k] for k in self.keys))
        return {"Item": i} if i else {}

    def scan(self, **kw):
        return {"Items": list(self.items.values())}

    def update_item(self, Key, UpdateExpression="", ExpressionAttributeValues=None, **kw):
        i = self.items[tuple(Key[k] for k in self.keys)]
        vals = ExpressionAttributeValues or {}
        if ":h" in vals:                       # vote: ADD <field> :one, voters :v  with a not-already-voted condition
            if vals[":h"] in i.get("voters", set()):
                raise type("ConditionalCheckFailedException", (Exception,), {})()
            field = UpdateExpression.split()[1]
            i[field] = i.get(field, 0) + vals[":one"]
            i["voters"] = i.get("voters", set()) | vals[":v"]
        elif UpdateExpression.startswith("REMOVE "):
            i.pop(UpdateExpression.split()[1], None)
        elif ":w" in vals:
            i["weights"] = vals[":w"]
        else:
            i["status"], i["decided_at"] = vals[":s"], vals[":d"]
        return {"Attributes": dict(i)} if kw.get("ReturnValues") == "ALL_NEW" else {}

    def query(self, KeyConditionExpression, ScanIndexForward=True, Limit=None):
        conds = []

        def walk(c):          # boto3 condition tree: And -> (left, right); Equals/GreaterThan -> (Key, value)
            op = c.get_expression()["operator"]
            if op == "AND":
                walk(c._values[0]); walk(c._values[1])
            else:
                conds.append((op, c._values[0].name, c._values[1]))

        walk(KeyConditionExpression)
        rows = list(self.items.values())
        for op, name, val in conds:
            rows = [i for i in rows if (i[name] == val if op == "=" else i[name] > val)]
        rows.sort(key=lambda i: i[self.keys[1]], reverse=not ScanIndexForward)
        return {"Items": rows[:Limit] if Limit else rows}


class FakeResource:
    def __init__(self):
        self.tables = {}

    def Table(self, name):
        keys = {"junctions": ["junction_id"], "reports": ["junction_id", "ts"], "station": ["station_id", "ts"],
                "state": ["junction_id"], "officers": ["id"], "rosters": ["roster_id"], "alerts": ["alert_id"]}[name]
        return self.tables.setdefault(name, FakeTable(keys))


@pytest.fixture()
def store(monkeypatch):
    for env, name in [("T_JUNCTIONS", "junctions"), ("T_REPORTS", "reports"), ("T_STATION_OBS", "station"),
                      ("T_JUNCTION_STATE", "state"), ("T_OFFICERS", "officers"), ("T_ROSTERS", "rosters"),
                      ("T_ALERTS", "alerts")]:
        monkeypatch.setenv(env, name)
    return DynamoStore(FakeResource())


def test_decimal_roundtrip():
    x = {"a": 1.5, "b": [2, {"c": 0.25}]}
    d = to_ddb(x)
    assert isinstance(d["a"], Decimal) and from_ddb(d) == x


def test_dynamo_store_end_to_end(store):
    from app import service
    from app.store import _seed
    for j in _seed("junctions.json"):
        store.t_junctions.put_item(Item=to_ddb(j))
    for o in _seed("officers.json"):
        store.t_officers.put_item(Item=to_ddb(o))
    now = time.time()
    store.put_report("J3", "lt50", now - 60)
    store.put_report("J3", "lt200", now - 30)
    store.put_report("J3", "lt50", now - 5000)      # long expired
    assert len(store.live_reports("J3", now)) == 2
    store.put_station_obs("S1", 400, 90, 80, now - 30)
    assert store.latest_station("S1")["vis_m"] == 400
    service.run_fusion(store, now)
    st = store.get_junction_state("J3")
    assert st["band"] == "very_dense" and st["n_reports"] == 2


def test_dynamo_alerts_and_roster(store):
    a = store.put_alert("J3", "dense", {"out": "O1", "in": "O2"})
    assert store.open_alert_for("J3")["id"] == a["id"]
    store.update_alert(a["id"], "approved", time.time())
    assert store.get_alert(a["id"])["status"] == "approved"
    assert store.open_alert_for("J3") is None
    store.put_roster("r1", {"roster_id": "r1", "metrics": {"max_exposure": 3.2}}, time.time())
    assert store.latest_roster()["metrics"]["max_exposure"] == 3.2


class FakeClient:
    def __init__(self, fail=()):
        self.fail = fail

    def get(self, url, params):
        if params["latitude"] in self.fail:
            raise RuntimeError("down")
        cur = ({"visibility": 180.0, "relative_humidity_2m": 93} if "forecast" in url else {"pm2_5": 120.0})
        return type("R", (), {"json": lambda self: {"current": cur}})()


def test_station_fetcher_tolerates_one_station_down():
    from app.store import MemoryStore
    s = MemoryStore(seed=False)
    stations = [{"station_id": "S1", "lat": 1.0, "lng": 1.0}, {"station_id": "S2", "lat": 2.0, "lng": 2.0}]
    assert station_fetcher.run(s, FakeClient(fail=(1.0,)), stations) == 1
    assert s.latest_station("S2")["vis_m"] == 180.0 and s.latest_station("S1") is None


def test_dynamo_recent_reports_anonymous_and_expiring(store):
    now = time.time()
    store.put_report("J3", "lt50", now - 60, lat=13.035, lng=77.595, reporter_hash="h1")
    store.put_report("J3", "lt200", now - 20, lat=13.035, lng=77.595, reporter_hash="h1")  # same rider updates
    store.put_report("J3", "lt50", now - 5000, lat=13.035, lng=77.595)   # expired
    store.put_report("J1", "lt200", now - 10)                           # old-style report, no position
    rows = store.recent_reports(now)
    assert len(rows) == 1 and set(rows[0]) == {"id", "lat", "lng", "vis_class", "hazard", "confirms", "disputes", "age_s"}
    live = store.live_reports("J3", now)
    assert len(live) == 1 and live[0]["vis_class"] == "lt200"


def test_dynamo_hazard_votes_and_road_hazards(store):
    now = time.time()
    rid, _ = store.put_report("J3", "lt200", now - 30, lat=13.035, lng=77.595, hazard="rain", owner_sub="alice")
    store.put_report("J3", "clear", now - 31, lat=13.035, lng=77.595, hazard="slippery")
    assert len(store.live_reports("J3", now)) == 1                       # road hazard never feeds fog
    assert store.vote_report(rid, "alice-key", "confirm", now) == {"confirms": 1, "disputes": 0}
    assert store.vote_report(rid, "alice-key", "confirm", now) == "duplicate"
    assert store.vote_report("rep_none", "x", "confirm", now) is None
    assert len(store.live_reports("J3", now)) == 2                       # report + 1 confirmation
    for v in ("b", "c", "d"):
        store.vote_report(rid, v, "dispute", now)
    assert [r["hazard"] for r in store.recent_reports(now)] == ["slippery"]   # disputed away


def test_dynamo_weights_optional_live_and_handlers(store, monkeypatch):
    import handlers
    from app import service
    from app.store import _seed
    assert store.list_live() == []
    store.put_live("s1", "Rider 1", 13.0, 77.5, 0)
    store.delete_live("s1")
    for o in _seed("officers.json"):
        store.t_officers.put_item(Item=to_ddb(o))
    w = {"age": 0, "health": 0, "skill": 1, "freshness": 0}
    assert store.set_officer_weights("O1", w)["weights"] == w
    assert "weights" not in store.set_officer_weights("O1", None)
    monkeypatch.setattr(handlers, "store", store)
    assert handlers.seed({}, None) == {"ok": True}
    assert handlers.fusion({}, None)["junctions"] == len(store.list_junctions())
    assert len(store.list_junction_states()) == len(store.list_junctions())
    # Verify latest_roster uses the O(1) LATEST pointer without scanning
    store.put_roster("r1", {"roster_id": "r1"}, 100.0)
    monkeypatch.setattr(store.t_rosters, "scan", lambda **kw: (_ for _ in ()).throw(AssertionError("should not scan")))
    assert store.latest_roster()["roster_id"] == "r1"
    # Verify run_fusion deduplicates latest_station per station_id
    calls = []
    orig = store.latest_station
    monkeypatch.setattr(store, "latest_station", lambda sid: calls.append(sid) or orig(sid))
    service.run_fusion(store, now=time.time())
    assert len(calls) == len(set(calls)) < len(store.list_junctions())   # once per station, not per junction
    monkeypatch.setattr(station_fetcher, "run", lambda s: 2)
    assert handlers.stations({}, None) == {"written": 2}
    res = handlers.api({"version": "2.0", "routeKey": "GET /health", "rawPath": "/health",
                        "rawQueryString": "", "headers": {},
                        "requestContext": {"http": {"method": "GET", "path": "/health", "sourceIp": "127.0.0.1"}}}, None)
    assert res["statusCode"] == 200

    # CloudFormation CustomResource Create + Delete paths
    sent = []
    monkeypatch.setattr(handlers, "_cfn_respond", lambda ev, ctx, st, data=None, reason="": sent.append((ev["RequestType"], st)))
    handlers.seed({"ResponseURL": "https://cfn.invalid/cb", "RequestType": "Create",
                   "StackId": "s", "RequestId": "r", "LogicalResourceId": "Seed"}, None)
    handlers.seed({"ResponseURL": "https://cfn.invalid/cb", "RequestType": "Delete",
                   "StackId": "s", "RequestId": "r", "LogicalResourceId": "Seed"}, None)
    assert sent == [("Create", "SUCCESS"), ("Delete", "SUCCESS")]
