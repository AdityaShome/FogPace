"""An officer's own profile and upcoming posts, from the latest roster.

The account (Cognito sub) is linked to one officer record by a salted hash, so the roster file
never holds the raw account id."""
import hashlib
import os
import time

from fogpace_core import zones

from . import service


def user_key(claims):
    sub = claims.get("sub")
    if not sub:
        return None
    salt = os.getenv("FOGPACE_REPORT_SALT") or "fogpace-officer"
    return hashlib.sha256(f"{salt}:officer:{sub}".encode()).hexdigest()[:20]


def find_officer(store, claims):
    k = user_key(claims)
    return next((o for o in store.list_officers() if k and o.get("user") == k), None) if k else None


# Health conditions an officer may declare. Private: shown only to the officer, never in /officers or rosters.
# Any declared condition keeps a "standard" officer off the highest-hazard posts (tier becomes "sensitive").
CONDITIONS = {
    "respiratory": "Asthma / breathing problem",
    "heart": "Heart condition",
    "eyesight": "Eyesight problem",
    "diabetes": "Diabetes",
    "other": "Other (see note)",
}
_TIER_RANK = {"standard": 0, "sensitive": 1, "restricted": 2}

PROFILE_KEYS = ("id", "name", "age", "tier", "skill", "exposure_today", "police_id", "station", "home",
                "conditions", "health_note")


def public(o):
    """The officer's own view of their record (used by /me and /me/shift only)."""
    return {k: o[k] for k in PROFILE_KEYS if k in o}


def effective_tier(tier, conditions):
    """Declared conditions raise a standard officer to sensitive; a stricter chosen tier is never lowered."""
    if conditions and _TIER_RANK.get(tier, 0) < _TIER_RANK["sensitive"]:
        return "sensitive"
    return tier


def _details(police_id, station, lat, lng, conditions, note):
    bad = [c for c in (conditions or []) if c not in CONDITIONS]
    if bad:
        raise ValueError(f"Unknown condition: {bad[0]}")
    if (lat is None) != (lng is None):
        raise ValueError("Give both latitude and longitude for your base location")
    d = {"police_id": (police_id or "").strip() or None, "station": (station or "").strip() or None,
         "conditions": sorted(set(conditions or [])), "health_note": (note or "").strip() or None}
    d["home"] = {"lat": round(float(lat), 5), "lng": round(float(lng), 5)} if lat is not None else None
    return d


def link_or_create(store, claims, name, age, tier, skill, officer_id=None, police_id=None, station=None,
                   lat=None, lng=None, conditions=None, note=None):
    """Link this account to an existing free officer record, or create a new officer for it.
    Calling it again for a linked account edits the profile."""
    k = user_key(claims)
    if not k:
        raise ValueError("This account has no id")
    extra = _details(police_id, station, lat, lng, conditions, note)
    tier = effective_tier(tier, extra["conditions"])
    mine = find_officer(store, claims)
    if mine:
        return store.put_officer({**mine, "name": name.strip(), "age": age, "tier": tier,
                                  "skill": round(skill, 2), **extra})
    if officer_id:
        o = next((x for x in store.list_officers() if x["id"] == officer_id), None)
        if o is None:
            raise ValueError("Unknown officer id")
        if o.get("user"):
            raise ValueError("That officer record already belongs to another account")
        return store.put_officer({**o, "user": k, "name": name.strip() or o["name"],
                                  "tier": effective_tier(o.get("tier", tier), extra["conditions"]), **extra})
    existing = {o["id"] for o in store.list_officers()}
    n = len(existing) + 1
    while f"O{n}" in existing:
        n += 1
    return store.put_officer({"id": f"O{n}", "name": name.strip(), "age": age, "tier": tier,
                              "skill": round(skill, 2), "exposure_today": 0.0, "user": k, **extra})


def _junction_lookup(store, roster):
    city = roster.get("city")
    if city and city != "bengaluru":
        try:
            return {j["junction_id"] if "junction_id" in j else j["id"]: j for j in zones.city_junctions(city)}
        except KeyError:
            return {}
    return {j["junction_id"]: j for j in service.cached_junctions(store)}


def upcoming(store, officer, now=None):
    """-> {roster_id, city, shifts:[{slot, junction_id, junction, lat, lng, hazard, state}], ...}.
    state: now | next | later | earlier (slot is an hour of day, so 'earlier' means already done today)."""
    now = now or time.time()
    roster = store.latest_roster()
    if not roster:
        return {"roster_id": None, "city": None, "shifts": [], "note": "No roster has been published yet."}
    rows = roster.get("assignments") or roster.get("partial_assignments") or []
    mine = [a for a in rows if a.get("officer_id") == officer["id"]]
    look = _junction_lookup(store, roster)
    hour = service.local_hour(now)
    out = []
    for a in sorted(mine, key=lambda a: a["slot"]):
        j = look.get(a["junction_id"], {})
        h = int(a["slot"].split(":")[0]) % 24
        state = "now" if h == hour else "earlier" if h < hour else "later"
        out.append({"slot": a["slot"], "junction_id": a["junction_id"], "junction": j.get("name", a["junction_id"]),
                    "lat": j.get("lat"), "lng": j.get("lng"), "hazard": a.get("hazard"), "state": state})
    nxt = next((s for s in out if s["state"] == "later"), None)
    if nxt:
        nxt["state"] = "next"
    note = None if out else "You are not posted in the latest roster."
    return {"roster_id": roster.get("roster_id"), "city": roster.get("city"), "feasible": roster.get("feasible"),
            "shifts": out, "home": officer.get("home"), "station": officer.get("station"), "note": note}
