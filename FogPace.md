# FogPace

Markdown version of the two project PDFs: *FogPace_Idea_Overview.pdf* and *FogPace system design.pdf*.

- [Part 1: Idea overview](#part-1-idea-overview)
- [Part 2: System design](#part-2-system-design)

---

# Part 1: Idea overview

**FogPace** — Fog-aware roster for traffic police, powered by rider ground reports.
Winter Hacks 2026 | Idea overview | 18 December 2026

## At a glance

| | |
|---|---|
| **Problem** | On foggy winter nights, traffic police stand at junctions for hours on fixed rosters, and nobody has street-level fog data. Riders who pass those junctions are pushed to rush deliveries in poor visibility. |
| **Idea** | Riders' one-tap fog reports (the ground sensor) feed a junction-level fog and smog map. The map drives a fair, explainable roster for traffic police. Riders get a safe-pace nudge and an honest ETA in return. |
| **Main user** | Police control room (decides). Riders are the sensor network and get the side-feature payback. |
| **Fits the brief** | The Winter Hacks brief asks to help someone get home through the fog and to pick one thing that works by Sunday [1]. |

## 1. The problem

- **Fog is deadlier per crash.** MoRTH's 2024 report, as summarised by a secondary source, counts 33,955 fog and mist crashes with 15,115 deaths: 7% of crashes but 8.5% of deaths [2]. (Verify against the report itself.)
- **Fog is not the main killer overall.** In 2025, over 75% of crashes happened in clear weather, and two-wheelers were 47.7% of road deaths [3]. We position this as a safety tool, not a cure.
- **Fog is patchy.** On one Delhi morning, Palam recorded zero visibility while Safdarjung recorded 300 m [4]. Stations are too sparse to tell one junction from another.
- **Police rosters ignore it.** A Kolkata study recommends a roster so officers are not permanently stationed in high-pollution spots [5]. In Bengaluru, rotation of shifts and stations is done manually, with masks [6].

## 2. Features

| # | Feature | What it does |
|---|---|---|
| 1 | Fog tap report | Three options (clear / under 200 m / under 50 m); enabled only when GPS speed is near zero. |
| 2 | Fusion map | Combines rider reports with the nearest station; lowest credible visibility wins; reports expire after 15 min; a junction state needs 2+ reports or station support. |
| 3 | Plausibility label | Fog if relative humidity is 75% or more (IMD definition [7]); otherwise labelled smog/haze. |
| 4 | Junction hazard score | Fog band + smog level + a night/early-morning prior; one number per junction. |
| 5 | Roster generator | Officer x junction x hourly slot, using hard rules and an explainable fitness score. |
| 6 | Baseline comparison | Compares against a round-robin roster on maximum officer exposure and time at the worst post. |
| 7 | Live fog alert | Suggests a swap or reinforcement when dense fog is confirmed; a human approves or dismisses. |
| 8 | What-if weights panel | Change weights or tiers and see the roster change; reports how many assignments stay the same (+/-20% test). |
| 9 | Provenance labels | Every number is tagged Live, Estimate or Simulated. |
| 10 | Rider safe pace and ETA (side) | Slow-down-only nudge, "Hold" in very dense fog, and an ETA that states the fog reason. |

**Deliberately left out:** camera vehicle counting, dose-based dispatch, chat agents, image-based fog detection.

## 3. Application flow

**Figure 1: System flow.** Reports and station data are fused into a junction hazard score that feeds the roster, live alerts and the rider's safe pace.

```text
Rider taps a fog report                      Station feeds
(only when stopped:                          (visibility and PM2.5,
 Clear / Under 200 m / Under 50 m)            refreshed every 15 min)
        |                                            |
        v                                            v
  Reports store                              Station observations
  (expire after 15 min)                      (with distance and age)
        \                                           /
         \                                         /
          v                                       v
                        Fusion
        (lowest credible visibility wins; 2+ reports or station support;
         plausibility label: fog (humidity 75%+) vs smog/haze)
                          |
                          v
                 Junction hazard score
        (fog band + smog level + night/early-morning prior)
                          |
        +-----------------+------------------+
        v                 v                  v
  Planned roster     Live fog alert    Rider safe pace + ETA
  (hard rules +      (human approves   (side feature,
   fitness score)     or dismisses)     rider payback)
```

Planned rosters and live alerts are shown in the control-room console.

**Figure 2: Rider flow (sensor and payback).** A single report affects only that rider's advice; a junction-wide state needs 2+ reports or station support.

1. **Log in** — app shows the fog state near the rider.
2. **Ride** — GPS speed tracked; silent unless fog is dense.
3. **Stop** — speed near zero: report button enables.
4. **Tap** — Clear / Under 200 m / Under 50 m; saved for 15 minutes.
5. **Payback** — slow-down nudge, "Hold" if very dense, fog-honest ETA.

**Figure 3: Police control-room flow (decision maker).** The control room sees junction-level aggregates only, never rider IDs or trails.

1. **Dashboard** — junction hazard map with report count, age and Live/Estimate/Simulated.
2. **Set up shift** — choose hourly slots; load officers (tier, skill, exposure) and junctions.
3. **Generate roster** — hard rules first, then fitness score; compared with round-robin.
4. **What-if** — change weights or tiers; stability check; export CSV.
5. **Live alert** — dense fog confirmed by 2+ reports or station support.
6. **Human decision** — approve or dismiss the suggested swap; logged.
7. **End of shift** — exposure summary feeds tomorrow's freshness scores.

## 4. How it works

### Fog bands (IMD) [8]

| Band | Visibility |
|---|---|
| Shallow | 501 to 1,000 m |
| Moderate | 201 to 500 m |
| Dense | 51 to 200 m |
| Very dense | 0 to 50 m |

### Fusion rules

- Take the lowest credible visibility from rider reports and the nearest station (safety first).
- Show station distance and report age; expire rider reports after 15 minutes.
- One report changes only that rider's advice; a junction state needs 2+ reports or station support.
- Label fog vs smog/haze using humidity and PM2.5; both are visibility hazards.

### Roster engine

**Hard rules** (never overridden by weights):

- Every junction covered every slot.
- Restricted or Sensitive officers never above a hazard threshold.
- Dense-fog junctions need an officer above a minimum skill.
- Nobody gets the worst junction twice in a row.

**Fitness score** (higher = better suited for a high-hazard post, each term scaled 0 to 1):

```text
Fitness = 0.167 Age + 0.333 Health + 0.25 Skill + 0.25 Freshness
```

- **Age** uses a smooth scale (no hard cutoff).
- **Health** is the officer's sensitivity tier (Standard / Sensitive / Restricted), set by the officer or a medical review, never inferred.
- **Skill** is documented training and experience at the junction (not a judgement of intelligence).
- **Freshness** falls as an officer's exposure today rises.
- The weights are adjustable policy parameters, not scientific constants.

**Assignment:** each hourly slot pairs the highest-hazard junctions with the highest-fitness eligible officers (optimal assignment, Hungarian algorithm), then updates freshness. Planned slots use a persistence forecast (current value x a real hour-of-day profile from public station history); live alerts adjust it.

### Rider safe pace (side feature)

India's road standard gives stopping distance as reaction distance plus braking distance, with a 2.5 s reaction time and friction of 0.35 to 0.40 [9]. Inverting its table gives the maximum pace for the visibility ahead:

| Visibility | About 80 m+ | About 60 m | About 45 m | About 30 m | Under about 25 m |
|---|---|---|---|---|---|
| Max safe pace | 60 km/h | 50 km/h | 40 km/h | 30 km/h | Hold (no speed shown) |

Nudges only ever say slow down, never a target above the rider's current speed, because fixed-sensor fog advisories have backfired in very dense fog [10]. A tunable margin for two-wheelers and wet roads is an assumption.

## 5. Edge cases and how they are handled

| Situation | Handling |
|---|---|
| No rider reports at a junction | Fall back to station data and the forecast; show a low-confidence flag. |
| Only one report | Affects only that rider's advice; junction state needs 2+ reports or station support. |
| Conflicting reports | Lowest credible visibility wins; show that sources disagree. |
| Stale reports | Expire after 15 minutes; station data shows its age. |
| Poor visibility but low humidity | Label as smog/haze, not fog; still treated as a visibility hazard. |
| Rider is moving | Report button stays disabled. |
| No network | Queue the report and send later; drop it if it has expired. |
| Mistaken or gamed reports | Two-report rule, station corroboration, and no pay tied to reporting; the ETA promise applies to everyone. |
| Station outage or missing data | Use the last value with its age; mark Unknown if too old. |
| Very dense fog (under about 25 m) | Show "Hold", not a speed number. |
| Too few officers for the hard rules | Report the roster as infeasible and name the unmet rule for a human to resolve. |
| Officer unavailable mid-shift | Re-run the remaining slots with the same rules. |
| Extreme weight settings | Hard rules still apply; the +/-20% stability check shows how fragile the roster is. |
| Privacy of health data | Store only the tier; restrict access; the control room sees aggregates, not rider trails. |

## 6. Limitations (stated honestly)

- **Demo data is simulated:** officers, junctions, rider reports and rider flows. Real: station visibility and PM2.5, the hour-of-day profile, the IRC formula and IMD bands.
- **Rider coverage is untested.** Riders go where orders are, so some junctions may get few reports. Crowd reports also cluster where people are, and are less trusted than trained observers [11].
- **Weights are policy, not science.** Response functions for susceptible groups are not well established [12].
- **Effects are modest.** Fixed-sensor fog advisories cut speeds by roughly 6.5 to 10 km/h [10][13]; we make no crash-reduction claim.
- **Forecast is simple:** persistence times an hour-of-day profile, not a fog forecast model.
- Platform-to-police data sharing is a design, not an integration.
- Two-wheeler safety margin is an assumption; IRC values are for general vehicles.
- **Privacy and law:** employment-related processing is a recognised legitimate use under India's DPDP Act, but not a blanket authorisation, and core obligations start on 13 May 2027 [14]. Production use needs notice, access control and tier-only storage. This is not legal advice.
- **Advisory only:** the system suggests; humans decide.

## 7. What already exists (in short)

| Area | What exists | Gap vs FogPace |
|---|---|---|
| Police scheduling software | Products such as InTime, Aladtec, PowerTime and TeleStaff handle coverage, overtime, fatigue alerts and certification tracking [15]. | No pollution or fog exposure balancing seen. |
| Exposure-aware job rotation | Research on rotation to minimise maximum or cumulative exposure for noise, heat and ergonomic hazards [16]. | Method is established; we apply it to fog and smog. |
| Traffic police and pollution | Kolkata study recommends rosters [5]; a 2020 framework proposes duty hours by exposure time with control-room alerts [17]; Bengaluru rotates manually [6]. | Closest prior art; no live street-level fog data or officer-level scoring. |
| Fixed-sensor fog speed advisories | I-77 Virginia, Dutch A16, Utah and Saudi systems [9][10]. Costs ranged from under $50,000 to over $5 million [13]. IMD had no plans for road fog warning systems [18]. | Needs roadside sensors; we use phones. |
| Probe-speed weather detection | Patented approach that attributes slowdowns to fog or rain by comparing with free-flow speed [19]. | Different method; not used here. |
| Crowd weather reports | NOAA's mPING: tap-to-report weather, including fog, used by the National Weather Service [11]. | Precedent that tap reports work. |
| Earlier hackathon projects | Environmental Hacks: BreatheSafe Dispatcher (pollution-aware dispatch), RideClean (rider dose), VayuMarg (cleanest route), HeatShift (heat shift plan) [20]. | Rider-side; none found linking crowd fog reports to police rosters. |

**What is new:** the integration, as far as I found. Rider ground reports feed a junction-level fog and smog map that drives an explainable officer roster with a measured baseline. The roster method itself is established; say so in the writeup. My search was limited, so describe it as "I did not find", not "nobody has done this".

## 8. Built on AWS

- **Amplify** (rider and control-room apps) and **Cognito** (one login, two roles)
- **API Gateway** and **Lambda** (report ingest, fusion, hazard, roster, alerts, safe pace)
- **EventBridge** (station refresh every 15 min, fusion every 5 min)
- **DynamoDB** with TTL (reports, station observations, junction state, officers, rosters, alerts)
- **CloudWatch** (logs)
- **Amazon Location** is optional for rider ETA routes.

**Proof for judges:** unit tests (IRC table, fusion rules, roster hard rules, fitness math), roster vs round-robin numbers, the +/-20% weight stability result, and a short "what went wrong" section in the writeup.

## Sources

1. Winter Hacks brief and judging: wemakedevs.org/aws/winter
2. Fog crash statistics (secondary summary of MoRTH 2024): cars24.com/article/driving-in-fog-guide/
3. MoRTH 2025 summary: dynamitenews.com/national/india-road-accident-deaths-2025-21-deaths-every-hour/amp
4. Palam vs Safdarjung visibility: tribuneindia.com/news/delhi/very-dense-fog-lowers-visibility-to-zero-in-parts-of-delhi-imd-181086
5. Kolkata traffic police study: mdpi.com/2813-4168/2/1/1
6. Bengaluru traffic police rotation: citizenmatters.in/workplace-hazards-bengaluru-traffic-police-pollution-stress-fatigue-accidents/
7. IMD fog and humidity definition: mausamjournal.imd.gov.in/index.php/MAUSAM/article/download/6525/5947/34920
8. IMD fog classes: greaterkashmir.com/latest-news/very-dense-fog-lowers-visibility-to-zero-meters-in-delhi-traffic-movement-hit/
9. IRC 66-1976 stopping sight distance: law.resource.org/pub/in/bis/irc/translate/irc.gov.in.066.1976.html
10. I-77 Virginia and Dutch A16 evaluations: vtrc.virginia.gov/reports/all-reports/19-r6/ ; itskrs.its.dot.gov/2000-b00022
11. mPING crowd weather reports: citizenscience.gov/mping-weather-reports
12. Susceptibility of population groups (UK COMEAP working paper): gov.uk/government/publications/advice-given-to-the-air-quality-information-system-aqis-review-steering-group/working-paper-1-susceptibility-of-population-groups-to-air-pollution
13. Variable speed limit costs and effectiveness: nhtsa.gov/node/135146 ; Saudi fog advisory study: witpress.com/Secure/elibrary/papers/UT04/UT04045FU.pdf
14. DPDP Act employer analysis: chambers.com/articles/can-employers-monitor-employee-devices-emails-and-communications-under-india-s-dpdp-act
15. Police scheduling software overview: tcpsoftware.com/articles/police-scheduling-software/
16. Heat-stress workforce scheduling model: so01.tci-thaijo.org/index.php/APST/article/download/181083/163688/827712
17. Nigam, Jain, Saini (2020), *Designing of Urban Air Pollution Monitoring System and Notify Traffic Police to their Personal Exposure*
18. PIB reply on fog warning systems: pib.gov.in/PressReleasePage.aspx?PRID=2083424
19. Weather-affected road elements from probe data (patent): image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10861325
20. BreatheSafe Dispatcher: builder.aws.com/content/3KYDFkpLX6RFxDAAn5PVxSQJ7Cc/building-breathesafe-dispatcher-pollution-aware-delivery-routing-on-aws ; RideClean, VayuMarg and HeatShift posts on AWS Builder Center

---

# Part 2: System design

Four people, four parts, three contracts. Each contract below is the only thing two people need to agree on.

## Big picture

```text
Frontend (A)                 Backend (B)                  Cloud (D)
-------------                -----------                  ---------
Rider app                    REST API (Lambda)            Station feeds (public)
  fog tap (when stopped)       POST /reports              Station fetcher
  safe pace + honest ETA       GET  /rider/advice           vis, humidity, PM2.5
  offline queue                GET  /junctions            DynamoDB, 7 tables
Control-room console           POST /roster                 reports expire in 15 min
  hazard map                   GET  /alerts               EventBridge
  roster vs baseline           POST /alerts/{id}/decision   15 min fetch, 5 min fusion
  what-if                      GET  /officers             API Gateway + Cognito
  alerts: approve / dismiss  Fusion job                     roles: rider, police
  CSV export                   every 5 min, all junctions CloudWatch logs
                               writes junction_state
                             Core engine (C)
                               fuse, hazard, roster,
                               safe_pace, live_alert
                               plain Python, no AWS
```

- Frontend <-> Backend: REST/JSON
- Backend <-> Core engine: function calls
- Backend <-> Cloud: DynamoDB tables and timers

## Who builds what

| | **A: Frontend** | **B: Backend** | **C: ML and core engine** | **D: Cloud and data** |
|---|---|---|---|---|
| **Role** | Rider app + control-room console | API and glue | All the logic, as one Python package | AWS setup and station data |
| **Builds** | Login, report button (enabled only near-zero GPS speed), advice screen, junction map, roster table, what-if sliders, alert approve/dismiss | The 7 endpoints, JWT role checks, input validation, nearest-junction lookup, fusion job, alert creation | Fusion rules, fog vs smog label, hazard score, hour-of-day forecast, Hungarian roster with hard rules and fitness, round-robin baseline, ±20% stability test, safe pace table, simulated data | IaC (SAM or CDK), Cognito groups, API Gateway, 7 DynamoDB tables with TTL, EventBridge timers, station fetcher, Lambda layer for the core package, CI deploy, seed data load |
| **Gets in** | JSON from the REST contract | HTTP from A; table rows from D; results from C | Plain dicts from B (function-call contract) | Public station data; code from B and C |
| **Sends out** | Reports, roster requests, decisions | JSON to A; rows to DynamoDB; plain dicts to C | Plain dicts back to B | Base URL, Cognito IDs, table names, station rows |
| **Waits on** | Nothing: develops against a mock of the REST contract | C's function signatures; D's table names | Nothing: pure functions with unit tests | Seed files from C |
| **Done when** | Both apps work end to end on the real API | Every endpoint returns the documented shape | Tests pass and roster beats round-robin on the demo data | One command deploys everything; stations fill the table |

## Shared vocabulary

| Term | Values |
|---|---|
| `vis_class` | `clear`, `lt200`, `lt50` |
| `band` | `none`, `shallow`, `moderate`, `dense`, `very_dense` |
| `label` | `fog`, `smog_haze`, `clear` |
| `provenance` | `live`, `estimate`, `simulated` |
| `tier` | `standard`, `sensitive`, `restricted` |
| ids | `junction_id`, `officer_id`: strings |
| time | ISO 8601 UTC |

## Contract 1: Frontend and backend (REST)

Header on every call: `Authorization: Bearer <Cognito JWT>`. Rider group may call the first two; police group the rest.

| Call | From | Request | Response |
|---|---|---|---|
| `POST /reports` | Rider | `{lat, lng, vis_class, speed_kmh, ts}` | `202 {report_id, expires_at}` |
| `GET /rider/advice` | Rider | `?lat&lng&speed_kmh` | `{junction_id, band, label, safe_pace_kmh\|null, hold, eta_note, provenance}` |
| `GET /junctions` | Console | none | `[{id, name, lat, lng, hazard, band, label, reports, oldest_report_s, station_km, provenance}]` |
| `POST /roster` | Console | `{slots[], officer_ids[], weights, tier_overrides}` | see example below |
| `GET /alerts` | Console | none | `[{id, junction_id, band, swap:{out, in}, status}]` |
| `POST /alerts/{id}/decision` | Console | `{action: "approve"\|"dismiss"}` | `{status}` |
| `GET /officers` | Console | none | `[{id, name, tier, skill, exposure_today}]` |

`POST /roster` response example:

```json
{
  "roster_id": "r_01", "feasible": true, "unmet_rule": null,
  "assignments": [{"slot":"22:00","junction_id":"J3","officer_id":"O7","fitness":0.81}],
  "metrics": {"max_exposure":3.2,"worst_post_h":2,
              "baseline":{"max_exposure":4.6,"worst_post_h":4}},
  "stability_pct": 87
}
```

Errors: `{error, message}` with 400, 401 or 403. If `feasible` is false, show `unmet_rule` and no table. Until B is ready, A mocks these shapes.

## Contract 2: Backend and core engine (function calls)

Core runs inside the backend Lambdas as a layer. It never touches AWS. Inputs and outputs are JSON-style dicts.

| Function | B passes in | C returns |
|---|---|---|
| `fuse` | `reports:[{vis_class, age_s}]`, `station:{vis_m, rh, pm25, dist_km, age_s}\|null` | `{band, label, confidence:"low"\|"ok", n_reports, sources[]}` |
| `hazard` | `state` (from `fuse`), `hours:[int]` | `[score 0 to 1 per hour]` |
| `roster` | `officers[]`, `scores:{junction_id:[per slot]}`, `slots[]`, `weights`, `tier_overrides` | same body as the `POST /roster` response |
| `safe_pace` | `vis_m` (from band) | `{max_kmh\|null, hold}` |
| `live_alert` | `roster`, `junction_state` | `{junction_id, swap:{out, in}}\|null` |

`fuse` example:

```python
fuse({"reports":[{"vis_class":"lt200","age_s":120},{"vis_class":"lt50","age_s":300}],
      "station":{"vis_m":400,"rh":92,"pm25":80,"dist_km":3.1,"age_s":600}})
# -> {"band":"very_dense","label":"fog","confidence":"ok","n_reports":2,"sources":["riders","station"]}
```

C also ships `sim/` JSON seeds (officers, junctions, sample reports) and `hour_profile.json`. D loads the seeds.

## Contract 3: Backend and cloud (tables and timers)

| Table | Key | Main fields | Writes | Reads |
|---|---|---|---|---|
| `junctions` | `junction_id` | name, lat, lng, station_id | D seed | B |
| `reports` | `junction_id` + `ts` | vis_class, expires_at (TTL 15 min) | B | B |
| `station_obs` | `station_id` + `ts` | vis_m, rh, pm25 | D fetcher | B |
| `junction_state` | `junction_id` | band, label, score, confidence, n_reports, updated_at | B fusion | B |
| `officers` | `officer_id` | name, age, tier, skill, exposure_today | D seed, B | B |
| `rosters` | `roster_id` | payload (JSON), created_at | B | B |
| `alerts` | `alert_id` | junction_id, swap, status, decided_at | B | B |

**Timers** (D sets them, B owns the handlers): every 15 min station fetcher; every 5 min fusion job. D hands B table names and Lambda environment variables on day one.

## How the four stay unblocked

| First hours: freeze | Middle: build in parallel | Last stretch: swap and test |
|---|---|---|
| Agree on this page. A mocks the REST contract, B stubs the core functions, D creates empty tables. | Nobody waits. Each part tests against its mock or stub. | Replace mocks with real calls, then run one scripted demo night. |
