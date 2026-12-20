import json
from importlib import resources

from fogpace_core import (band_from_vis, fuse, fuse_rider, hazard, live_alert,
                          nudge, roster, round_robin, safe_pace)
from fogpace_core.roster import eligible, fitness, hungarian


def seed(name):
    with resources.files("fogpace_core.sim").joinpath(name).open() as f:
        return json.load(f)


# ---- fuse
def test_fuse_contract_example():
    r = fuse([{"vis_class": "lt200", "age_s": 120}, {"vis_class": "lt50", "age_s": 300}],
             {"vis_m": 400, "rh": 92, "pm25": 80, "dist_km": 3.1, "age_s": 600})
    assert r == {"band": "very_dense", "label": "fog", "confidence": "ok",
                 "n_reports": 2, "sources": ["riders", "station"]}


def test_imd_bands():
    assert [band_from_vis(v) for v in (0, 50, 51, 200, 201, 500, 501, 1000, 1001)] == [
        "very_dense", "very_dense", "dense", "dense", "moderate", "moderate", "shallow", "shallow", "none"]


def test_single_report_does_not_set_junction_state():
    r = fuse([{"vis_class": "lt50", "age_s": 10}], None)
    assert r["band"] == "none" and r["confidence"] == "low"


def test_single_report_with_station_support_counts():
    r = fuse([{"vis_class": "lt50", "age_s": 10}], {"vis_m": 900, "rh": 90, "pm25": 20, "dist_km": 2, "age_s": 60})
    assert r["band"] == "very_dense" and r["confidence"] == "ok"


def test_stale_reports_expire():
    r = fuse([{"vis_class": "lt50", "age_s": 901}, {"vis_class": "lt50", "age_s": 1000}], None)
    assert r["confidence"] == "low" and r["n_reports"] == 0


def test_low_humidity_is_smog_haze_still_hazard():
    r = fuse([], {"vis_m": 150, "rh": 40, "pm25": 250, "dist_km": 1, "age_s": 10})
    assert r["label"] == "smog_haze" and r["band"] == "dense"


def test_old_or_far_station_ignored():
    assert fuse([], {"vis_m": 100, "rh": 90, "pm25": 1, "dist_km": 1, "age_s": 4000})["confidence"] == "low"
    assert fuse([], {"vis_m": 100, "rh": 90, "pm25": 1, "dist_km": 40, "age_s": 10})["confidence"] == "low"


def test_conflicting_reports_lowest_wins():
    r = fuse([{"vis_class": "clear", "age_s": 5}, {"vis_class": "lt50", "age_s": 5}], None)
    assert r["band"] == "very_dense"


def test_rider_own_report_only_affects_rider():
    state = fuse([], None)
    advice = fuse_rider({"vis_class": "lt50", "age_s": 5}, state)
    assert advice["band"] == "very_dense" and state["band"] == "none"


# ---- safe pace (IRC table)
def test_safe_pace_table():
    assert safe_pace(100)["max_kmh"] == 60
    assert safe_pace(60)["max_kmh"] == 50
    assert safe_pace(45)["max_kmh"] == 40
    assert safe_pace(30)["max_kmh"] == 30
    assert safe_pace(24) == {"max_kmh": None, "hold": True}
    assert safe_pace(None) == {"max_kmh": None, "hold": False}


def test_nudge_is_slow_down_only():
    assert nudge(30, 45) == 30
    assert nudge(30, 20) is None


# ---- hazard
def test_hazard_monotonic_in_band_and_bounded():
    h = [hazard({"band": b}, [6])[0] for b in ("none", "shallow", "moderate", "dense", "very_dense")]
    assert h == sorted(h) and all(0 <= x <= 1 for x in h)


def test_hazard_night_prior_and_persistence():
    s = {"band": "dense"}
    assert hazard(s, [6])[0] > hazard(s, [13])[0]
    assert hazard(s, [13], now_hour=6)[0] < hazard(s, [13])[0]


# ---- roster
def officers():
    return seed("officers.json")


def scores(slots=4):
    base = {"J1": 0.2, "J2": 0.4, "J3": 0.8, "J4": 0.3, "J5": 0.5, "J6": 0.1}
    return {j: [round(min(1, v + 0.03 * t), 3) for t in range(slots)] for j, v in base.items()}


SLOTS = ["22:00", "23:00", "00:00", "01:00"]


def test_hungarian_optimal():
    assert hungarian([[4, 1, 3], [2, 0, 5], [3, 2, 2]]) == [1, 0, 2]
    assert hungarian([[5, 1, 9, 9], [1, 5, 9, 9]]) == [1, 0]  # rectangular


