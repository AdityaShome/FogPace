# FogPace

**Delivery riders tap one button to report fog. FogPace turns those reports into a junction-level fog map, gives traffic police a fair hourly duty roster, and tells riders how to slow down safely.**

Built for the AWS Winter Hacks 2026. Demo city: Bengaluru.

## The problem

Every winter, dense fog and smog cut visibility on Indian roads to under 50 m. Two groups pay for it:

- **Riders** keep their pace and get hurt, because nobody tells them how bad it is a few junctions ahead.
- **Traffic police** are posted at foggy junctions with a plain round-robin roster. The same officers get the worst posts, including officers who are old, unwell or less trained for fog.

Weather stations are too far apart to see one junction. Riders are already out there.

## What it does

| For | What you get |
| --- | --- |
| **Riders** | One-tap report (clear / under 200 m / under 50 m, only when stopped). Slow-down-only safe pace, an honest ETA with the fog delay, a map with fog at nearby junctions. Works offline (reports queue). Sharing live location is opt-in and never stored as a trail. |
| **Police control room** | Hazard map (2D and 3D) with a colour gradient for fog and PM2.5. Click a junction for a card: why this score, next 6 hours, safe pace, who is posted. A fair roster with a timeline player. What-if weight sliders, per-officer weights, and a clear reason when a roster cannot be made (with a partial roster, gaps marked UNSTAFFED). |
| **Both** | Every number says where it came from: live, estimate or simulated. |

### How the roster stays fair and explainable

- **Hard rules, always on:** officers marked restricted or sensitive never get high-hazard posts; a high-hazard post needs skill of at least 0.5; nobody takes the worst post two hours in a row; one officer per junction per hour.
- **Fitness score:** `0.167 Age + 0.333 Health + 0.25 Skill + 0.25 Freshness` (weights are editable, globally and per officer). Freshness means how little fog the officer has had so far, compared with the team.
- **Assignment:** Hungarian algorithm with an exposure-balance term.
- **Fuse rule for riders' reports:** lowest credible visibility wins, a report expires after 15 minutes, a junction needs 2 or more fresh reports or support from a weather station. One rider's report counts once.

## Architecture

```mermaid
flowchart LR
  R[Rider app<br/>React / Expo] -->|JWT| APIGW[API Gateway<br/>HTTP API + Cognito authorizer]
  P[Police console<br/>React + Leaflet + MapLibre] -->|JWT| APIGW
  APIGW --> API[Lambda: FastAPI via Mangum]
  API <--> DDB[(DynamoDB<br/>reports, live riders, junction state,<br/>officers, rosters, alerts, station obs)]
  EB5[EventBridge every 5 min] --> FUS[Lambda: fusion job]
  EB15[EventBridge every 15 min] --> STN[Lambda: station fetcher]
  STN -->|Open-Meteo| WX[(Weather + air quality)]
  STN --> DDB
  FUS --> DDB
  API -.uses.-> CORE[[Lambda layer: fogpace_core<br/>fuse, hazard, roster, safe pace]]
  FUS -.uses.-> CORE
  COG[Cognito<br/>rider and police groups] --> APIGW
```

| AWS service | Where it fits |
| --- | --- |
| **Lambda** | API (FastAPI behind Mangum), fusion job, station fetcher, seed loader. The core engine ships as a Lambda layer. |
| **API Gateway (HTTP API)** | Public API with a JWT authorizer. |
| **Cognito** | Sign-in. Two groups, `rider` and `police`, decide what each user can call. |
| **DynamoDB** | 8 tables. Reports and live riders expire by TTL (15 min and 2 min). |
| **EventBridge** | Schedules fusion (5 min) and weather fetch (15 min). |
| **Rekognition** | Optional fog double-check. The rider can send one photo (never stored) and get labels back. |
| **CloudWatch** | Lambda logs. |
| **SAM / CloudFormation** | The whole stack is one template: `infra/template.yaml`. |

