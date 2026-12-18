"""Live fog alert: suggest a swap when dense fog is confirmed. Humans decide."""
from .roster import DENSE_SCORE, eligible

DENSE_BANDS = ("dense", "very_dense")


def live_alert(roster, junction_state, officers=None, slot=None, exclude=()):
    """-> {junction_id, swap:{out, in}} | None.

    Swap out the officer on the confirmed-dense junction for a better-suited
    officer currently posted elsewhere in the same slot (higher fitness, and
    if `officers` is given, eligible for the new hazard under the hard rules).
    """
    if junction_state.get("band") not in DENSE_BANDS or junction_state.get("confidence") != "ok":
        return None
    if not roster.get("feasible") or not roster.get("assignments"):
        return None
    jid = junction_state["junction_id"]
    slot = slot or junction_state.get("slot") or roster["assignments"][0]["slot"]
    in_slot = [a for a in roster["assignments"] if a["slot"] == slot]
    here = next((a for a in in_slot if a["junction_id"] == jid), None)
    if not here:
        return None
    by_id = {o["id"]: o for o in officers or []}
    hazard_now = max(here.get("hazard", 0.0), DENSE_SCORE)

    candidates = []
    for a in in_slot:
        if a["junction_id"] == jid or a["officer_id"] in exclude or a["fitness"] <= here["fitness"]:
            continue
        o = by_id.get(a["officer_id"])
        if o is not None and not eligible(o, hazard_now):
            continue
        candidates.append(a)
    if not candidates:
        return None
    best = max(candidates, key=lambda a: a["fitness"])
    return {"junction_id": jid, "swap": {"out": here["officer_id"], "in": best["officer_id"]}}
