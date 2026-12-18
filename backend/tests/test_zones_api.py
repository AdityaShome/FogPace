from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import zones_api
from app.auth import dev_token

app = FastAPI()
app.include_router(zones_api.router)
c = TestClient(app)
P = {"Authorization": f"Bearer {dev_token('police')}"}
R = {"Authorization": f"Bearer {dev_token('rider')}"}
Q = "south=28&west=76&north=29&east=78&zoom=12"


def test_roles():
    for url in ("/zones/cities", f"/zones/junctions?{Q}"):
        assert c.get(url).status_code == 401
        assert c.get(url, headers=R).status_code == 403
        assert c.get(url, headers=P).status_code == 200


def test_junctions_ok():
    j = c.get(f"/zones/junctions?{Q}&hour=6", headers=P).json()
    assert j["count"] == len(j["junctions"]) > 0
    assert all(x["provenance"] == "simulated" for x in j["junctions"])
    assert c.get("/zones/cities", headers=P).json()[0]["fog_band"]


def test_validation():
    bad = ["south=29&west=76&north=28&east=78&zoom=5", "south=28&west=78&north=29&east=76&zoom=5",
           "south=28&west=76&north=29&east=78&zoom=0", "south=28&west=76&north=29&east=78&zoom=20",
           "south=-91&west=76&north=29&east=78&zoom=5", "south=28&west=76&north=29&east=181&zoom=5",
           f"{Q}&hour=24"]
    for q in bad:
        assert c.get(f"/zones/junctions?{q}", headers=P).status_code == 400, q
