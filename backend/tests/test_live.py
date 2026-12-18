import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import live
from app.auth import dev_token
from app.dynamo_store import DynamoStore
from app.store import MemoryStore


class FakeTable:
    def __init__(self, keys):
        self.keys, self.items = keys, {}

    def put_item(self, Item):
        assert not any(isinstance(v, float) for v in Item.values()), "DynamoDB rejects floats"
        self.items[tuple(Item[k] for k in self.keys)] = dict(Item)

    def delete_item(self, Key):
        self.items.pop(tuple(Key[k] for k in self.keys), None)

    def scan(self, **kw):
        return {"Items": list(self.items.values())}

S1, S2 = "sess-aaaaaaaa1", "sess-bbbbbbbb2"


@pytest.fixture
def c(monkeypatch):
    monkeypatch.setattr(live, "_store", MemoryStore(seed=False))
    monkeypatch.setattr(live, "SIMULATE", False)
    app = FastAPI()
    app.include_router(live.router)
    return TestClient(app)


def H(g):
    return {"Authorization": f"Bearer {dev_token(g)}"}


def post(c, s=S1, lat=13.03581, lng=77.59704, v=12):
    return c.post("/rider/location", json={"lat": lat, "lng": lng, "speed_kmh": v, "session": s}, headers=H("rider"))


def test_roles(c):
    assert c.get("/live/riders").status_code == 401
    assert c.get("/live/riders", headers=H("rider")).status_code == 403
    assert c.get("/rider/live", headers=H("police")).status_code == 403
    assert c.post("/rider/location", json={}, headers=H("police")).status_code in (403, 422)
    assert c.delete(f"/rider/location?session={S1}", headers=H("police")).status_code == 403


def test_overwrite_round_and_no_session_leak(c):
    assert post(c).status_code == 200
    post(c, lat=13.04, lng=77.6, v=0)
    r = c.get("/live/riders", headers=H("police")).json()["riders"]
    assert len(r) == 1 and r[0]["lat"] == 13.04 and not r[0]["moving"] and not r[0]["simulated"]
    post(c, lat=13.03581)
    r = c.get("/live/riders", headers=H("police")).json()["riders"][0]
    assert r["lat"] == 13.0358 and r["lng"] == 77.597
    assert S1 not in c.get("/live/riders", headers=H("police")).text
    assert r["label"].startswith("Rider ") and set(r) == {"label", "lat", "lng", "speed_kmh", "age_s", "moving", "simulated"}


def test_exclude_own_and_delete(c):
    post(c, S1); post(c, S2)
    assert len(c.get(f"/rider/live?session={S1}", headers=H("rider")).json()["riders"]) == 1
    assert len(c.get("/rider/live", headers=H("rider")).json()["riders"]) == 2
    assert c.delete(f"/rider/location?session={S1}", headers=H("rider")).status_code == 200
    assert len(c.get("/live/riders", headers=H("police")).json()["riders"]) == 1


def test_expiry(c):
    st = live._store
    st.put_live(S1, "Rider 1", 13.0, 77.5, 5, now=1000)
    assert len(st.list_live(1119)) == 1
    assert st.list_live(1121) == []


@pytest.mark.parametrize("body", [
    {"lat": 91, "lng": 77, "speed_kmh": 1, "session": S1},
    {"lat": 13, "lng": 181, "speed_kmh": 1, "session": S1},
    {"lat": 13, "lng": 77, "speed_kmh": -1, "session": S1},
    {"lat": 13, "lng": 77, "speed_kmh": 1, "session": "x"},
    {"lat": 13, "lng": 77, "speed_kmh": 1, "session": "bad session!!"},
])
def test_validation(c, body):
    assert c.post("/rider/location", json=body, headers=H("rider")).status_code in (400, 422)


def test_simulated(monkeypatch):
    a, b = live.simulated_riders(1_000_000), live.simulated_riders(1_000_000)
    assert a == b and len(a) == live.SIM_COUNT and all(r["simulated"] for r in a)
    later = live.simulated_riders(1_000_600)
    assert any(x != y for x, y in zip(a, later))
    assert any(not r["moving"] for r in a) and any(r["moving"] for r in a)
    for t in (0, 1e5, 1.7e9):
        for r in live.simulated_riders(t):
            assert live.BOX[0] <= r["lat"] <= live.BOX[1] and live.BOX[2] <= r["lng"] <= live.BOX[3]
            assert 0 <= r["speed_kmh"] <= 35


def test_simulated_flag_via_api(c, monkeypatch):
    monkeypatch.setattr(live, "SIMULATE", True)
    r = c.get("/live/riders", headers=H("police")).json()["riders"]
    assert len(r) == live.SIM_COUNT


def test_dynamo_live(monkeypatch):
    class R:
        def __init__(self): self.t = FakeTable(["session"])
        def Table(self, n): return self.t if n == "live" else FakeTable(["x"])
    monkeypatch.setenv("T_LIVE_RIDERS", "live")
    for k in "T_JUNCTIONS T_REPORTS T_STATION_OBS T_JUNCTION_STATE T_OFFICERS T_ROSTERS T_ALERTS".split():
        monkeypatch.setenv(k, k)
    st = DynamoStore(R())
    st.put_live(S1, "Rider 5", 13.0358, 77.597, 10.5, now=1000)
    st.put_live(S1, "Rider 5", 13.04, 77.6, 0, now=1010)       # overwrite
    got = st.list_live(1050)
    assert len(got) == 1 and got[0]["lat"] == 13.04 and got[0]["session"] == S1
    assert st.list_live(1131) == []
    st.delete_live(S1)
    assert st.list_live(1020) == []
