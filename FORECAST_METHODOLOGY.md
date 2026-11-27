# Kajo forecast methodology

This document explains, in detail, how Kajo turns space-weather, weather and astronomical
data into a viewing outlook — and, just as importantly, what it deliberately does **not**
claim. Every number referred to here lives in one file, `src/engine/parameters.ts`, so the
code and this document can be checked against each other.

> **Status (November 2026).** The engine is a transparent, physically motivated *expert
> model*. Its parameters are not yet statistically calibrated. Kajo therefore shows outlook
> **categories** and an explicitly experimental index, never a probability. Historical
> accuracy is **not yet established**. The calibration and validation machinery described in
> §8–§9 is implemented and tested, and waits for data.

---

## 1. The question and its three parts

The product answers one question: *is it worth going outside tonight to see the Northern
Lights, and where?* Seeing aurora requires three independent things at once:

| Dimension | Question | Driven by | Predictability |
|---|---|---|---|
| **A. Aurora activity** | Is there aurora bright enough in the part of the sky visible from here? | Sun → solar wind → magnetosphere | ~1 h ahead in detail; days ahead only statistically |
| **B. Sky visibility** | Is the line of sight free of cloud, fog and precipitation? | Troposphere (weather) | Good for hours; partial cloud is hard |
| **C. Darkness** | Is the sky dark enough? Is the Moon washing it out? | Astronomy | Exact |

Kajo assesses each dimension separately, shows each to the user separately, and only then
combines them. A strong aurora can never override an overcast sky or a bright summer night.

## 2. Inputs

| Input | Source | Resolution | Used for |
|---|---|---|---|
| OVATION aurora grid | NOAA SWPC `ovation_aurora_latest.json` (OVATION 2020) | 1°×1°, ~30–90 min lead, updated every few minutes | Activity, next hour |
| Real-time solar wind & IMF | NOAA RTSW (spacecraft flagged *active*: SOLAR-1/SWFO-L1, IMAP or ACE), 1-min | 1 min | OVATION fallback detection, trend indicator |
| Planetary Kp | NOAA observed/estimated/3-day forecast; 1-min estimated Kp | 3 h (forecast), 1 min (estimate) | Activity beyond the nowcast |
| Ground magnetometers | FMI IMAGE stations (KEV, KIL, IVA, MUO, PEL, RAN, OUJ, MEK, HAN), 1-min X component | 1 min | Observed local activity in Finland |
| Point weather forecasts | MET Norway Locationforecast (MetCoOp MEPS 2.5 km); Open-Meteo MET Nordic 1 km, ECMWF IFS 0.25°, DWD ICON | 1 h | Clouds, fog, precipitation, comfort |
| Station observation | FMI nearest station ≤ 60 km (cloud oktas `n_man`, visibility) | 10 min | Current-hour cloud reality check |
| Regional cloud grid | Open-Meteo (MET Nordic + ECMWF) at ~87 Finnish places | 1 h | Map, cloud-gap finder |
| Sun & Moon | astronomy-engine (MIT), computed on device | exact | Darkness, Moon |

All inputs carry the time their data refers to and the time our server retrieved them.

## 3. Freshness and staleness (Scenario J)

Each source has a staleness rule (`PARAMS.freshness`). Stale inputs are **excluded from
statements about now** and the exclusion is reported:

* Solar wind: stale after 15 min, unavailable after 60 min.
* OVATION: confidence reduced after 30 min; **excluded** from the nowcast after 90 min.
* 1-min Kp estimate: ignored after 30 min (the current 3-hour block is used instead).
* Magnetometers: ignored after 20 min.
* Weather: a model series retrieved more than 3 h ago is used only if nothing fresher
  exists, and then with *low* confidence and an explicit note.

When a provider fails, the server serves the last good copy **labelled stale** (with the
retrieval time) rather than silently presenting it as current. When the device is offline,
the service worker serves cached data with a header that makes the app show *"this is not a
live forecast"*.

## 4. Dimension A — aurora activity

### 4.1 What OVATION values mean (and do not mean)

NOAA's OVATION model estimates auroral precipitation from L1 solar-wind measurements and
reports a 0–100 value per 1° cell. NOAA notes that a viewing probability *"can be derived by
assuming a linear relationship to the intensity"*, validated against satellite UV imagery
(Machol et al., 2012). It is **not** the probability that a person on the ground at that
cell sees aurora: it ignores clouds, twilight, the Moon and viewing geometry, and its
relation to naked-eye visibility from a specific town has not been calibrated. Kajo
therefore uses OVATION values only as a relative intensity input.

