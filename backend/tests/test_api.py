import pytest
from fastapi.testclient import TestClient

from app import main, service
from app.auth import dev_token
from app.store import MemoryStore

RIDER = {"Authorization": f"Bearer {dev_token('rider', 'r1')}"}
RIDER2 = {"Authorization": f"Bearer {dev_token('rider', 'r2')}"}
POLICE = {"Authorization": f"Bearer {dev_token('police')}"}
J3 = {"lat": 13.0358, "lng": 77.5970}   # Hebbal Flyover
SLOTS = ["22:00", "23:00", "00:00"]


@pytest.fixture()
def client():
    main.store = MemoryStore()
    service_store = main.store
    return TestClient(main.app), service_store


def test_roles_enforced(client):
    c, _ = client
    assert c.get("/junctions").status_code == 401
    assert c.get("/junctions", headers=RIDER).status_code == 403
    assert c.post("/reports", headers=POLICE, json={**J3, "vis_class": "lt50", "speed_kmh": 0}).status_code == 403
    assert c.get("/junctions", headers=POLICE).status_code == 200


def test_report_rejected_while_moving_and_bad_input(client):
    c, _ = client
    r = c.post("/reports", headers=RIDER, json={**J3, "vis_class": "lt50", "speed_kmh": 30})
    assert r.status_code == 400 and r.json()["error"] == "bad_request"
    assert c.post("/reports", headers=RIDER, json={**J3, "vis_class": "thick", "speed_kmh": 0}).status_code == 400


def test_two_reports_then_fusion_drives_advice_and_map(client):
    c, store = client
    for hdr, v in ((RIDER, "lt50"), (RIDER2, "lt200")):
        r = c.post("/reports", headers=hdr, json={**J3, "vis_class": v, "speed_kmh": 0})
        assert r.status_code == 202 and r.json()["report_id"]
    assert c.post("/internal/fusion", headers=POLICE).status_code == 200
    adv = c.get("/rider/advice", headers=RIDER, params={**J3, "speed_kmh": 40}).json()
    assert adv["junction_id"] == "J3" and adv["band"] == "very_dense" and adv["hold"] is True
    assert adv["safe_pace_kmh"] is None
    j3 = next(j for j in c.get("/junctions", headers=POLICE).json() if j["id"] == "J3")
    assert j3["reports"] == 2 and j3["band"] == "very_dense" and j3["hazard"] > 0.5


def test_single_report_does_not_change_junction(client):
    c, _ = client
    c.post("/reports", headers=RIDER, json={**J3, "vis_class": "lt50", "speed_kmh": 0})
    c.post("/internal/fusion", headers=POLICE)
    j3 = next(j for j in c.get("/junctions", headers=POLICE).json() if j["id"] == "J3")
    assert j3["band"] == "none"


def test_roster_endpoint_shape_and_infeasible(client):
    c, store = client
    ids = list(store.officers)
    r = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids}).json()
    assert r["feasible"] and len(r["assignments"]) == len(store.junctions) * len(SLOTS)
    assert {"max_exposure", "worst_post_h", "baseline"} <= set(r["metrics"])
    bad = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids[:2]}).json()
    assert bad["feasible"] is False and bad["unmet_rule"]
    assert c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ["nope"]}).status_code == 400


def test_alert_flow(client):
    c, store = client
    ids = list(store.officers)
    c.post("/roster", headers=POLICE, json={"slots": ["00:00"], "officer_ids": ids})
    store.put_station_obs("S1", vis_m=30, rh=95, pm25=60)
    c.post("/internal/fusion", headers=POLICE)
    alerts = c.get("/alerts", headers=POLICE).json()
    assert alerts, "dense station reading should raise at least one alert"
    ins = [a["swap"]["in"] for a in alerts]
    assert len(ins) == len(set(ins))   # no officer proposed twice
    for a in alerts:
        assert a["status"] == "pending" and a["swap"]["out"] != a["swap"]["in"]
    if alerts:
        aid = alerts[0]["id"]
        assert c.post(f"/alerts/{aid}/decision", headers=POLICE, json={"action": "approve"}).json() == {"status": "approved"}
        assert c.post(f"/alerts/{aid}/decision", headers=POLICE, json={"action": "dismiss"}).status_code == 400


