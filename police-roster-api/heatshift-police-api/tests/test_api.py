from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def test_health():
    assert client.get("/health").json()["status"] == "ok"

def test_allocation_balances_and_covers():
    payload = {
        "city": "Test City",
        "officers": [
            {"id": "1", "name": "A", "prior_exposure_hours": 8},
            {"id": "2", "name": "B", "prior_exposure_hours": 0}
        ],
        "zones": [
            {"id": "x", "name": "Hot Junction", "latitude": 1, "longitude": 1,
             "required_officers": 1, "aqi": 250, "traffic_index": 0.9,
             "road_quality": 0.3, "accident_rate": 5, "misdemeanor_rate": 10},
            {"id": "y", "name": "Other Road", "latitude": 2, "longitude": 2,
             "required_officers": 1, "aqi": 40, "traffic_index": 0.2,
             "road_quality": 0.9, "accident_rate": 0, "misdemeanor_rate": 1}
        ]
    }
    result = client.post("/api/v1/roster/allocate", json=payload)
    assert result.status_code == 200
    data = result.json()
    assert data["metrics"]["slots_unstaffed"] == 0
    assert len(data["assignments"]) == 2
    assert data["zone_risks"][0]["risk_score"] >= data["zone_risks"][1]["risk_score"]
