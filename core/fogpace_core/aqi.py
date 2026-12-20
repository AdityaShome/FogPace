"""India National AQI from PM2.5 (CPCB 24-hour breakpoints, straight-line between them).

This is the PM2.5 sub-index only, which is what we can compute from a PM2.5 reading.
The official AQI is the worst of several pollutants, so it can be higher."""

# (pm25 low, pm25 high, aqi low, aqi high)
_BREAKS = ((0, 30, 0, 50), (30, 60, 51, 100), (60, 90, 101, 200), (90, 120, 201, 300), (120, 250, 301, 400), (250, 500, 401, 500))
_LABELS = ((50, "Good"), (100, "Satisfactory"), (200, "Moderate"), (300, "Poor"), (400, "Very poor"), (500, "Severe"))


def aqi_from_pm25(pm25):
    if pm25 is None:
        return None
    x = max(0.0, float(pm25))
    for lo, hi, a_lo, a_hi in _BREAKS:
        if x <= hi:
            return round(a_lo + (a_hi - a_lo) * (x - lo) / (hi - lo))
    return 500


def aqi_label(aqi):
    if aqi is None:
        return None
    return next(name for top, name in _LABELS if aqi <= top)