def test_officers_hides_age(client):
    c, _ = client
    o = c.get("/officers", headers=POLICE).json()[0]
    assert set(o) == {"id", "name", "tier", "skill", "exposure_today", "weights"}


def test_infeasible_roster_returns_diagnosis_and_partial(client, monkeypatch):
    from datetime import datetime
    import time
    t = datetime(2026, 12, 19, 21, 0, tzinfo=service.TZ).timestamp()
    monkeypatch.setattr(time, "time", lambda: t)
    c, store = client
    for o in store.officers.values():
        o["tier"] = "restricted"          # nobody may take a high-hazard post
    c.post("/reports", headers=RIDER, json={**J3, "vis_class": "lt50", "speed_kmh": 0})
    c.post("/reports", headers=RIDER2, json={**J3, "vis_class": "lt200", "speed_kmh": 0})
    c.post("/internal/fusion", headers=POLICE)
    r = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": list(store.officers)}).json()
    assert r["feasible"] is False and r["assignments"] == []
    assert r["diagnosis"]["junction_id"] == "J3" and "tier" in r["diagnosis"]["blocked"][0]["reasons"]
    assert any(s["kind"] == "tier_review" for s in r["diagnosis"]["suggestions"])
    assert {u["junction_id"] for u in r["unstaffed"]} == {"J3"}
    assert sum(a["officer_id"] is not None for a in r["partial_assignments"]) == (len(store.junctions) - 1) * len(SLOTS)


def test_rider_map_endpoint_is_rider_only_and_aggregate(client):
    c, _ = client
    assert c.get("/rider/junctions", headers=POLICE).status_code == 403
    rows = c.get("/rider/junctions", headers=RIDER).json()
    assert len(rows) == len(main.store.junctions) and set(rows[0]) == {"id", "name", "lat", "lng", "band", "label", "provenance"}


def test_rider_reports_are_anonymous_coarse_and_rider_only(client):
    c, _ = client
    c.post("/reports", headers=RIDER, json={"lat": 13.03583, "lng": 77.59712, "vis_class": "lt50", "speed_kmh": 0})
    assert c.get("/rider/reports", headers=POLICE).status_code == 403
    rows = c.get("/rider/reports", headers=RIDER).json()
    assert len(rows) == 1 and set(rows[0]) == {"lat", "lng", "vis_class", "age_s"}
    assert rows[0]["lat"] == 13.035 and rows[0]["lng"] == 77.595          # snapped to the grid, not exact
    assert main.coarse(13.03583) != 13.03583


def test_officer_weights_save_validate_clear_and_affect_roster(client):
    c, store = client
    ids = list(store.officers)
    own = {"skill": 1, "age": 0, "health": 0, "freshness": 0}
    assert c.put("/officers/O1/weights", headers=RIDER, json={"weights": own}).status_code == 403
    assert c.put("/officers/O1/weights", headers=POLICE, json={"weights": own}).json() == {"id": "O1", "weights": own}
    assert next(o for o in c.get("/officers", headers=POLICE).json() if o["id"] == "O1")["weights"] == own
    r = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids}).json()
    assert r["custom_weights"] == ["O1"]                                   # saved weights are used
    r = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids, "officer_weights": {"O1": None}}).json()
    assert r["custom_weights"] == []                                       # request can ignore them
    for bad in ({"colour": 1}, {"skill": 2}, {"skill": 0, "age": 0}, {}):
        assert c.put("/officers/O1/weights", headers=POLICE, json={"weights": bad}).status_code == 400
    assert c.put("/officers/NOPE/weights", headers=POLICE, json={"weights": own}).status_code == 400
    assert c.put("/officers/O1/weights", headers=POLICE, json={"weights": None}).json()["weights"] is None
    assert c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids,
                  "officer_weights": {"O2": {"skill": 0, "age": 0}}}).status_code == 400


