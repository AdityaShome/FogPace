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

    def update_item(self, Key, ExpressionAttributeValues, **kw):
        i = self.items[tuple(Key[k] for k in self.keys)]
        i["status"], i["decided_at"] = ExpressionAttributeValues[":s"], ExpressionAttributeValues[":d"]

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
    store.put_report("J3", "lt50", now - 60, lat=13.035, lng=77.595)
    store.put_report("J3", "lt50", now - 5000, lat=13.035, lng=77.595)   # expired
    store.put_report("J1", "lt200", now - 10)                           # old-style report, no position
    rows = store.recent_reports(now)
    assert len(rows) == 1 and set(rows[0]) == {"lat", "lng", "vis_class", "age_s"}
