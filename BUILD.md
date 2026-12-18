# Build sequence

1. **C: core engine** (`core/`) — DONE. fuse, hazard, roster (Hungarian + hard rules + fitness), round-robin baseline, ±20% stability, safe_pace, live_alert, simulated seeds. 20 tests.
2. **B: backend** (`backend/`) — DONE on an in-memory store. 7 endpoints + fusion job, role checks, contract errors. 7 tests.
3. **D: cloud** — WRITTEN, NOT DEPLOYED. `infra/template.yaml` (SAM: Cognito rider/police groups, HTTP API with JWT authorizer, 7 DynamoDB tables with TTL on reports, EventBridge 5/15 min, core Lambda layer, seed function), `backend/app/dynamo_store.py`, `station_fetcher.py` (Open-Meteo), `handlers.py`, `.github/workflows/ci.yml`.
4. **A: frontend** (`frontend/`) — BUILT (Vite + React). Rider app (advice, stopped-only report buttons, offline queue) and control-room console (hazard map, roster vs round-robin, what-if sliders, alerts approve/dismiss, CSV). Runs on a built-in mock by default; set `VITE_API_URL` for the real API. `cd frontend && npm run dev`; tests: `npm test`.
5. **Integrate** — swap mocks for real calls; scripted demo night; roster vs round-robin numbers and ±20% result for the writeup.

Run: `pip install -e core -r backend/requirements.txt`; `cd core && pytest`; `cd backend && pytest`; `cd backend && uvicorn app.main:app --reload`.
Dev tokens: `from app.auth import dev_token; dev_token("rider")`.
