"""Fusion: rider reports + nearest station -> junction fog state."""
from .constants import (
    BAND_RANK, BAND_UPPER_M, FOG_RH_MIN, MIN_REPORTS, REPORT_TTL_S,
    STATION_MAX_AGE_S, STATION_MAX_KM, VIS_CLASS_TO_M,
)


def band_from_vis(vis_m):
    """IMD band for a visibility in metres (None -> 'none')."""
    if vis_m is None:
        return "none"
    for band, upper in BAND_UPPER_M:
        if vis_m <= upper:
            return band
    return "none"


def _station_support(station):
    """Return the station if it can corroborate a junction, else None."""
    if not station or station.get("vis_m") is None:
        return None
    if station.get("age_s", 0) > STATION_MAX_AGE_S:
        return None
    if station.get("dist_km", 0) > STATION_MAX_KM:
        return None
    return station


def _label(band, station):
    if band == "none":
        return "clear"
    rh = station.get("rh") if station else None
    if rh is None:
        return "fog"  # humidity unknown: riders reported fog, no evidence against
    return "fog" if rh >= FOG_RH_MIN else "smog_haze"


def fuse(reports, station=None):
    """Fuse fresh rider reports with the nearest station.

    Lowest credible visibility wins. A junction state needs 2+ fresh reports
    or station support; otherwise the state is 'none' with confidence 'low'
    (a lone report only changes that rider's advice, see fuse_rider).
    """
    fresh = [r for r in reports if r.get("age_s", 0) <= REPORT_TTL_S]
    supported = _station_support(station)

    visibilities, sources = [], []
    if len(fresh) >= MIN_REPORTS or (fresh and supported):
        visibilities += [VIS_CLASS_TO_M[r["vis_class"]] for r in fresh]
        sources.append("riders")
    if supported:
        visibilities.append(float(supported["vis_m"]))
        sources.append("station")

    if not visibilities:
        return {"band": "none", "label": "clear", "confidence": "low",
                "n_reports": len(fresh), "sources": []}

    band = band_from_vis(min(visibilities))
    return {
        "band": band,
        "label": _label(band, supported),
        "confidence": "ok",
        "n_reports": len(fresh),
        "sources": sources,
    }


def fuse_rider(own_report, junction_state):
    """Advice band for one rider: worst of their own fresh report and the junction state."""
    band = junction_state["band"]
    if own_report and own_report.get("age_s", 0) <= REPORT_TTL_S:
        own = band_from_vis(VIS_CLASS_TO_M[own_report["vis_class"]])
        if BAND_RANK[own] > BAND_RANK[band]:
            band = own
    return {**junction_state, "band": band}
