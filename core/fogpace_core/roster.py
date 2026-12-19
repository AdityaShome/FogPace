"""Roster engine: hard rules + explainable fitness + Hungarian assignment."""
import math

DEFAULT_WEIGHTS = {"age": 0.167, "health": 0.333, "skill": 0.25, "freshness": 0.25}
HEALTH = {"standard": 1.0, "sensitive": 0.5, "restricted": 0.0}

# Hard-rule thresholds (hazard score 0..1). Never overridden by weights.
RESTRICTED_MAX = 0.35   # restricted officers never above this
SENSITIVE_MAX = 0.65    # sensitive officers never above this
DENSE_SCORE = 0.60      # at or above this a post counts as dense fog ...
DENSE_MIN_SKILL = 0.5   # ... and needs at least this skill

_FORBIDDEN = 1e9
# Fairness pressure in the assignment (not part of the 4-term fitness): a post's cost rises
# with how much more exposure the officer already carries than the least-exposed officer.
# 0 = pure fitness (can pile exposure on the same fit officers); higher = more levelling.
DEFAULT_BALANCE = 2.0


# ---------------------------------------------------------------- fitness
def _tier(o, tier_overrides):
    return (tier_overrides or {}).get(o["id"], o["tier"])


def officer_override(o, officer_weights=None):
    """This officer's own weights, if any. A key present with None means 'ignore the saved ones'."""
    if officer_weights and o["id"] in officer_weights:
        return officer_weights[o["id"]]
    return o.get("weights")


def effective_weights(o, weights=None, officer_weights=None):
    """Global weights with this officer's own weights on top, normalised to sum to 1."""
    merged = {**DEFAULT_WEIGHTS, **(weights or {}), **(officer_override(o, officer_weights) or {})}
    return _normalise(merged)


def fitness(o, weights=None, tier_overrides=None, exposure=None, officer_weights=None, exposure_range=None):
    """Higher = better suited for a high-hazard post. Each term scaled 0..1.
    Weights are the global ones unless this officer has their own (role changed)."""
    w = effective_weights(o, weights, officer_weights)
    age = 1.0 / (1.0 + math.exp((o["age"] - 45.0) / 8.0))   # smooth, no cutoff
    health = HEALTH[_tier(o, tier_overrides)]
    skill = max(0.0, min(1.0, o["skill"]))
    exp = o.get("exposure_today", 0.0) if exposure is None else exposure
    if exposure_range and exposure_range[1] > exposure_range[0]:
        # relative to the team: 1 = least exposed, 0 = most exposed, so freshness always
        # spans the full 0..1 range and really competes with age, health and skill
        freshness = 1.0 - (exp - exposure_range[0]) / (exposure_range[1] - exposure_range[0])
    else:
        freshness = math.exp(-max(exp, 0.0) / 2.0)           # falls as exposure rises
    return w["age"] * age + w["health"] * health + w["skill"] * skill + w["freshness"] * freshness


def _normalise(weights):
    w = {**DEFAULT_WEIGHTS, **(weights or {})}
    total = sum(w.values())
    if total <= 0:
        raise ValueError("At least one fitness weight must be positive")
    return {k: v / total for k, v in w.items()}


def eligible(o, hazard_score, tier_overrides=None):
    """Hard rules for one officer at one post."""
    tier = _tier(o, tier_overrides)
    if tier == "restricted" and hazard_score > RESTRICTED_MAX:
        return False
    if tier == "sensitive" and hazard_score > SENSITIVE_MAX:
        return False
    if hazard_score >= DENSE_SCORE and o["skill"] < DENSE_MIN_SKILL:
        return False
    return True