def test_roster_covers_and_respects_hard_rules():
    offs = officers()
    r = roster(offs, scores(), SLOTS)
    assert r["feasible"] and len(r["assignments"]) == 6 * 4
    by = {o["id"]: o for o in offs}
    for slot in SLOTS:
        in_slot = [a for a in r["assignments"] if a["slot"] == slot]
        assert len({a["junction_id"] for a in in_slot}) == 6
        assert len({a["officer_id"] for a in in_slot}) == 6   # nobody double-posted
    assert all(eligible(by[a["officer_id"]], a["hazard"]) for a in r["assignments"])
    worst = [next(a for a in r["assignments"] if a["slot"] == s and a["junction_id"] == "J3") for s in SLOTS]
    assert all(worst[i]["officer_id"] != worst[i + 1]["officer_id"] for i in range(3))


def test_roster_beats_round_robin():
    r = roster(officers(), scores(), SLOTS)
    m = r["metrics"]
    assert m["max_exposure"] <= m["baseline"]["max_exposure"]
    assert m["worst_post_h"] <= m["baseline"]["worst_post_h"]
    assert 0 <= r["stability_pct"] <= 100


def test_roster_infeasible_names_rule():
    r = roster(officers()[:3], scores(), SLOTS)
    assert not r["feasible"] and "coverage" in r["unmet_rule"] and r["assignments"] == []


def test_tier_override_blocks_post():
    offs = officers()
    over = {o["id"]: "restricted" for o in offs}
    r = roster(offs, scores(), SLOTS, tier_overrides=over)
    assert not r["feasible"]  # nobody may take a 0.8 post


def test_fitness_prefers_healthy_skilled_fresh():
    a = {"id": "a", "age": 30, "tier": "standard", "skill": 0.9, "exposure_today": 0}
    b = {"id": "b", "age": 55, "tier": "sensitive", "skill": 0.4, "exposure_today": 6}
    assert fitness(a) > fitness(b)


# ---- live alert
def test_live_alert_suggests_swap_or_none():
    offs = officers()
    r = roster(offs, scores(), SLOTS)
    state = {"junction_id": "J1", "band": "very_dense", "confidence": "ok", "slot": "22:00"}
    out = live_alert(r, state, officers=offs)
    if out:
        assert out["junction_id"] == "J1" and out["swap"]["out"] != out["swap"]["in"]
    assert live_alert(r, {**state, "band": "shallow"}) is None
    assert live_alert(r, {**state, "confidence": "low"}) is None


# ---- infeasible rosters: diagnosis + partial roster
def test_infeasible_explains_who_is_blocked_and_why():
    offs = officers()
    for o in offs:
        o["skill"] = 0.3                      # nobody may take a dense-fog post
    r = roster(offs, scores(), SLOTS)
    d = r["diagnosis"]
    assert not r["feasible"] and d["junction_id"] == "J3"
    assert len(d["blocked"]) == len(offs) and all("skill" in b["reasons"] for b in d["blocked"])
    kinds = {s["kind"] for s in d["suggestions"]}
    assert "skill" in kinds and "add_officer" in kinds


def test_tier_and_repeat_reasons_named():
    offs = officers()
    for o in offs:
        o["tier"] = "restricted"
    reasons = {x for b in roster(offs, scores(), SLOTS)["diagnosis"]["blocked"] for x in b["reasons"]}
    assert "tier" in reasons
    kinds = {s["kind"] for s in roster(offs, scores(), SLOTS)["diagnosis"]["suggestions"]}
    assert "tier_review" in kinds


def test_partial_roster_marks_uncovered_posts_unstaffed():
    offs = officers()
    for o in offs:
        o["skill"] = 0.3
    r = roster(offs, scores(), SLOTS)
    unstaffed = {(u["slot"], u["junction_id"]) for u in r["unstaffed"]}
    assert unstaffed == {(s, "J3") for s in SLOTS}            # only the dense post is empty
    covered = [a for a in r["partial_assignments"] if a["officer_id"]]
    assert len(covered) == 5 * len(SLOTS)
    assert len({a["officer_id"] for a in covered if a["slot"] == SLOTS[0]}) == 5


def test_too_few_officers_partial_fills_highest_hazard_first():
    r = roster(officers()[:3], scores(), SLOTS)
    first = [a for a in r["partial_assignments"] if a["slot"] == SLOTS[0]]
    staffed = {a["junction_id"] for a in first if a["officer_id"]}
    assert len(staffed) == 3 and "J3" in staffed and len(r["unstaffed"]) == 3 * len(SLOTS)
    assert any(s["kind"] == "add_officer" and "3 more" in s["text"] for s in r["diagnosis"]["suggestions"])


def test_feasible_roster_has_no_diagnosis():
    r = roster(officers(), scores(), SLOTS)
    assert r["feasible"] and "diagnosis" not in r


