"""Junction hazard score in [0, 1] per hour: fog band + smog level + night prior."""
import json
from importlib import resources

_FOG = {"none": 0.0, "shallow": 0.25, "moderate": 0.5, "dense": 0.75, "very_dense": 1.0}
W_FOG, W_SMOG, W_NIGHT = 0.60, 0.25, 0.15


def default_profile():
    """24 hour-of-day weights. Simulated until real station history is loaded."""
    with resources.files("fogpace_core.sim").joinpath("hour_profile.json").open() as f:
        return json.load(f)["profile"]


def _clamp(x):
    return max(0.0, min(1.0, x))


def hazard(state, hours, profile=None, now_hour=None):
    """Score per requested hour.

    state: {band, pm25?} (fuse output, optionally with the station's pm25).
    Planned hours use a persistence forecast: current fog x profile[h]/profile[now].
    The night prior is the profile normalised to its peak.
    """
    profile = profile or default_profile()
    peak = max(profile)
    fog_now = _FOG[state["band"]]
    smog = _clamp((state.get("pm25") or 0.0) / 300.0)
    out = []
    for h in hours:
        h %= 24
        fog = fog_now
        if now_hour is not None and profile[now_hour % 24] > 0:
            fog = _clamp(fog_now * profile[h] / profile[now_hour % 24])
        night = profile[h] / peak
        out.append(round(W_FOG * fog + W_SMOG * smog + W_NIGHT * night, 4))
    return out


def explain(state, hour, profile=None, now_hour=None):
    """The hazard score for one hour split into its three parts (they add up to the score)."""
    profile = profile or default_profile()
    peak = max(profile)
    hour %= 24
    fog = _FOG[state["band"]]
    if now_hour is not None and profile[now_hour % 24] > 0:
        fog = _clamp(fog * profile[hour] / profile[now_hour % 24])
    parts = {"fog": W_FOG * fog,
             "smog": W_SMOG * _clamp((state.get("pm25") or 0.0) / 300.0),
             "night": W_NIGHT * profile[hour] / peak}
    return {**{k: round(v, 4) for k, v in parts.items()}, "total": hazard(state, [hour], profile, now_hour)[0]}
