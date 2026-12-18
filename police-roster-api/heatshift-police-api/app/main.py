from datetime import datetime, timezone
from typing import Optional
import os
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, model_validator

app = FastAPI(
    title="HeatShift Police Rostering API",
    version="1.0.0",
    description="Risk-aware, exposure-fair traffic police shift allocation."
)

origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in origins],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class Officer(BaseModel):
    id: str
    name: str
    prior_exposure_hours: float = Field(0, ge=0)
    prior_risk_points: float = Field(0, ge=0)
    max_shift_hours: float = Field(8, gt=0)
    unavailable: bool = False

class Zone(BaseModel):
    id: str
    name: str
    latitude: float
    longitude: float
    required_officers: int = Field(1, ge=0)
    aqi: float = Field(50, ge=0, le=500)
    traffic_index: float = Field(0.3, ge=0, le=1)
    road_quality: float = Field(0.8, ge=0, le=1, description="1 = good road, 0 = very poor")
    accident_rate: float = Field(0, ge=0, description="Recent incidents per defined reporting period")
    misdemeanor_rate: float = Field(0, ge=0, description="Recent incidents per defined reporting period")
    temperature_c: float = 30
    humidity_pct: float = Field(50, ge=0, le=100)
    rain_mm: float = Field(0, ge=0)
    wind_kph: float = Field(0, ge=0)

class Weights(BaseModel):
    aqi: float = Field(0.30, ge=0)
    traffic: float = Field(0.20, ge=0)
    road: float = Field(0.10, ge=0)
    accidents: float = Field(0.15, ge=0)
    misdemeanours: float = Field(0.10, ge=0)
    weather: float = Field(0.15, ge=0)

    @model_validator(mode="after")
    def positive_total(self):
        if sum(self.model_dump().values()) <= 0:
            raise ValueError("At least one risk weight must be positive")
        return self

class AllocationRequest(BaseModel):
    city: str
    shift_start: str = "08:00"
    shift_end: str = "16:00"
    officers: list[Officer]
    zones: list[Zone]
    weights: Weights = Weights()
    fairness_weight: float = Field(0.65, ge=0, le=1)
    rotation_seed: Optional[int] = None

def clamp(x, low=0.0, high=1.0):
    return max(low, min(high, x))

def risk_components(z: Zone):
    # AQI is scaled against 300; traffic is already 0..1.
    aqi = clamp(z.aqi / 300)
    traffic = clamp(z.traffic_index)
    road = clamp(1 - z.road_quality)
    accidents = clamp(z.accident_rate / 10)
    misdemeanours = clamp(z.misdemeanor_rate / 20)

    # Transparent heat/weather proxy. This is not a medical WBGT assessment.
    heat = clamp((z.temperature_c - 20) / 25) * 0.55
    humidity = clamp(z.humidity_pct / 100) * 0.20
    rain = clamp(z.rain_mm / 30) * 0.15
    wind = clamp(z.wind_kph / 60) * 0.10
    weather = clamp(heat + humidity + rain + wind)

    return {
        "aqi": aqi, "traffic": traffic, "road": road,
        "accidents": accidents, "misdemeanours": misdemeanours,
        "weather": weather
    }

def calculate_zone_risk(z: Zone, weights: Weights):
    c = risk_components(z)
    w = weights.model_dump()
    total = sum(w.values())
    return round(100 * sum(c[k] * w[k] for k in c) / total, 2), c

@app.get("/health")
def health():
    return {"status": "ok", "service": "heatshift-police-api", "version": "1.0.0"}

@app.get("/api/v1/environment")
async def environment(latitude: float, longitude: float):
    """Fetch current AQI and weather from Open-Meteo. Traffic and incident data
    must be supplied by an authorised city/traffic data provider."""
    air_url = "https://air-quality-api.open-meteo.com/v1/air-quality"
    weather_url = "https://api.open-meteo.com/v1/forecast"
    params = {"latitude": latitude, "longitude": longitude, "current": "us_aqi"}
    weather_params = {
        "latitude": latitude, "longitude": longitude,
        "current": "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m"
    }
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            air_resp, weather_resp = await client.get(air_url, params=params), await client.get(weather_url, params=weather_params)
            air_resp.raise_for_status()
            weather_resp.raise_for_status()
            air, weather = air_resp.json(), weather_resp.json()
            aqi = air.get("current", {}).get("us_aqi")
            current = weather.get("current", {})
            if aqi is None or not current:
                raise ValueError("Provider did not return current measurements")
            return {
                "source": "Open-Meteo",
                "retrieved_at": datetime.now(timezone.utc).isoformat(),
                "latitude": latitude, "longitude": longitude,
                "aqi": aqi,
                "temperature_c": current.get("temperature_2m"),
                "humidity_pct": current.get("relative_humidity_2m"),
                "rain_mm": current.get("precipitation"),
                "wind_kph": current.get("wind_speed_10m")
            }
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=502, detail=f"Environmental data unavailable: {exc}")

