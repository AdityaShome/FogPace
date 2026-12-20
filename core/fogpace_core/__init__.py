"""FogPace core engine. Pure functions over JSON-style dicts; never touches AWS."""
from .fuse import fuse, fuse_rider, band_from_vis
from .hazard import hazard, explain
from .aqi import aqi_from_pm25, aqi_label
from .roster import roster, round_robin
from .safe_pace import safe_pace, band_to_vis_m, nudge
from .live_alert import live_alert

__all__ = [
    "fuse", "fuse_rider", "band_from_vis", "hazard", "explain", "aqi_from_pm25", "aqi_label", "roster", "round_robin",
    "safe_pace", "band_to_vis_m", "nudge", "live_alert",
]