When real-time solar wind is missing or contaminated, NOAA drives OVATION with a Kp-based
estimate, *"there is no forecast lead time"*. Kajo detects this from the solar-wind feed's
freshness (Scenario F), labels the nowcast as **nowcast-fallback**, caps its confidence at
*medium*, and says so in the explanation.

### 4.2 Viewing geometry: aurora need not be overhead

Aurora sits at ~100–300 km altitude, so it can be seen far from where it is overhead (NOAA:
up to ~1000 km for bright displays). For an observer at point *p*, Kajo scans every OVATION
cell within 1100 km and computes the elevation angle *e* at which aurora at
*h* = 150 km (representative green-emission altitude) would appear:

  tan *e* = (cos θ − R/(R+h)) / sin θ,  θ = d/R

Each cell's value *v* is weighted by

  w(e) = 0 for e < 3°;  w(e) = min(1, sin e / sin 35°)² otherwise

The exponent 2 reflects that low-elevation aurora is frequently hidden by terrain, trees,
haze and city light domes. The local value is **V = max over cells of v · w(e)**, and Kajo
records the bearing and elevation of the winning cell to tell the user where to look
("low on the northern horizon", "possibly overhead").

### 4.3 Beyond the nowcast: a Kp-driven statistical oval

OVATION covers only the next ~hour. Later hours use NOAA's 3-hourly Kp forecast through a
statistical oval along the observer's magnetic meridian:

* Equatorward boundary λ_eq = 66.5° − 2.0°·Kp (magnetic latitude). NOAA SWPC: *at Kp 0 the
  boundary is ~66°, moving ~2° per Kp step*.
* Intensity profile: an asymmetric Gaussian centred 2.5° poleward of the boundary, sharp on
  the equatorward side (half-width 1.5° + 0.2°·Kp) and broad on the poleward side
  (3.0° + 0.8°·Kp) so that Lapland still sees aurora — often to the south — when the oval
  expands during storms.
* Peak intensity 8 + 8·Kp (OVATION-equivalent units, capped at 95), modulated by magnetic
  local time: factor 0.7–1.0 peaking at 23 MLT, where substorm onsets cluster.
* Each latitude of the band is weighted by the same w(e) as above, so nowcast and forecast
  values are on one scale.

Magnetic coordinates use a centred dipole from IGRF-14 (epoch 2025) degree-1 coefficients
(pole 80.8°N, 72.8°W). This differs from corrected geomagnetic (AACGM) latitude by up to
~1° in Fennoscandia — small compared with the uncertainty of a Kp forecast.

**Sanity calibration.** The parameters were tuned so that, under a perfect sky, the model
reproduces commonly used Finnish rules of thumb (tests in
`tests/unit/engine-core.test.ts`): Helsinki unlikely at Kp 2, moderate at Kp 3, good at Kp
4+; Rovaniemi low at Kp 0 and promising by Kp 1–2; Inari/Kilpisjärvi with some chance even
at Kp 0; north beats south at low Kp; Lapland remains favourable in big storms. This is a
consistency check against expert knowledge, **not** a statistical fit.

### 4.4 Blending across horizons (Scenario G)

| Horizon τ | Basis | Resolution | Max confidence |
|---|---|---|---|
| τ ≤ 1 h | OVATION nowcast (+ FMI magnetometer) | 1 h | high (medium if fallback/stale) |
| 1–4 h | Linear blend: OVATION persistence (MLT-adjusted) → Kp model; Kp itself blends from the 1-min estimate to the forecast block | 1 h | medium |
| > 4 h | Kp-forecast model | **3 h** | low |

An *anchor ratio* (OVATION local value ÷ Kp-model local value at analysis time, clamped
0.5–2) corrects the Kp model's bias for the current situation and decays with an e-folding
time of 3 h. Hours whose activity comes from 3-hour Kp blocks are flagged, and the best
viewing window is then labelled "timing ±3 h" — the display never claims more temporal
precision than the data have.

### 4.5 FMI magnetometers (Finland)

FMI's auroral service is based on ground magnetic disturbances. Its published thresholds
for the hourly range of the north component (RX) are KEV 326 nT, MUO 303 nT, OUJ 167 nT,
HAN 77 nT and NUR 64 nT; when exceeded, *"auroras can be seen in the area with higher than
80 % probability"* (camera statistics; Kauristie et al., 2016, doi:10.5194/gi-5-253-2016).
Kajo computes RX from the last 60 one-minute samples. Thresholds for stations without a
published value are interpolated linearly in magnetic latitude and labelled *interpolated*.
For observers within 250 km of a station, an exceeded threshold raises the current-hour
activity to at least *high* (basis "magnetometer", confidence high); a quiet station while
OVATION shows strong aurora lowers confidence.