@app.post("/api/v1/roster/allocate")
def allocate(req: AllocationRequest):
    if not req.officers:
        raise HTTPException(400, "At least one officer is required")
    if not req.zones:
        raise HTTPException(400, "At least one deployment zone is required")
    if len({o.id for o in req.officers}) != len(req.officers):
        raise HTTPException(400, "Officer IDs must be unique")
    if len({z.id for z in req.zones}) != len(req.zones):
        raise HTTPException(400, "Zone IDs must be unique")

    available = [o for o in req.officers if not o.unavailable]
    if not available:
        raise HTTPException(400, "No available officers")

    zone_info = {}
    for z in req.zones:
        score, components = calculate_zone_risk(z, req.weights)
        zone_info[z.id] = {"risk_score": score, "components": components}

    # Create coverage slots. Higher-risk zones are filled first.
    slots = []
    for z in req.zones:
        for slot_no in range(z.required_officers):
            slots.append((z, slot_no))
    slots.sort(key=lambda x: zone_info[x[0].id]["risk_score"], reverse=True)

    # Greedy constrained assignment: select the officer with the lowest
    # accumulated historical + newly assigned exposure, adjusted for shift cap.
    load = {
        o.id: o.prior_risk_points + 8.0 * o.prior_exposure_hours
        for o in available
    }
    assigned_hours = {o.id: 0.0 for o in available}
    assignments = []
    officer_by_id = {o.id: o for o in available}

    shift_hours = 8.0
    try:
        sh, eh = req.shift_start.split(":"), req.shift_end.split(":")
        start_mins = int(sh[0]) * 60 + int(sh[1])
        end_mins = int(eh[0]) * 60 + int(eh[1])
        shift_hours = ((end_mins - start_mins) % 1440) / 60
        if shift_hours <= 0:
            raise ValueError()
    except Exception:
        raise HTTPException(422, "shift_start and shift_end must be HH:MM and define a positive shift")

    for z, slot_no in slots:
        risk = zone_info[z.id]["risk_score"]
        eligible = [
            o for o in available
            if assigned_hours[o.id] + shift_hours <= o.max_shift_hours
        ]
        if not eligible:
            assignments.append({
                "zone_id": z.id, "zone_name": z.name, "slot": slot_no + 1,
                "officer_id": None, "officer_name": None,
                "status": "UNSTAFFED", "zone_risk_score": risk
            })
            continue

        # Fairness weight controls how strongly accumulated exposure affects choice.
        def cost(o):
            current = load[o.id]
            normalized = current / max(1.0, o.prior_risk_points + 8 * o.prior_exposure_hours + 100)
            return req.fairness_weight * normalized + (1 - req.fairness_weight) * (assigned_hours[o.id] / max(1, o.max_shift_hours))

        chosen = min(eligible, key=cost)
        assignments.append({
            "zone_id": z.id, "zone_name": z.name, "slot": slot_no + 1,
            "officer_id": chosen.id, "officer_name": chosen.name,
            "status": "ASSIGNED", "zone_risk_score": risk
        })
        load[chosen.id] += risk * shift_hours / 8
        assigned_hours[chosen.id] += shift_hours

    officer_summary = []
    for o in available:
        zones_for_officer = [a["zone_name"] for a in assignments if a["officer_id"] == o.id]
        officer_summary.append({
            "officer_id": o.id, "officer_name": o.name,
            "assigned_zones": zones_for_officer,
            "new_exposure_points": round(load[o.id] - o.prior_risk_points - 8 * o.prior_exposure_hours, 2),
            "assigned_hours": round(assigned_hours[o.id], 2)
        })

    scores = [v["risk_score"] for v in zone_info.values()]
    return {
        "city": req.city,
        "shift": {"start": req.shift_start, "end": req.shift_end, "hours": shift_hours},
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "algorithm": "risk-priority greedy allocation with cumulative-exposure balancing",
        "zone_risks": [
            {"zone_id": z.id, "zone_name": z.name, **zone_info[z.id]}
            for z in req.zones
        ],
        "assignments": assignments,
        "officer_summary": officer_summary,
        "metrics": {
            "officers_available": len(available),
            "officers_assigned": len({a["officer_id"] for a in assignments if a["officer_id"]}),
            "slots_requested": len(slots),
            "slots_unstaffed": sum(a["status"] == "UNSTAFFED" for a in assignments),
            "mean_zone_risk": round(sum(scores) / len(scores), 2)
        },
        "notes": [
            "AQI and weather can be fetched from /api/v1/environment.",
            "Traffic, road condition and incident rates must come from authorised feeds or verified city records.",
            "This is a planning recommendation, not an autonomous dispatch or disciplinary system."
        ]
    }