Code layout: `core/` pure Python engine (no AWS) · `backend/` FastAPI app and Lambda handlers · `frontend/` web app · `infra/` SAM template · `.github/workflows/ci.yml` tests.

## Run it locally

```bash
git clone https://github.com/AdityaShome/FogPace && cd FogPace
pip install -e core -r backend/requirements.txt boto3
cd backend && FOGPACE_DEMO=1 uvicorn app.main:app --port 8000     # demo data on
# new terminal
cd frontend && npm install && VITE_API_URL=http://localhost:8000 npm run dev
```

Open http://localhost:5173. Sign-in needs no real account in demo mode: choose Rider or Police, type any email and password. Without `VITE_API_URL` the frontend runs on a built-in mock.

Tests: `cd core && pytest` · `cd backend && pytest` · `cd frontend && npm test`

## Deploy to AWS

```bash
sam build -t infra/template.yaml
sam deploy --guided --stack-name fogpace
aws lambda invoke --function-name <SeedFunction output> out.json    # loads junctions and officers
```

Details are in `infra/README.md`. Set `VITE_API_URL` and the Cognito settings from the stack outputs for the frontend.

**Live demo:** _add the URL here after deploying_

## What is real and what is simulated

Please read this before judging the numbers.

| | Status |
| --- | --- |
| Code, fusion rules, hazard score, roster, safe-pace table | Real and tested. The safe-pace table is derived from IRC 66-1976 stopping distance; it is **not field-validated**. |
| Weather and PM2.5 in cloud mode | Real **model values** from Open-Meteo at 6 points around Bengaluru. They are not airport METARs or instruments, and **uncalibrated** for fog. |
| Weather in demo mode | Simulated readings for the same 6 points. |
| Rider reports (400), live riders (150) | **Simulated.** Generated by `core/tools/make_seed.py`. No real rider has used it yet. |
| Officers (80), their age, health, skill and tiers | **Synthetic.** No real police data. |
| Junction list | 28 hand-picked Bengaluru junctions with approximate coordinates. |
| Other Indian cities | Simulated by `core/fogpace_core/zones.py` (deterministic noise). Labelled "simulated" everywhere. |
| Roster benefit | On the demo data the roster lowers peak fog exposure by about 15% against a round-robin that follows the same hard rules. Plain round-robin looks better only because it breaks those rules. Simulated data, so treat it as a sketch of the idea, not a measured result. |
| Route and address search | Uses the public OSRM demo server and Nominatim. Fine for a demo; not for production, and it sends coordinates to those services. |

## Privacy

Fog reports are snapped to a ~500 m grid. Live location is opt-in, kept for 2 minutes, never stored as a trail, and shown to others only as an anonymous dot. Police see junction aggregates, never rider IDs.

## Prior work and credits

- **HeatShift** is an earlier project from the same team. `police-roster-api/heatshift-police-api/` is that old API, kept for reference only. FogPace does not run or import it. Everything else in this repository was written for this event.
- Weather and air quality: [Open-Meteo](https://open-meteo.com) (CC BY 4.0).
- Real PM2.5 sensors (optional): [OpenAQ](https://openaq.org). Put `OPENAQ_API_KEY=...` in a local `.env` (see `.env.example`) and start the backend with `FOGPACE_LIVE_STATIONS=1`. In the cloud, pass `OpenAQApiKey` to `sam deploy`. Without a key the app uses the Open-Meteo model value.
- Map data and tiles: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL). Address search: [Nominatim](https://nominatim.org). Routing: [OSRM](https://project-osrm.org) public demo server.
- Libraries: [Leaflet](https://leafletjs.com) (BSD-2), [MapLibre GL JS](https://maplibre.org) (BSD-3), React, Vite and Vitest (MIT), FastAPI, Mangum and HTTPX (MIT/BSD), Hungarian assignment implemented in `core/fogpace_core/roster.py`.
- Standards used for the rules: India Meteorological Department fog visibility bands; IRC 66-1976 stopping sight distance.

## License

[MIT](LICENSE)
