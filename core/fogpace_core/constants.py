"""Shared vocabulary (see system design, 'Shared vocabulary')."""

VIS_CLASSES = ("clear", "lt200", "lt50")
BANDS = ("none", "shallow", "moderate", "dense", "very_dense")
LABELS = ("fog", "smog_haze", "clear")
PROVENANCE = ("live", "estimate", "simulated")
TIERS = ("standard", "sensitive", "restricted")

# Representative visibility (m) for a rider report. Conservative: the upper
# edge of the class, so a "lt200" report maps to the dense band (51-200 m).
VIS_CLASS_TO_M = {"clear": 1001.0, "lt200": 200.0, "lt50": 50.0}

# IMD fog bands: upper visibility bound (m) for each band, worst first.
BAND_UPPER_M = (("very_dense", 50.0), ("dense", 200.0), ("moderate", 500.0), ("shallow", 1000.0))
BAND_RANK = {b: i for i, b in enumerate(BANDS)}

REPORT_TTL_S = 15 * 60          # rider reports expire after 15 minutes
STATION_MAX_AGE_S = 60 * 60     # older station data is "Unknown"
STATION_MAX_KM = 15.0           # farther stations do not corroborate a junction
MIN_REPORTS = 2                 # junction state needs 2+ reports or station support
FOG_RH_MIN = 75.0               # IMD: fog if relative humidity >= 75%
