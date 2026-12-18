"""Rider safe pace from IRC 66-1976 stopping sight distance (2.5 s reaction,
friction 0.35-0.40), inverted to a maximum pace for the visibility ahead."""

# (min visibility m, max km/h), checked top-down.
_TABLE = ((80.0, 60), (60.0, 50), (45.0, 40), (30.0, 30), (25.0, 20))
HOLD_BELOW_M = 25.0

# Conservative representative visibility per band (lower edge of the band).
_BAND_VIS = {"none": None, "shallow": 501.0, "moderate": 201.0, "dense": 51.0, "very_dense": 20.0}


def band_to_vis_m(band):
    return _BAND_VIS[band]


def safe_pace(vis_m):
    """-> {max_kmh|None, hold}. None speed = no advice (clear) or Hold (very dense)."""
    if vis_m is None:
        return {"max_kmh": None, "hold": False}
    if vis_m < HOLD_BELOW_M:
        return {"max_kmh": None, "hold": True}
    for min_vis, kmh in _TABLE:
        if vis_m >= min_vis:
            return {"max_kmh": kmh, "hold": False}
    return {"max_kmh": 20, "hold": False}


def nudge(max_kmh, speed_kmh):
    """Slow-down-only: only return a pace if it is below the rider's current speed."""
    if max_kmh is None or speed_kmh is None:
        return None
    return max_kmh if max_kmh < speed_kmh else None