# -------------------------------------------------------------- Hungarian
def hungarian(cost):
    """Min-cost assignment of n rows to m >= n columns. Returns col per row."""
    n, m = len(cost), len(cost[0]) if cost else 0
    INF = float("inf")
    u, v, p, way = [0.0] * (n + 1), [0.0] * (m + 1), [0] * (m + 1), [0] * (m + 1)
    for i in range(1, n + 1):
        p[0], j0 = i, 0
        minv, used = [INF] * (m + 1), [False] * (m + 1)
        while True:
            used[j0] = True
            i0, delta, j1 = p[j0], INF, 0
            for j in range(1, m + 1):
                if used[j]:
                    continue
                cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
                if cur < minv[j]:
                    minv[j], way[j] = cur, j0
                if minv[j] < delta:
                    delta, j1 = minv[j], j
            for j in range(m + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while j0:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
    out = [0] * n
    for j in range(1, m + 1):
        if p[j]:
            out[p[j] - 1] = j - 1
    return out


# ------------------------------------------------------------------ core
def blocked_reasons(o, hazard_score, tier_overrides=None, is_worst=False, prev_worst_officer=None):
    """Which hard rules stop this officer at this post (empty list = allowed)."""
    tier = _tier(o, tier_overrides)
    out = []
    if tier == "restricted" and hazard_score > RESTRICTED_MAX:
        out.append("tier")
    if tier == "sensitive" and hazard_score > SENSITIVE_MAX:
        out.append("tier")
    if hazard_score >= DENSE_SCORE and o["skill"] < DENSE_MIN_SKILL:
        out.append("skill")
    if is_worst and o["id"] == prev_worst_officer:
        out.append("repeat_worst_post")
    return out


def _diagnose(officers, jid, slot, haz, is_worst, prev_worst_officer, tier_overrides, n_junctions):
    """Why nobody can cover this post, and the smallest fixes. Plain data for the UI."""
    blocked, free = [], []
    for o in officers:
        r = blocked_reasons(o, haz, tier_overrides, is_worst, prev_worst_officer)
        (blocked if r else free).append((o, r))
    rows = [{"officer_id": o["id"], "reasons": r} for o, r in blocked]
    rows += [{"officer_id": o["id"], "reasons": ["needed_elsewhere"]} for o, _ in free]
    groups = {"tier_review": [], "skill": [], "repeat_exception": []}
    for o, r in blocked:                       # only officers blocked by exactly one rule: one fix helps
        if r == ["tier"]:
            groups["tier_review"].append(o)
        elif r == ["skill"]:
            groups["skill"].append(o)
        elif r == ["repeat_worst_post"]:
            groups["repeat_exception"].append(o)
    names = lambda os: ", ".join(o["id"] for o in os)
    tips = []
    if groups["tier_review"]:
        tips.append({"kind": "tier_review", "officer_ids": [o["id"] for o in groups["tier_review"]],
                     "text": f"Only their tier blocks {names(groups['tier_review'])}. A medical review that lowers one tier would let that officer cover this post."})
    if groups["skill"]:
        tips.append({"kind": "skill", "officer_ids": [o["id"] for o in groups["skill"]],
                     "text": f"Only skill blocks {names(groups['skill'])}. This post needs {DENSE_MIN_SKILL:.2f} or more (training or a certified sign-off)."})
    if groups["repeat_exception"]:
        tips.append({"kind": "repeat_exception", "officer_ids": [o["id"] for o in groups["repeat_exception"]],
                     "text": f"{names(groups['repeat_exception'])} held the worst post last hour. A one-time exception would fix this, but a senior officer must approve it."})
    tips.append({"kind": "add_officer", "officer_ids": [],
                 "text": f"Add at least one more standard-tier officer with skill {DENSE_MIN_SKILL:.2f} or more."})
    return {"slot": slot, "junction_id": jid, "hazard": round(haz, 4), "blocked": rows, "suggestions": tips}


def _solve(officers, scores, slots, weights, tier_overrides, allow_unstaffed=False, officer_weights=None, balance=DEFAULT_BALANCE):
    """allow_unstaffed=True leaves posts nobody can cover as UNSTAFFED instead of failing."""
    jids = list(scores)
    if len(officers) < len(jids) and not allow_unstaffed:
        need = len(jids) - len(officers)
        return {"feasible": False,
                "unmet_rule": f"coverage: {len(jids)} junctions need an officer each slot, only {len(officers)} officers",
                "assignments": [], "exposure": {},
                "diagnosis": {"slot": None, "junction_id": None, "hazard": None, "blocked": [],
                              "suggestions": [{"kind": "add_officer", "officer_ids": [],
                                               "text": f"Add at least {need} more officer{'s' if need > 1 else ''}, or reduce the number of junctions."}]}}
    exposure = {o["id"]: float(o.get("exposure_today", 0.0)) for o in officers}
    assignments, unstaffed, prev_worst_officer = [], [], None
    pad = max(0, len(jids) - len(officers))        # dummy columns: picking one = unstaffed
    for t, slot in enumerate(slots):
        haz = {j: scores[j][t] for j in jids}
        worst = max(jids, key=lambda j: haz[j])
        span = (min(exposure.values()), max(exposure.values()))
        fit = {o["id"]: fitness(o, weights, tier_overrides, exposure[o["id"]], officer_weights, span) for o in officers}
        cost = []
        for j in jids:
            row = []
            for o in officers:
                bad = bool(blocked_reasons(o, haz[j], tier_overrides, j == worst, prev_worst_officer))
                # maximise hazard x fitness: high-hazard posts get the fittest officers
                level = (exposure[o["id"]] - span[0]) / (span[1] - span[0]) if span[1] > span[0] else 0.0
                row.append(_FORBIDDEN if bad else (haz[j] + 0.01) * (balance * level - fit[o["id"]]))
            cost.append(row + [_FORBIDDEN] * pad)
        pick = hungarian(cost)
        worst_officer = None
        for r, j in enumerate(jids):
            if cost[r][pick[r]] >= _FORBIDDEN:
                if not allow_unstaffed:
                    return {"feasible": False,
                            "unmet_rule": f"no eligible officer for junction {j} at {slot} (hazard {haz[j]:.2f}): tier, skill or repeat-worst-post rule",
                            "assignments": [], "exposure": {},
                            "diagnosis": _diagnose(officers, j, slot, haz[j], j == worst, prev_worst_officer, tier_overrides, len(jids))}
                unstaffed.append({"slot": slot, "junction_id": j})
                assignments.append({"slot": slot, "junction_id": j, "officer_id": None, "fitness": None, "hazard": round(haz[j], 4)})
                continue
            o = officers[pick[r]]
            assignments.append({"slot": slot, "junction_id": j, "officer_id": o["id"],
                                "fitness": round(fit[o["id"]], 4), "hazard": round(haz[j], 4)})
            exposure[o["id"]] += haz[j]
            if j == worst:
                worst_officer = o["id"]
        prev_worst_officer = worst_officer
    return {"feasible": not unstaffed, "unmet_rule": None, "assignments": assignments,
            "exposure": exposure, "unstaffed": unstaffed}


def _metrics(assignments, officers, scores):
    jids = list(scores)
    worst_post = max(jids, key=lambda j: sum(scores[j]))
    exposure = {o["id"]: float(o.get("exposure_today", 0.0)) for o in officers}
    hours_worst = {}
    for a in assignments:
        if a["officer_id"] is None:
            continue
        exposure[a["officer_id"]] += a["hazard"]
        if a["junction_id"] == worst_post:
            hours_worst[a["officer_id"]] = hours_worst.get(a["officer_id"], 0) + 1
    return {"max_exposure": round(max(exposure.values()), 3),
            "worst_post_h": max(hours_worst.values(), default=0)}


def round_robin(officers, scores, slots):
    """Baseline: cycle officers through posts, ignoring hazard, tier and skill."""
    jids = list(scores)
    n, out = len(officers), []
    for t, slot in enumerate(slots):
        for k, j in enumerate(jids):
            o = officers[(t * len(jids) + k) % n]
            out.append({"slot": slot, "junction_id": j, "officer_id": o["id"],
                        "fitness": None, "hazard": round(scores[j][t], 4)})
    return out


def round_robin_fair(officers, scores, slots, tier_overrides=None):
    """Fairer baseline: same cycling, but skips officers the hard rules forbid at that post.
    A post nobody eligible is left, stays unstaffed (officer_id None)."""
    jids, n, ptr, out = list(scores), len(officers), 0, []
    for t, slot in enumerate(slots):
        used = set()
        for j in jids:
            h, pick = scores[j][t], None
            for step in range(n):
                o = officers[(ptr + step) % n]
                if o["id"] not in used and eligible(o, h, tier_overrides):
                    pick, ptr = o, (ptr + step + 1) % n
                    break
            if pick:
                used.add(pick["id"])
            out.append({"slot": slot, "junction_id": j, "officer_id": pick["id"] if pick else None,
                        "fitness": None, "hazard": round(h, 4)})
    return out


def _violations(assignments, officers, tier_overrides):
    by_id = {o["id"]: o for o in officers}
    return sum(not eligible(by_id[a["officer_id"]], a["hazard"], tier_overrides)
               for a in assignments if a["officer_id"] is not None)


def _stability(officers, scores, slots, weights, tier_overrides, base, officer_weights=None, balance=DEFAULT_BALANCE):
    """Perturb each weight by +/-20%; % of assignments that stay the same."""
    key = lambda asg: {(a["slot"], a["junction_id"]): a["officer_id"] for a in asg}
    base_map = key(base)
    w0 = _normalise(weights)
    same = total = 0
    for name in w0:
        for factor in (0.8, 1.2):
            r = _solve(officers, scores, slots, {**w0, name: w0[name] * factor}, tier_overrides, officer_weights=officer_weights, balance=balance)
            if not r["feasible"]:
                continue
            m = key(r["assignments"])
            same += sum(base_map[k] == m.get(k) for k in base_map)
            total += len(base_map)
    return round(100 * same / total) if total else 100


def roster(officers, scores, slots, weights=None, tier_overrides=None, officer_weights=None, balance=DEFAULT_BALANCE,
           include_stability=True):
    """Same body as the POST /roster response.

    officer_weights: {officer_id: {age,health,skill,freshness} | None} replaces the global
    weights for that officer only (None = use the global ones). Officers with their own
    weights are listed in `custom_weights` so a reviewer can see the roster is not uniform.

    When no valid roster exists it also returns `diagnosis` (who is blocked and why,
    plus the smallest fixes) and `partial_assignments` with the uncovered posts marked
    unstaffed (officer_id null), so a human can fill the gaps."""
    custom = [o["id"] for o in officers if officer_override(o, officer_weights)]
    res = _solve(officers, scores, slots, weights, tier_overrides, officer_weights=officer_weights, balance=balance)
    if not res["feasible"]:
        part = _solve(officers, scores, slots, weights, tier_overrides, allow_unstaffed=True, officer_weights=officer_weights, balance=balance)
        return {"feasible": False, "unmet_rule": res["unmet_rule"], "assignments": [],
                "metrics": None, "stability_pct": None, "diagnosis": res["diagnosis"],
                "partial_assignments": part["assignments"], "unstaffed": part["unstaffed"],
                "custom_weights": custom}
    asg = res["assignments"]
    base = round_robin(officers, scores, slots)
    metrics = _metrics(asg, officers, scores)
    metrics["baseline"] = {**_metrics(base, officers, scores),
                           "rule_violations": _violations(base, officers, tier_overrides)}
    fair = round_robin_fair(officers, scores, slots, tier_overrides)
    metrics["baseline_fair"] = {**_metrics(fair, officers, scores),
                                "unstaffed": sum(a["officer_id"] is None for a in fair)}
    stab = _stability(officers, scores, slots, weights, tier_overrides, asg, officer_weights, balance) if include_stability else None
    return {"feasible": True, "unmet_rule": None, "assignments": asg, "metrics": metrics,
            "stability_pct": stab,
            "custom_weights": custom}
