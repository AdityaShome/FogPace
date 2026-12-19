"""Simulated zone data endpoints (police only)."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from fogpace_core import zones

from .auth import require

router = APIRouter()


@router.get("/zones/cities")
def zones_cities(hour: Optional[int] = None, _=Depends(require("police"))):
    return zones.cities_summary(hour)


@router.get("/zones/city/{city_id}/junctions")
def zones_city_junctions(city_id: str, hour: Optional[int] = None, _=Depends(require("police"))):
    """The posts used for a roster in this city (simulated)."""
    if hour is not None and not 0 <= hour <= 23:
        raise HTTPException(400, "hour must be 0..23")
    try:
        return zones.city_junctions(city_id, hour)
    except KeyError:
        raise HTTPException(400, f"Unknown city: {city_id}")


@router.get("/zones/junctions")
def zones_junctions(south: float, west: float, north: float, east: float, zoom: int,
                    hour: Optional[int] = None, _=Depends(require("police"))):
    if not (-90 <= south < north <= 90):
        raise HTTPException(400, "south must be < north, within -90..90")
    if not (-180 <= west < east <= 180):
        raise HTTPException(400, "west must be < east, within -180..180")
    if not 1 <= zoom <= 19:
        raise HTTPException(400, "zoom must be 1..19")
    if hour is not None and not 0 <= hour <= 23:
        raise HTTPException(400, "hour must be 0..23")
    return zones.generate_region(south, west, north, east, zoom, hour=hour)