### 4.6 From value to index and levels

Index a = 1 − exp(−V/20) ∈ [0, 1). V = 10 (where NOAA's colour scale begins to show likely
visible aurora) gives a ≈ 0.39. Labels: quiet < 2 ≤ low < 6 ≤ moderate < 15 ≤ high < 35 ≤
very high.

The solar-wind feed is also summarised (10-min means, 30-min Bz, Newell et al. 2007
coupling function dΦ/dt = v^{4/3} B_T^{2/3} sin^{8/3}(θ/2)) to explain conditions and flag a
*favourable* driver (Bz₃₀ ≤ −5 nT and v ≥ 400 km/s). It does not alter OVATION, which
already uses these inputs.

## 5. Dimension B — sky visibility

### 5.1 Effective cloud

Total cloud cover alone is not enough. For each model and hour:

* If low, mid and high layers are all available:
  **effective = total − 0.4 · min(high-only part, high)**, where high-only part =
  total − max(low, mid). Thin cirrus often lets bright aurora through (FMI: *"thin clouds do
  not completely hide auroras"*), so high-only cloud counts at 60 %.
* If layers are incomplete, the total is used unchanged (we cannot tell which part is thin).
* Fog (MET Norway fog fraction ≥ 30 % or visibility < 1 km) raises effective cloud to ≥ 85 %.
* Precipitation ≥ 0.1 mm/h → ≥ 70 %; ≥ 0.5 mm/h → ≥ 90 %.
* **Precipitation probability is never used as a cloud amount.**

MET Nordic (via Open-Meteo) provides total cloud only; Open-Meteo back-fills its layer
columns from ECMWF, so Kajo ignores those columns to avoid counting ECMWF twice.

### 5.2 Multi-model consensus and disagreement (Scenario I)

The sky estimate is the mean effective cloud across available models — an "ensemble of
opportunity" with equal weights (no model is privileged without verification data). The
spread (max − min) classifies agreement: < 25 points *agree*, 25–50 *partial*, ≥ 50
*disagree*. Disagreement lowers confidence and is shown to the user with the range
("models disagree: 1–75 %") instead of being averaged away. If strong activity coincides
with disagreeing models, the recommendation is *Keep watching* rather than a dismissal.

### 5.3 Observation for the current hour

A fresh (≤ 90 min) FMI cloud observation within 60 km is blended 50/50 into the current
hour, and a ≥ 40-point conflict with the models lowers confidence and is reported.
Automatic ceilometer oktas mainly see low/mid cloud overhead, which is why the observation
is blended rather than substituted.

### 5.4 Sky confidence

Starts *high*; capped at *medium* for a single model, partial agreement, horizons 12–36 h, or
effective cloud in the uncertain 35–75 % band; *low* for disagreeing models, horizons > 36 h
or only outdated forecasts; downgraded one step on observation conflict; *insufficient* with
no data.

## 6. Dimension C — darkness

Sun altitude at each hour's midpoint (astronomy-engine, refraction applied).

* Sun factor D = clamp((−6° − alt) / 9°, 0, 1): zero in civil twilight, one from −15°.
* Moon factor M = 1 − 0.3 · illumination · sin(moon altitude), i.e. a full Moon at zenith
  costs 30 %. Moonlight hides faint aurora but not bright displays.
* The night window is the next period with the Sun below −6° starting within 24 h. If the
  Sun never reaches −8° (Helsinki at midsummer reaches only ≈ −6.4°; Lapland has the midnight
  sun), the outlook is **Too bright for aurora** with high confidence (Scenario H).
* Civil, nautical and astronomical dusk/dawn, sunrise/sunset, moonrise/moonset and polar
  day/night are computed for the place and shown in its own time zone (Europe/Helsinki for
  Finland, DST-aware via `Intl`).

## 7. Combining: favourability, categories, recommendation

**F = a × C × D × M**, with C = 1 − effective/100.

The product means every condition is necessary. Space weather and tropospheric weather are
physically independent, so if each factor were a calibrated probability, F would be the
probability of the joint event. Today they are not, so F is called an **experimental
favourability index (not a probability)** and is mapped to categories:

| Category | F |
|---|---|
| Very low | < 0.06 |
| Low | 0.06–0.15 |
| Moderate | 0.15–0.30 |
| Promising | 0.30–0.50 |
| Highly promising | ≥ 0.50 |

**Limiting factor.** Below *promising*, the smallest of a, C, D·M is reported as the limiting
factor and used in the explanation ("aurora activity could be high around 22:00, but clouds
(about 91 %) will likely hide the sky over Oulu").

**Best window.** Around the hour with the highest F, contiguous hours with
F ≥ max(0.7·F_peak, 0.15) form the window. Boundaries are whole hours; if any hour uses
3-hour Kp blocks the window is flagged "timing ±3 h". No window is shown if F never reaches
*moderate*.

**Recommendation** (over the remaining dark hours):

| | Condition |
|---|---|
| **Go out now** | current hour ≥ promising |
| **Improving later** / *Promising tonight from HH:00* | a later hour ≥ promising |
| **Keep watching** | best = moderate, or strong activity with disagreeing cloud models |
| **Low chance** | best = low |
| **Not favourable tonight** | best = very low |
| **Too bright for aurora** | no usable darkness |
| **Can't assess right now** | neither activity nor weather data available |

If weather is unavailable but activity is known (Scenario E), Kajo gives an activity-only
hint ("Aurora possible — check your sky") with *low* confidence and says that local cloud
is unknown.

### 7.1 Forecast confidence is separate from the outlook

Confidence describes how far the conclusion can be trusted, and follows the logic of the
conclusion:

* **Positive** outlooks need every factor, so confidence = the *minimum* of the activity and
  sky confidences.
* **Negative** outlooks are as reliable as the *most reliable* factor that alone rules
  viewing out (e.g. thick cloud that all models agree on ⇒ high confidence, even if the
  activity forecast is uncertain).
* Darkness-limited outlooks are high confidence (astronomy).
* Hours more than 24 h ahead are never *high*.

A 70 %-like outlook with low confidence is therefore displayed very differently from a
reliable one: the confidence badge, its reasons, and the hour-by-hour confidence row in the
timeline are always shown.

## 8. Probability calibration policy

`src/engine/calibration/registry.ts` is the single gate for numeric probabilities. A
percentage ("Estimated chance of visibility: 64 %") may be shown only when a calibration
model (isotonic regression or Platt/logistic scaling, both implemented in `fit.ts`) has been
fitted on archived, leakage-checked forecasts and meets **all** of:

* ≥ 500 verified forecast–outcome pairs from ≥ 60 distinct nights, ≥ 50 positives;
* expected calibration error ≤ 0.05 on held-out, *later* data (time-ordered split);
* Brier skill score > 0 against climatology.

Until then the registry returns *"Historical accuracy not yet established"* and the UI shows
categories. When a calibrated probability is shown, it is accompanied by the confidence,
time window, horizon, sample size and methodology.

## 9. Validation framework

Implemented in `src/engine/calibration/` and covered by tests:

* **Metrics:** Brier score and skill score, Murphy decomposition, reliability diagrams,
  expected calibration error, log loss, ROC AUC (Mann–Whitney).
* **Leakage guard:** every archived forecast lists its inputs with the time each became
  available; `assertNoLeakage` rejects forecasts that used information from after their
  issue time.
* **Time-based splits:** fitting on earlier data, testing on later data, never shuffled.
* **Component-wise verification**, because a single ground truth for "aurora visible from
  here" does not exist:
  * *Clouds* — forecast clear fraction vs FMI station cloud oktas (clear = ≤ 2/8).
  * *Activity* — activity index vs FMI magnetometer RX exceeding station thresholds.
  * *Combined* — only explicit reports: a "saw aurora" report is a positive, an explicit
    "looked, saw nothing" report a negative. **Missing reports are unknown, never
    negatives.** Voluntary reports are presence-biased and are never the only data used.
* **Archive:** with a D1 database bound and `ARCHIVE_ENABLED=true`, a cron trigger stores,
  every 10 minutes and rotating through tasks (to stay within the free plan's 10 ms CPU),
  space-weather inputs, MET Norway forecasts for six reference places and FMI observations
  exactly as they were available. Backtests re-run the engine on these inputs.
* **Archived-forecast APIs** (for future backtests without waiting for our own archive):
  Open-Meteo's *Previous Runs API* gives fixed-lead-time forecasts (e.g. `previous_day1`),
  the correct archive for horizon-specific verification; FMI's open data offers historical
  station observations and magnetometer data.

Results will be reported by horizon (0–1 h, 1–4 h, 4–24 h, 24–48 h) and by region.

### 9.1 First component result: the cloud forecast (November 2026)

`npm run backtest:clouds` verifies the sky component without leakage: forecasts are
Open-Meteo *Previous Runs* values issued **24 h before** the valid time; outcomes are FMI
station cloud observations; only dark hours (Sun < −12°) count; the event is "sky
essentially clear" (observed ≤ 2/8), forecast by Kajo's clear fraction C.

Run on 27 Nov 2026 for Helsinki, Tampere, Oulu, Rovaniemi and Sodankylä, 4–25 Nov 2026,
1 420 dark hours, clear-sky base rate 24.9 %:

| Forecast | Brier ↓ | Skill vs climatology ↑ | ECE ↓ | ROC AUC ↑ |
|---|---|---|---|---|
| MET Nordic (via Open-Meteo) | 0.108 | 0.42 | 0.076 | 0.90 |
| ECMWF IFS 0.25° | 0.113 | 0.40 | 0.067 | 0.89 |
| **Multi-model mean (Kajo)** | **0.093** | **0.50** | **0.043** | **0.92** |

Reliability of the multi-model mean (forecast bin → observed frequency): 0.03 → 0.06,
0.31 → 0.23, 0.50 → 0.43, 0.70 → 0.65, 0.93 → 0.92.

Interpretation and caveats: averaging two models beats either alone, supporting the
ensemble-of-opportunity design. But this is **one component, one month, five sites**; hours
within a night are strongly autocorrelated, so the effective sample is closer to ~100
site-nights than 1 420 independent cases; MET Norway's own forecasts and the observation
blend were not included; late-autumn skill need not hold in spring. It does **not**
establish the accuracy of the overall outlook, whose activity component remains
unverified — so categories, not percentages, remain the rule.

## 10. Cloud-gap finder

For the hours of tonight's best window (or the first six dark hours), Kajo compares
regional cloud forecasts at ~87 named Finnish places with the user's location, **using the
same models at both ends**. A place is suggested only if:

* it is 15–200 km away (default 120 km, user-adjustable);
* mean effective cloud improves by ≥ 30 points and is ≤ 50 %;
* **every** model shows ≥ 15 points of improvement;
* activity and darkness there make the outlook at least *moderate*;
* gusts there stay ≤ 18 m/s.

Suggestions without a clearer neighbour within 60 km (spatial coherence), with only one
model, or more than 6 h ahead are labelled *speculative*. If activity is the limiting
factor, Kajo says travelling is not worth it. Distances are straight-line and the UI warns
that roads are longer, to check road conditions, and never to drive in unsafe weather.
Destinations are towns and known viewing places from the gazetteer, never arbitrary points
on lakes or in roadless areas.

## 11. Known limitations

* Activity parameters are expert-tuned, not fitted; probabilities are therefore withheld.
* The dipole approximation and the statistical oval are coarse; individual substorms are
  not predictable more than ~1 h ahead.
* OVATION's 1° grid and the 3-hour Kp forecast limit spatial and temporal precision.
* Point cloud forecasts for partial cover are inherently uncertain.
* Light pollution, local horizon obstructions and observer experience are not modelled.
* FMI magnetometer thresholds are station-specific statistics; interpolated thresholds are
  approximations.
* Sweden, Norway and Iceland are architecturally supported (supported area covers them) but
  not yet tuned: the cloud grid and magnetometer cross-check are Finland-only.

## References

* Machol, J. L., et al. (2012). Evaluation of OVATION Prime as a forecast model for visible
  aurorae. *Space Weather*, 10, S03005. doi:10.1029/2011SW000746
* Newell, P. T., Sotirelis, T., Wing, S. (2009). Diffuse, monoenergetic, and broadband
  aurora: The global precipitation budget. *JGR*, 114, A09207. doi:10.1029/2009JA014326
* Newell, P. T., et al. (2007). A nearly universal solar wind–magnetosphere coupling
  function inferred from 10 magnetospheric state variables. *JGR*, 112, A01206.
* Kauristie, K., et al. (2016). Forecasting auroras from regional and global magnetic field
  measurements. *Geosci. Instrum. Method. Data Syst.*, 5, 253–262. doi:10.5194/gi-5-253-2016
* NOAA SWPC product pages: Aurora – 30 Minute Forecast; Aurora Tutorial; Planetary K-index.
* FMI Space and Earth Observation Centre, "Auroras now!" information pages (space.fmi.fi).
* Alken, P., et al. (2021). International Geomagnetic Reference Field: the thirteenth
  generation; IGRF-14 coefficients (2025).
* Wilks, D. S. *Statistical Methods in the Atmospheric Sciences*, 4th ed. — verification
  scores; Zadrozny & Elkan (2002) — isotonic calibration.
