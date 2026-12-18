# HeatShift Police Rostering API

A FastAPI backend extension for the HeatShift React/Vite project. It creates traffic-police deployment recommendations using AQI, traffic density, road quality, accident and misdemeanour hotspots, weather, and each officer's cumulative exposure history.

## Run locally

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Open API docs at `http://localhost:8000/docs`; health check at `/health`.

## Endpoints

- `GET /health` — service health.
- `GET /api/v1/environment?latitude=13.04&longitude=80.23` — current US AQI and weather from Open-Meteo.
- `POST /api/v1/roster/allocate` — generate a fair roster from officer and zone data.

## Example request

```json
{
  "city": "Chennai",
  "shift_start": "08:00",
  "shift_end": "16:00",
  "fairness_weight": 0.65,
  "officers": [
    {"id": "P01", "name": "Officer 1", "prior_exposure_hours": 5, "prior_risk_points": 18},
    {"id": "P02", "name": "Officer 2", "prior_exposure_hours": 1, "prior_risk_points": 3},
    {"id": "P03", "name": "Officer 3", "prior_exposure_hours": 2, "prior_risk_points": 7}
  ],
  "zones": [
    {
      "id": "Z01", "name": "T Nagar Junction",
      "latitude": 13.0418, "longitude": 80.2337,
      "required_officers": 2, "aqi": 145, "traffic_index": 0.9,
      "road_quality": 0.55, "accident_rate": 4, "misdemeanor_rate": 8,
      "temperature_c": 34, "humidity_pct": 68, "rain_mm": 0, "wind_kph": 9
    },
    {
      "id": "Z02", "name": "Mambalam",
      "latitude": 13.033, "longitude": 80.22,
      "required_officers": 1, "aqi": 85, "traffic_index": 0.45,
      "road_quality": 0.85, "accident_rate": 1, "misdemeanor_rate": 2,
      "temperature_c": 32, "humidity_pct": 60, "rain_mm": 0, "wind_kph": 11
    }
  ]
}
```

## Risk model

Each input is normalised to 0–1. The default score is:

`Risk = 100 × (0.30 AQI + 0.20 traffic + 0.10 poor-road + 0.15 accident + 0.10 misdemeanour + 0.15 weather)`

The weights are configurable in the request. AQI is divided by 300; traffic is supplied as 0–1; road risk is `1 - road_quality`; incident rates are scaled and capped. Weather is a transparent prototype proxy based on temperature, humidity, rain and wind, **not a clinical WBGT calculation**.

The allocator fills high-risk zone slots first, then selects the eligible officer with the lowest cumulative exposure/workload cost. It respects officer availability and maximum shift hours. Historical exposure is supplied by the roster system; this API does not infer it.

## Live data integration

- **AQI/weather:** Open-Meteo current Air Quality and Forecast APIs are called by the environment endpoint.
- **Traffic:** connect an authorised provider such as TomTom or a municipal traffic feed. Convert its congestion/travel-time metric to `traffic_index` between 0 and 1.
- **Road quality:** ingest municipal road-condition surveys, maintenance/works feeds, or verified field reports. Convert to `road_quality` (1 good, 0 poor).
- **Accidents/misdemeanours:** ingest authorised police/municipal aggregate counts by zone and reporting period. Supply rates in `accident_rate` and `misdemeanor_rate`.

Do not scrape restricted police systems or use individual-level sensitive records without legal authority. Keep incident data aggregated and auditable.

## Important production work

This is a runnable MVP, not a validated public-safety deployment system. Before operational use, add authentication/RBAC, audit logs, database persistence, signed data provenance, rate limits, monitoring, a validated WBGT/heat-safety model, shift/rest constraints, union and department policy review, and human approval. The greedy allocator is transparent and suitable as a baseline; compare it against integer programming or min-cost flow before claiming optimality.