def test_demo_loading_is_anonymous_coarse_and_expires():
    import json
    from importlib import resources
    from app.demo import load_demo
    raw = json.loads(resources.files("fogpace_core.sim").joinpath("sample_reports.json").read_text(encoding="utf-8"))
    store, now = MemoryStore(), 1_000_000.0
    res = load_demo(store, now=now)
    fresh = [r for r in raw if r["age_s"] < 900]
    assert res["reports"] == len(fresh) > 100 and res["skipped"] == len(raw) - len(fresh)
    assert len(store.reports) == len(fresh)
    for r in store.reports:
        assert "rider" not in r and not any("rider" in str(k) for k in r)
        assert r["lat"] == round(round(r["lat"] / 0.005) * 0.005, 3)
        assert r["lng"] == round(round(r["lng"] / 0.005) * 0.005, 3)
    assert store.latest_station("S1") and store.latest_station("S2")


def test_demo_skips_expired_reports(monkeypatch):
    from app import demo
    from app.demo import load_demo
    import io, json
    class F(io.StringIO):
        def __enter__(self): return self
    rows = [{"rider": "r1", "junction_id": "J1", "vis_class": "lt50", "lat": 12.97, "lng": 77.59, "age_s": 100},
            {"rider": "r2", "junction_id": "J1", "vis_class": "lt50", "lat": 12.97, "lng": 77.59, "age_s": 901}]
    class P:
        def joinpath(self, n): return self
        def open(self, *a, **k): return F(json.dumps(rows))
    store = MemoryStore()
    monkeypatch.setattr(demo.resources, "files", lambda pkg: P())
    assert load_demo(store, now=5000.0)["reports"] == 1 and len(store.reports) == 1


def test_demo_then_fusion_has_several_junctions_in_fog(client, monkeypatch):
    import time
    from app.demo import load_demo
    c, store = client
    load_demo(store)
    assert c.post("/internal/fusion", headers=POLICE).status_code == 200
    rows = c.get("/junctions", headers=POLICE).json()
    assert len(rows) == len(store.junctions)
    assert sum(j["band"] != "none" for j in rows) >= 3
    foggy = [j for j in rows if j["band"] != "none"]
    assert 5 <= len(foggy) <= 22
    assert len({j["band"] for j in foggy}) >= 3
    assert all("provenance" in j for j in rows)
    assert {j["provenance"] for j in rows} <= {"live", "estimate"}
    rr = c.get("/rider/reports", headers=RIDER).json()
    assert len(rr) > 100 and set(rr[0]) == {"lat", "lng", "vis_class", "age_s"}


def test_make_store_demo_env(monkeypatch):
    from app.store import make_store
    monkeypatch.delenv("FOGPACE_STORE", raising=False)
    monkeypatch.setenv("FOGPACE_DEMO", "1")
    assert len(make_store().reports) > 100
    monkeypatch.setenv("FOGPACE_DEMO", "0")
    assert make_store().reports == []


