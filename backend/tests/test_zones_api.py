from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import zones_api
from app.auth import dev_token
from fogpace_core import zones

app = FastAPI()
app.include_router(zones_api.router)
c = TestClient(app)
P = {"Authorization": f"Bearer {dev_token('police')}"}
R = {"Authorization": f"Bearer {dev_token('rider')}"}
Q = "south=28&west=76&north=29&east=78&zoom=12"


def test_roles(monkeypatch):
    monkeypatch.setattr(zones_api, "fetch_cities_weather", lambda client=None: {})
    for url in ("/zones/cities", f"/zones/junctions?{Q}"):
        assert c.get(url).status_code == 401
        assert c.get(url, headers=R).status_code == 403
        assert c.get(url, headers=P).status_code == 200


def test_junctions_ok():
    j = c.get(f"/zones/junctions?{Q}&hour=6", headers=P).json()
    assert j["count"] == len(j["junctions"]) > 0
    assert all(x["provenance"] == "simulated" for x in j["junctions"])
    assert c.get("/zones/cities?hour=6", headers=P).json()[0]["fog_band"]


def test_live_open_meteo_zones_and_fallback(monkeypatch):
    class FakeResp:
        def __init__(self, data): self._data = data
        def json(self): return self._data

    class FakeClient:
        def get(self, url, params=None):
            if "forecast" in url:
                return FakeResp([{"current": {"visibility": 150.0, "relative_humidity_2m": 92}} for _ in zones.CITIES])
            return FakeResp([{"current": {"pm2_5": 110.0}} for _ in zones.CITIES])
        def close(self): pass

    zones_api._LIVE_CACHE.update(exp=0.0, data={})
    monkeypatch.setattr(zones_api.httpx, "Client", lambda timeout=4.0: FakeClient())
    j = c.get(f"/zones/junctions?{Q}", headers=P).json()
    assert j["junctions"] and all(x["provenance"] == "live" and x["band"] == "dense" and x["label"] == "fog" for x in j["junctions"])
    cj = c.get("/zones/city/delhi/junctions", headers=P).json()
    assert cj and all(x["provenance"] == "live" and x["pm25"] == 110.0 for x in cj)
    cities = c.get("/zones/cities", headers=P).json()
    assert cities[0]["provenance"] == "live" and cities[0]["fog_band"] == "dense"
    scores = zones_api.city_scores("delhi", [22, 23])
    assert len(scores) == len(cj) and all(len(v) == 2 for v in scores.values())

    # Offline fallback returns simulated values without error
    zones_api._LIVE_CACHE.update(exp=0.0, data={})
    monkeypatch.setattr(zones_api.httpx, "Client", lambda timeout=4.0: (_ for _ in ()).throw(RuntimeError("offline")))
    fb = c.get("/zones/city/delhi/junctions", headers=P).json()
    assert fb and all(x["provenance"] == "simulated" for x in fb)


def test_validation():
    bad = ["south=29&west=76&north=28&east=78&zoom=5", "south=28&west=78&north=29&east=76&zoom=5",
           "south=28&west=76&north=29&east=78&zoom=0", "south=28&west=76&north=29&east=78&zoom=20",
           "south=-91&west=76&north=29&east=78&zoom=5", "south=28&west=76&north=29&east=181&zoom=5",
           f"{Q}&hour=24"]
    for q in bad:
        assert c.get(f"/zones/junctions?{q}", headers=P).status_code == 400, q


def test_roster_for_another_city():
    from fastapi.testclient import TestClient
    from app import main
    from app.auth import dev_token
    c = TestClient(main.app)
    h = {"Authorization": "Bearer " + dev_token("police")}
    js = c.get("/zones/city/mumbai/junctions", headers=h).json()
    assert 5 <= len(js) <= 20 and all(j["id"].startswith("mumbai-") for j in js)
    ids = [o["id"] for o in main.store.list_officers()][:40]
    r = c.post("/roster", headers=h, json={"slots": ["22:00", "23:00"], "officer_ids": ids, "city": "mumbai"}).json()
    rows = r.get("assignments") or r.get("partial_assignments")
    assert rows and {a["junction_id"] for a in rows} <= {j["id"] for j in js}
    assert c.post("/roster", headers=h, json={"slots": ["22:00"], "officer_ids": ids, "city": "atlantis"}).status_code == 400
    assert c.get("/zones/city/atlantis/junctions", headers=h).status_code == 400