# ---- per-officer weights (roles change)
def test_officer_weights_change_that_officers_fitness_only():
    offs = officers()
    a, b = offs[0], offs[1]
    base_a, base_b = fitness(a), fitness(b)
    ow = {a["id"]: {"skill": 1.0, "age": 0, "health": 0, "freshness": 0}}
    assert fitness(a, officer_weights=ow) == a["skill"]          # only skill counts for A
    assert fitness(b, officer_weights=ow) == base_b              # B untouched
    assert fitness(a, officer_weights=ow) != base_a


def test_saved_weights_on_officer_record_apply_and_none_clears_them():
    o = {**officers()[0], "weights": {"skill": 1.0, "age": 0, "health": 0, "freshness": 0}}
    assert fitness(o) == o["skill"]
    assert fitness(o, officer_weights={o["id"]: None}) == fitness(officers()[0])


def test_roster_reports_custom_weights_and_still_follows_hard_rules():
    offs = officers()
    ow = {offs[0]["id"]: {"health": 0.0, "skill": 1.0, "age": 0.0, "freshness": 0.0}}
    r = roster(offs, scores(), SLOTS, officer_weights=ow)
    assert r["feasible"] and r["custom_weights"] == [offs[0]["id"]]
    by = {o["id"]: o for o in offs}
    assert all(eligible(by[a["officer_id"]], a["hazard"]) for a in r["assignments"])   # hard rules untouched
    assert roster(offs, scores(), SLOTS)["custom_weights"] == []


def test_all_zero_officer_weights_rejected():
    import pytest
    o = officers()[0]
    with pytest.raises(ValueError):
        fitness(o, weights={"age": 0, "health": 0, "skill": 0, "freshness": 0}, officer_weights={o["id"]: {"age": 0, "health": 0, "skill": 0, "freshness": 0}})


# ---- fairness: many officers, many foggy posts
def _big_case():
    import random
    rng = random.Random(5)
    offs = [{"id": f"P{k}", "name": f"P{k}", "age": rng.randint(24, 58),
             "tier": rng.choices(["standard", "sensitive", "restricted"], [0.72, 0.2, 0.08])[0],
             "skill": round(rng.uniform(0.25, 0.97), 2), "exposure_today": round(rng.uniform(0, 2.5), 1)}
            for k in range(60)]
    sc = {f"J{k}": [0.75] * 6 for k in range(20)}          # every post dense fog
    return offs, sc, [f"{h:02d}:00" for h in (22, 23, 0, 1, 2, 3)]


def test_levels_exposure_better_than_round_robin_that_follows_the_rules():
    offs, sc, sl = _big_case()
    r = roster(offs, sc, sl)
    m = r["metrics"]
    assert r["feasible"]
    assert m["max_exposure"] < m["baseline_fair"]["max_exposure"]        # fair comparison
    assert m["baseline"]["rule_violations"] > 0                           # plain round-robin breaks rules
    assert m["baseline_fair"]["unstaffed"] == 0


def test_balance_term_reduces_worst_exposure():
    offs, sc, sl = _big_case()
    assert roster(offs, sc, sl, balance=2.0)["metrics"]["max_exposure"] < roster(offs, sc, sl, balance=0.0)["metrics"]["max_exposure"]


def test_fair_round_robin_never_breaks_rules():
    from fogpace_core.roster import round_robin_fair
    offs, sc, sl = _big_case()
    by = {o["id"]: o for o in offs}
    asg = round_robin_fair(offs, sc, sl)
    assert all(eligible(by[a["officer_id"]], a["hazard"]) for a in asg if a["officer_id"])


def test_roster_can_skip_stability():
    offs, sc, sl = _big_case()
    r = roster(offs, sc, sl, include_stability=False)
    assert r["feasible"] and r["stability_pct"] is None and r["assignments"]


def test_explain_parts_add_up_to_hazard():
    from fogpace_core import explain, hazard
    st = {"band": "dense", "pm25": 90}
    for h in (2, 9, 20):
        e = explain(st, h, now_hour=5)
        assert abs(e["fog"] + e["smog"] + e["night"] - e["total"]) < 1e-3
        assert e["total"] == hazard(st, [h], now_hour=5)[0]


def test_aqi_from_pm25_breakpoints():
    from fogpace_core import aqi_from_pm25, aqi_label
    assert aqi_from_pm25(None) is None and aqi_label(None) is None
    assert aqi_from_pm25(0) == 0 and aqi_from_pm25(30) == 50 and aqi_from_pm25(60) == 100
    assert aqi_from_pm25(90) == 200 and aqi_from_pm25(120) == 300 and aqi_from_pm25(1000) == 500
    assert aqi_from_pm25(45) == 76                      # halfway through the 51..100 band
    assert [aqi_label(a) for a in (40, 90, 150, 250, 350, 450)] == ["Good", "Satisfactory", "Moderate", "Poor", "Very poor", "Severe"]
    assert aqi_from_pm25(70) < aqi_from_pm25(95)         # rises with pm2.5