def test_verify_jwt_rejects_unsigned_and_expired(client, monkeypatch):
    import time
    from app.auth import _b64
    c, _ = client
    monkeypatch.setenv("FOGPACE_VERIFY_JWT", "1")
    assert c.get("/junctions", headers=POLICE).status_code == 401
    expired = f"{_b64({'alg': 'RS256'})}.{_b64({'cognito:groups': ['police'], 'exp': time.time() - 10})}."
    assert c.get("/junctions", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    valid = f"{_b64({'alg': 'RS256'})}.{_b64({'cognito:groups': ['police'], 'exp': time.time() + 60})}."
    assert c.get("/junctions", headers={"Authorization": f"Bearer {valid}"}).status_code == 200


def test_optimizations_preserve_contract_and_cache_headers(client):
    c, store = client
    r_j = c.get("/junctions", headers=POLICE)
    r_rj = c.get("/rider/junctions", headers=RIDER)
    assert r_j.headers.get("cache-control") == "private, max-age=15"
    assert r_rj.headers.get("cache-control") == "private, max-age=15"
    ids = list(store.officers)
    r = c.post("/roster", headers=POLICE, json={"slots": SLOTS, "officer_ids": ids, "include_stability": False}).json()
    assert r["feasible"] is True and r["stability_pct"] is None and len(r["assignments"]) == len(store.junctions) * len(SLOTS)


def test_route_eta_with_osrm_mock_and_fog_delay(client, monkeypatch):
    c, store = client
    j1 = store.junctions["J1"]
    j3 = store.junctions["J3"]

    class FakeResp:
        def raise_for_status(self): pass
        def json(self):
            return {"routes": [{"distance": 9000.0, "duration": 900.0,
                                "geometry": {"coordinates": [[j1["lng"], j1["lat"]], [j3["lng"], j3["lat"]]]}}]}

    class FakeClient:
        def get(self, url, params): return FakeResp()
        def close(self): pass

    service._ROUTE_CACHE.clear()
    monkeypatch.setattr(service.httpx, "Client", lambda timeout=3.0: FakeClient())
    clear = c.get("/rider/advice", headers=RIDER,
                  params={"lat": j1["lat"], "lng": j1["lng"], "speed_kmh": 30, "dest_junction_id": "J3"}).json()
    assert clear["route_source"] == "osrm" and clear["distance_km"] == 9.0
    assert clear["baseline_eta_min"] == 15.0 and clear["eta_minutes"] == 15.0 and clear["fog_delay_min"] == 0.0
    assert len(clear["route_coords"]) >= 2

    # Make J3 dense fog -> route should show fog delay AND max_speed_kmh even when under speed
    other_rider = {"Authorization": "Bearer " + dev_token("rider", sub="other-rider")}   # one report per rider counts
    c.post("/reports", headers=RIDER, json={"lat": j3["lat"], "lng": j3["lng"], "vis_class": "lt200", "speed_kmh": 0})
    c.post("/reports", headers=other_rider, json={"lat": j3["lat"], "lng": j3["lng"], "vis_class": "lt200", "speed_kmh": 0})
    c.post("/internal/fusion", headers=POLICE)
    dense = c.get("/rider/advice", headers=RIDER,
                  params={"lat": j1["lat"], "lng": j1["lng"], "speed_kmh": 30, "dest_junction_id": "J3"}).json()
    assert dense["route_band"] == "dense" and dense["fog_delay_min"] > 0 and dense["eta_minutes"] > 15.0
    under = c.get("/rider/advice", headers=RIDER, params={"lat": j3["lat"], "lng": j3["lng"], "speed_kmh": 0}).json()
    assert under["safe_pace_kmh"] is None and under["max_speed_kmh"] == 40

    # Make J3 very_dense -> route_hold True while still computing ETA and fog delay
    c.post("/reports", headers=RIDER, json={"lat": j3["lat"], "lng": j3["lng"], "vis_class": "lt50", "speed_kmh": 0})
    c.post("/internal/fusion", headers=POLICE)
    hold = c.get("/rider/advice", headers=RIDER,
                 params={"lat": j1["lat"], "lng": j1["lng"], "speed_kmh": 30, "dest_junction_id": "J3"}).json()
    assert hold["route_hold"] is True and hold["hold"] is True
    assert hold["eta_minutes"] > dense["eta_minutes"] and hold["fog_delay_min"] > dense["fog_delay_min"]
    assert "ETA is uncertain" not in hold["eta_note"]

    # Bad destination validation
    assert c.get("/rider/advice", headers=RIDER, params={"lat": j1["lat"], "lng": j1["lng"], "dest_junction_id": "NOPE"}).status_code == 400
    assert c.get("/rider/advice", headers=RIDER, params={"lat": j1["lat"], "lng": j1["lng"], "dest_lat": 13.0}).status_code == 400


def test_route_eta_falls_back_when_osrm_unreachable(client, monkeypatch):
    c, store = client
    j1 = store.junctions["J1"]
    j3 = store.junctions["J3"]
    service._ROUTE_CACHE.clear()
    monkeypatch.setattr(service.httpx, "Client", lambda timeout=3.0: (_ for _ in ()).throw(RuntimeError("offline")))
    res = c.get("/rider/advice", headers=RIDER,
                params={"lat": j1["lat"], "lng": j1["lng"], "dest_lat": j3["lat"], "dest_lng": j3["lng"],
                        "dest_label": "Drop Spot"}).json()
    assert res["route_source"] == "estimate" and res["distance_km"] > 0 and res["eta_minutes"] > 0
    assert res["dest_label"] == "Drop Spot" and service._ROUTE_CACHE == {}


def test_route_eta_with_address_geocoding_and_fallbacks(client, monkeypatch):
    c, store = client
    j1, j3 = store.junctions["J1"], store.junctions["J3"]
    service._ROUTE_CACHE.clear()
    service._GEO_CACHE.clear()

    class FakeResp:
        def __init__(self, data): self._data = data
        def raise_for_status(self): pass
        def json(self): return self._data

    class FakeClient:
        def get(self, url, params=None, headers=None):
            if "nominatim" in url or (params and "q" in params):
                if "UnknownNowhere" in params["q"]:
                    return FakeResp([])
                return FakeResp([{"lat": str(j3["lat"]), "lon": str(j3["lng"]),
                                  "display_name": "Indiranagar, Bengaluru, Karnataka, India"}])
            return FakeResp({"routes": [{"distance": 6000.0, "duration": 600.0,
                                         "geometry": {"coordinates": [[j1["lng"], j1["lat"]], [j3["lng"], j3["lat"]]]}}]})
        def close(self): pass

    monkeypatch.setattr(service.httpx, "Client", lambda timeout=3.0: FakeClient())
    ok = c.get("/rider/advice", headers=RIDER,
               params={"lat": j1["lat"], "lng": j1["lng"], "dest_address": "Indiranagar, Bengaluru"}).json()
    assert ok["dest_label"] == "Indiranagar, Bengaluru" and ok["eta_minutes"] == 10.0 and ok["distance_km"] == 6.0

    # Unknown address -> 400
    assert c.get("/rider/advice", headers=RIDER,
                 params={"lat": j1["lat"], "lng": j1["lng"], "dest_address": "UnknownNowhere"}).status_code == 400

    # Direct "lat, lng" string and offline junction-name fallback
    service._ROUTE_CACHE.clear()
    service._GEO_CACHE.clear()
    monkeypatch.setattr(service.httpx, "Client", lambda timeout=3.0: (_ for _ in ()).throw(RuntimeError("offline")))
    coords = c.get("/rider/advice", headers=RIDER,
                   params={"lat": j1["lat"], "lng": j1["lng"], "dest_address": f"{j3['lat']}, {j3['lng']}"}).json()
    assert coords["dest_lat"] == j3["lat"] and coords["eta_minutes"] > 0
    jmatch = c.get("/rider/advice", headers=RIDER,
                   params={"lat": j1["lat"], "lng": j1["lng"], "dest_address": "Hebbal"}).json()
    assert jmatch["dest_label"] == j3["name"] and jmatch["eta_minutes"] > 0


def test_rider_junction_card_has_no_officers_or_station():
    from fastapi.testclient import TestClient
    from app import main
    c = TestClient(main.app)
    hr = {"Authorization": "Bearer " + dev_token("rider")}
    jid = main.store.list_junctions()[0]["junction_id"]
    d = c.get(f"/rider/junctions/{jid}/detail", headers=hr).json()
    assert {"why", "forecast", "safe_pace", "reports"} <= set(d)
    assert not ({"posted", "station", "parts"} & set(d))
    assert c.get(f"/rider/junctions/{jid}/detail", headers={"Authorization": "Bearer " + dev_token("police")}).status_code == 403
    assert c.get("/rider/junctions/NOPE/detail", headers=hr).status_code == 404


def test_add_officer_endpoint(client):
    c, store = client
    body = {"name": "Officer New", "age": 30, "tier": "standard", "skill": 0.85, "exposure_today": 0.0}
    assert c.post("/officers", headers=RIDER, json=body).status_code == 403
    r = c.post("/officers", headers=POLICE, json=body)
    assert r.status_code == 201
    o = r.json()
    assert o["name"] == "Officer New" and "age" not in o and o["id"] in store.officers
    assert c.post("/officers", headers=POLICE, json={**body, "id": o["id"]}).status_code == 400
    assert any(x["id"] == o["id"] for x in c.get("/officers", headers=POLICE).json())


def test_same_rider_repeat_reports_do_not_inflate_count(client):
    c, store = client
    for v in ("lt50", "lt200", "lt50"):
        assert c.post("/reports", headers=RIDER, json={**J3, "vis_class": v, "speed_kmh": 0}).status_code == 202
    assert c.post("/internal/fusion", headers=POLICE).status_code == 200
    j3 = next(j for j in c.get("/junctions", headers=POLICE).json() if j["id"] == "J3")
    assert j3["reports"] == 1 and j3["band"] == "none"
    assert len(c.get("/rider/reports", headers=RIDER).json()) == 1
    assert "r1" not in str(store.reports)
