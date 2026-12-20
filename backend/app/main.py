import hashlib
import os
import time
import uuid
from typing import Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from fogpace_core import fuse_rider, nudge, roster as core_roster, safe_pace
from fogpace_core import band_to_vis_m, zones

from .envfile import load_env
load_env()
from . import shifts, fogvision, live, readings, service, zones_api
from .auth import require
from .store import ROAD_HAZARDS, make_store, voter_key

app = FastAPI(title="FogPace API", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
store = make_store()
app.include_router(zones_api.router)
app.include_router(live.router)


@app.on_event("startup")
def start_live_stations():
    """FOGPACE_LIVE_STATIONS=1: pull real Open-Meteo observations now and every 15 min (local runs).
    On AWS the EventBridge-scheduled station fetcher does this instead."""
    import os
    if os.getenv("FOGPACE_LIVE_STATIONS") != "1":
        return
    import threading
    from . import station_fetcher

    def loop():
        while True:
            try:
                station_fetcher.run(store)
                service.run_fusion(store)
            except Exception as e:      # keep the loop alive through network blips
                print("station fetch failed:", e)
            time.sleep(15 * 60)
    threading.Thread(target=loop, daemon=True).start()
SPEED_STOPPED_KMH = 5.0


def coarse(x, step=0.005):
    """Round a coordinate to a ~500 m grid so a stored report cannot pinpoint a rider."""
    return round(round(x / step) * step, 3)


def _reporter_hash(claims, junction_id):
    """Opaque daily per-junction hash so one rider's repeat taps overwrite instead of inflating count."""
    sub = claims.get("sub")
    if not sub:
        return None
    salt = os.getenv("FOGPACE_REPORT_SALT") or time.strftime("%Y%m%d", time.gmtime())
    return hashlib.sha256(f"{salt}:{sub}:{junction_id}".encode()).hexdigest()[:16]


# Errors follow the contract: {error, message} with 400, 401 or 403.
@app.exception_handler(StarletteHTTPException)
async def http_err(_, exc):
    return JSONResponse({"error": {400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found"}.get(exc.status_code, "error"),
                         "message": str(exc.detail)}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def val_err(_, exc):
    return JSONResponse({"error": "bad_request", "message": str(exc.errors()[0]["msg"])}, status_code=400)


HAZARDS = ("fog", "smog", "rain", "dust", "slippery", "waterlogging")


class ReportIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    vis_class: Literal["clear", "lt200", "lt50"]
    speed_kmh: float = Field(ge=0)
    hazard: Literal["fog", "smog", "rain", "dust", "slippery", "waterlogging"] = "fog"
    ts: Optional[str] = None


class VoteIn(BaseModel):
    vote: Literal["confirm", "dispute"]


class RosterIn(BaseModel):
    slots: list[str] = Field(min_length=1)
    officer_ids: list[str] = Field(min_length=1)
    weights: Optional[dict[str, float]] = None
    tier_overrides: Optional[dict[str, Literal["standard", "sensitive", "restricted"]]] = None
    officer_weights: Optional[dict[str, Optional[dict[str, float]]]] = None   # per officer, request only
    include_stability: bool = True
    city: Optional[str] = None            # a city id from /zones/cities; empty = the live Bengaluru data


WEIGHT_KEYS = {"age", "health", "skill", "freshness"}


def check_weights(w):
    """Own weights for one officer: known keys, each 0..1, at least one above 0."""
    if w is None:
        return None
    if not w or set(w) - WEIGHT_KEYS:
        raise ValueError("weights may only contain age, health, skill, freshness")
    if any(v < 0 or v > 1 for v in w.values()):
        raise ValueError("each weight must be between 0 and 1")
    if sum(w.values()) <= 0:
        raise ValueError("at least one weight must be above 0")
    return w


class OfficerWeightsIn(BaseModel):
    weights: Optional[dict[str, float]] = None      # null clears the officer's own weights


class OfficerIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    age: int = Field(default=35, ge=18, le=75)
    tier: Literal["standard", "sensitive", "restricted"] = "standard"
    skill: float = Field(default=0.75, ge=0.0, le=1.0)
    exposure_today: float = Field(default=0.0, ge=0.0, le=24.0)
    id: Optional[str] = Field(default=None, min_length=1, max_length=24, pattern=r"^[A-Za-z0-9_-]+$")


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    age: int = Field(default=35, ge=18, le=75)
    tier: Literal["standard", "sensitive", "restricted"] = "standard"
    skill: float = Field(default=0.75, ge=0.0, le=1.0)
    officer_id: Optional[str] = Field(default=None, min_length=1, max_length=24, pattern=r"^[A-Za-z0-9_-]+$")
    police_id: Optional[str] = Field(default=None, min_length=2, max_length=24, pattern=r"^[A-Za-z0-9 ./_-]+$")
    station: Optional[str] = Field(default=None, max_length=80)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    conditions: list[str] = Field(default_factory=list, max_length=8)
    note: Optional[str] = Field(default=None, max_length=200)


class DecisionIn(BaseModel):
    action: Literal["approve", "dismiss"]


@app.get("/")
def root():
    return {"service": "FogPace API", "status": "ok", "docs": "/docs", "health": "/health"}


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/reports", status_code=202)
def post_report(r: ReportIn, claims=Depends(require("rider"))):
    if r.speed_kmh > SPEED_STOPPED_KMH:  # server-side check of the 'only when stopped' rule
        raise HTTPException(400, "Reports are accepted only when stopped")
    j = service.nearest_junction(store, r.lat, r.lng)
    vis = "clear" if r.hazard in ROAD_HAZARDS else r.vis_class     # road hazards say nothing about visibility
    rhash = _reporter_hash(claims, j["junction_id"])
    rid, exp = store.put_report(j["junction_id"], vis, lat=coarse(r.lat), lng=coarse(r.lng), hazard=r.hazard,
                                owner_sub=claims.get("sub", ""), reporter_hash=rhash)
    return {"report_id": rid, "expires_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(exp))}


@app.post("/reports/{report_id}/vote")
def vote_report(report_id: str, v: VoteIn, claims=Depends(require("rider"))):
    """Confirm or dispute another rider's recent report. One vote per account per report."""
    res = store.vote_report(report_id, voter_key(claims.get("sub", ""), report_id), v.vote)
    if res is None:
        raise HTTPException(404, "Report not found or expired")
    if res == "duplicate":
        raise HTTPException(400, "You already voted on this report")
    return {"report_id": report_id, **res}


@app.get("/rider/advice")
def rider_advice(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180),
                 speed_kmh: float = Query(0, ge=0),
                 dest_address: Optional[str] = Query(None, min_length=2, max_length=200),
                 dest_lat: Optional[float] = Query(None, ge=-90, le=90),
                 dest_lng: Optional[float] = Query(None, ge=-180, le=180),
                 dest_label: Optional[str] = Query(None, max_length=200),
                 dest_junction_id: Optional[str] = Query(None),
                 _=Depends(require("rider"))):
    j = service.nearest_junction(store, lat, lng)
    st = service.state_for(store, j)
    pace = safe_pace(band_to_vis_m(st["band"]))
    kmh = nudge(pace["max_kmh"], speed_kmh)
    if pace["hold"]:
        note = "Very dense fog ahead: hold if you can do so safely. Enter a drop-off address for route ETA."
    elif st["band"] == "none":
        note = "No fog reported near you."
    else:
        note = f"{st['band'].replace('_', ' ').title()} {st['label'].replace('_', '/')} ahead; enter a drop-off address for route ETA."
    out = {"junction_id": j["junction_id"], "band": st["band"], "label": st["label"],
           "safe_pace_kmh": kmh, "max_speed_kmh": pace["max_kmh"], "hold": pace["hold"],
           "eta_note": note, "provenance": st["provenance"]}
    if dest_address is not None:
        geo = service.geocode_address(store, dest_address, near_lat=lat, near_lng=lng)
        if not geo:
            raise HTTPException(400, "Destination address not found")
        dest_lat, dest_lng, dest_label = geo["lat"], geo["lng"], geo["label"]
    elif dest_junction_id is not None:
        dj = next((x for x in service.cached_junctions(store) if x["junction_id"] == dest_junction_id), None)
        if not dj:
            raise HTTPException(400, "Unknown destination junction")
        dest_lat, dest_lng, dest_label = dj["lat"], dj["lng"], dj["name"]
    elif (dest_lat is None) != (dest_lng is None):
        raise HTTPException(400, "Provide both dest_lat and dest_lng")
    if dest_lat is not None and dest_lng is not None:
        eta = service.route_eta(store, lat, lng, dest_lat, dest_lng)
        if eta["route_hold"]:
            out["hold"] = True
            out["safe_pace_kmh"] = None
            out["eta_note"] = (f"Very dense fog on route ({eta['hold_junction']}): hold if unsafe. "
                               f"Est. ETA {eta['eta_minutes']} min ({eta['distance_km']} km, +{eta['fog_delay_min']} min fog delay).")
        elif eta["fog_delay_min"] > 0:
            out["eta_note"] = (f"ETA {eta['eta_minutes']} min ({eta['distance_km']} km, "
                               f"+{eta['fog_delay_min']} min fog delay in {eta['route_band'].replace('_', ' ')} fog).")
        else:
            out["eta_note"] = f"ETA {eta['eta_minutes']} min ({eta['distance_km']} km); route is clear (+0 min fog delay)."
        out.update({"dest_label": dest_label, "dest_lat": dest_lat, "dest_lng": dest_lng,
                    **{k: eta[k] for k in ("distance_km", "baseline_eta_min", "eta_minutes",
                                           "fog_delay_min", "route_source", "route_band", "route_hold", "route_coords")}})
    return out


class PhotoIn(BaseModel):
    image_base64: str = Field(min_length=100, max_length=5_000_000)


MAX_PHOTO_BYTES = 3_500_000


@app.post("/rider/photo-check")
def rider_photo_check(body: PhotoIn, _=Depends(require("rider"))):
    """One photo -> Amazon Rekognition -> "is there fog?". The photo is not stored or logged."""
    import base64
    import binascii
    try:
        raw = base64.b64decode(body.image_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "image_base64 is not valid base64")
    if len(raw) > MAX_PHOTO_BYTES:
        raise HTTPException(400, "Photo is too large. Send a JPEG under 3.5 MB (a 640 px photo is enough).")
    if not (raw[:3] == b"\xff\xd8\xff" or raw[:8] == b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(400, "Photo must be a JPEG or PNG")
    try:
        return fogvision.analyze(raw)
    except Exception as e:                        # no credentials locally, throttling, service errors
        raise HTTPException(503, f"Rekognition is not available right now ({type(e).__name__}).")


@app.get("/rider/readings")
def rider_readings(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180), _=Depends(require("rider"))):
    """Latest fog / PM2.5 / AQI at the junction nearest to the rider. Poll it every few seconds for a live log."""
    return readings.reading_for(store, lat, lng)


@app.get("/rider/reports")
def rider_reports(_=Depends(require("rider"))):
    """Fog reports from the last 15 minutes: approximate location, level and age only. No rider IDs, no trails."""
    return store.recent_reports()


@app.get("/rider/junctions")
def rider_junctions(response: Response, _=Depends(require("rider"))):
    """Fog status per junction for the rider map. Aggregates only: no officers, no other riders."""
    response.headers["Cache-Control"] = "private, max-age=15"
    juncs = service.cached_junctions(store)
    states = service.states_for_all(store, juncs)
    return [{"id": j["junction_id"], "name": j["name"], "lat": j["lat"], "lng": j["lng"],
             "band": states[j["junction_id"]]["band"], "label": states[j["junction_id"]]["label"],
             "provenance": states[j["junction_id"]]["provenance"]} for j in juncs]


@app.get("/junctions")
def junctions(response: Response, _=Depends(require("police"))):
    response.headers["Cache-Control"] = "private, max-age=15"
    juncs = service.cached_junctions(store)
    states = service.states_for_all(store, juncs)
    out = []
    for j in juncs:
        jid = j["junction_id"]
        st = states[jid]
        out.append({"id": jid, "name": j["name"], "lat": j["lat"], "lng": j["lng"],
                    "hazard": st["score"], "band": st["band"], "label": st["label"], "pm25": st.get("pm25"),
                    "reports": st["n_reports"], "oldest_report_s": st["oldest_report_s"],
                    "station_km": st["station_km"], "provenance": st["provenance"]})
    return out


RIDER_CARD_KEYS = ("id", "name", "band", "label", "hazard", "pm25", "provenance", "why", "reports", "forecast", "safe_pace")


@app.get("/rider/junctions/{jid}/detail")
def rider_junction_detail(jid: str, _=Depends(require("rider"))):
    """Same card as the control room, minus officers and station details. Aggregates only."""
    d = service.junction_detail(store, jid)
    if d is None:
        raise HTTPException(404, "Unknown junction")
    out = {k: d[k] for k in RIDER_CARD_KEYS}
    out["reports"] = {"total": d["reports"]["total"], "by_class": d["reports"]["by_class"],
                      "recent": d["reports"]["recent"][:3]}
    return out


@app.get("/junctions/{jid}/detail")
def junction_detail(jid: str, _=Depends(require("police"))):
    d = service.junction_detail(store, jid)
    if d is None:
        raise HTTPException(404, "Unknown junction")
    return d


@app.post("/roster")
def post_roster(body: RosterIn, _=Depends(require("police"))):
    by_id = {o["id"]: o for o in store.list_officers()}
    unknown = [i for i in body.officer_ids if i not in by_id]
    if unknown:
        raise HTTPException(400, f"Unknown officer ids: {unknown}")
    officers = [by_id[i] for i in body.officer_ids]
    try:
        if body.city and body.city != "bengaluru":
            try:
                scores = zones_api.city_scores(body.city, [service.slot_hour(s) for s in body.slots])
            except KeyError:
                raise HTTPException(400, f"Unknown city: {body.city}")
        else:
            scores = service.junction_scores(store, body.slots)
        ow = {k: check_weights(v) for k, v in (body.officer_weights or {}).items()}
        result = core_roster(officers, scores, body.slots, body.weights, body.tier_overrides, ow,
                             include_stability=body.include_stability)
    except (ValueError, KeyError) as e:
        raise HTTPException(400, str(e))
    rid = "r_" + uuid.uuid4().hex[:6]
    result = {"roster_id": rid, "city": body.city or "bengaluru", **result}
    store.put_roster(rid, result, time.time())
    return result


@app.get("/alerts")
def alerts(_=Depends(require("police"))):
    return [{k: a[k] for k in ("id", "junction_id", "band", "swap", "status")} for a in store.list_alerts()]


@app.post("/alerts/{alert_id}/decision")
def decide(alert_id: str, body: DecisionIn, _=Depends(require("police"))):
    a = store.get_alert(alert_id)
    if not a:
        raise HTTPException(400, "Unknown alert")
    if a["status"] != "pending":
        raise HTTPException(400, f"Alert already {a['status']}")
    status = "approved" if body.action == "approve" else "dismissed"
    store.update_alert(alert_id, status, time.time())
    return {"status": status}


@app.get("/officers")
def officers(_=Depends(require("police"))):
    return [{**{k: o[k] for k in ("id", "name", "tier", "skill", "exposure_today")}, "weights": o.get("weights")}
            for o in store.list_officers()]


@app.post("/officers", status_code=201)
def add_officer(body: OfficerIn, _=Depends(require("police"))):
    existing = {o["id"] for o in store.list_officers()}
    oid = body.id
    if oid is None:
        n = len(existing) + 1
        while f"O{n}" in existing:
            n += 1
        oid = f"O{n}"
    elif oid in existing:
        raise HTTPException(400, f"Officer id already exists: {oid}")
    o = store.put_officer({"id": oid, "name": body.name.strip(), "age": body.age, "tier": body.tier,
                           "skill": round(body.skill, 2), "exposure_today": round(body.exposure_today, 2)})
    return {**{k: o[k] for k in ("id", "name", "tier", "skill", "exposure_today")}, "weights": o.get("weights")}


@app.get("/me")
def my_profile(claims=Depends(require("police"))):
    """The officer record linked to this account (null until the officer signs up a profile)."""
    o = shifts.find_officer(store, claims)
    return {"linked": o is not None, "officer": shifts.public(o) if o else None, "conditions": shifts.CONDITIONS}


@app.post("/me/profile")
def save_my_profile(body: ProfileIn, claims=Depends(require("police"))):
    """Sign-up step for police: create this account's officer record, or claim an existing free one."""
    try:
        o = shifts.link_or_create(store, claims, body.name, body.age, body.tier, body.skill, body.officer_id,
                                  body.police_id, body.station, body.lat, body.lng, body.conditions, body.note)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"linked": True, "officer": shifts.public(o)}


@app.get("/me/shift")
def my_shift(claims=Depends(require("police"))):
    """My upcoming posts from the latest published roster."""
    o = shifts.find_officer(store, claims)
    if o is None:
        raise HTTPException(404, "No officer profile yet. Create your profile first.")
    return {"officer": shifts.public(o), "home": o.get("home"), "station": o.get("station"), **shifts.upcoming(store, o)}


@app.put("/officers/{officer_id}/weights")
def set_officer_weights(officer_id: str, body: OfficerWeightsIn, _=Depends(require("police"))):
    """Save an officer's own fitness weights (their role changed). null clears them."""
    if officer_id not in {o["id"] for o in store.list_officers()}:
        raise HTTPException(400, "Unknown officer")
    try:
        w = check_weights(body.weights)
    except ValueError as e:
        raise HTTPException(400, str(e))
    o = store.set_officer_weights(officer_id, w)
    return {"id": officer_id, "weights": o.get("weights")}


@app.post("/internal/fusion")  # EventBridge-style trigger; Lambda handler in production
def fusion(_=Depends(require("police"))):
    service.run_fusion(store)
    return {"junctions": len(store.junction_state)}


@app.post("/internal/stations")  # Local/manual trigger for live Open-Meteo station fetch + fusion
def refresh_stations(_=Depends(require("police"))):
    from . import station_fetcher
    written = station_fetcher.run(store)
    service.run_fusion(store)
    return {"written": written, "junctions": len(store.junction_state)}
