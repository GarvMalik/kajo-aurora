# Architecture and research notes

## 1. Research summary (Phase 1)

### Existing aurora apps — the gap

Typical aurora apps and dashboards present Kp, Bz, solar-wind speed, OVATION maps and a
separate cloud map, and leave the user to combine them. Common problems observed:

* Kp is treated as a local forecast although it is a global 3-hour index.
* OVATION values are labelled "probability" although they are not ground-visibility
  probabilities for a given town.
* Clouds are an afterthought, often total cover only, from one model.
* Timing is shown at minute precision from 3-hour forecasts.
* Uncertainty and data freshness are rarely shown.

Kajo's position: **one honest decision ("should I go out, and where?") built from three
separately visible dimensions, with independent confidence and visible provenance.**

### Providers evaluated

| Provider | Quality / resolution | Coverage | Update | Horizon | Archive | Docs | Limits | Licence / commercial | Integration |
|---|---|---|---|---|---|---|---|---|---|
| NOAA SWPC OVATION | Operational OVATION 2020, 1° | Global | minutes | 30–90 min | none public | product pages | none stated | Public domain / yes | JSON, 0.9 MB |
| NOAA RTSW | 1-min L1 plasma + IMF, multi-spacecraft with active flag | L1 | 1 min | now | 1 day in file | sparse | none stated | Public domain / yes | JSON 1.4–2.4 MB (stream head) |
| NOAA Kp products | observed/estimated/predicted | global index | 3 h / 1 min | 3 days | 7 days | product pages | none | Public domain / yes | small JSON |
| FMI open data | IMAGE magnetometers (1 min), station obs, HARMONIE | Finland (+Scandinavia for HARMONIE) | 1–10 min; HARMONIE 6 h | obs; 50 h | yes (historical obs) | good | 1000/5 min, 50 000/day | CC BY 4.0 / yes | WFS XML (heavier) |
| MET Norway Locationforecast | MEPS 2.5 km (hourly update) → ECMWF | Global, best in Nordics | hourly | 9 days (hourly ~2.5 d) | no | good | 20 req/s, cache rules | NLOD/CC BY / yes | JSON |
| Open-Meteo | MET Nordic 1 km, ECMWF, ICON, many more; multi-model & multi-location | Global | hourly–6 h | 16 days | Historical Forecast & Previous Runs APIs | excellent | 10 000/day free | CC BY data; free tier non-commercial | JSON, very easy |
| OpenFreeMap | OpenMapTiles vector tiles | Global | weekly | — | — | brief | none stated | free; OSM ODbL | MapLibre style |

**Decisions.** NOAA for space weather (the only operational real-time source). FMI for the
Finland-specific ground truth that no other app uses: magnetometer thresholds and station
cloud observations. MET Norway as the commercially usable, high-resolution primary weather
model (the same MetCoOp HARMONIE system FMI runs, but as compact JSON). Open-Meteo for
model diversity (disagreement detection), visibility, and the multi-location regional grid,
behind a switch because its free tier is non-commercial. Each provider sits behind an
adapter, so any can be replaced.

### Hosting evaluated

Cloudflare Workers + static assets (chosen): free plan allows commercial use, static
requests are free/unlimited, cron included, global edge, simple Git integration. Constraint:
10 ms CPU/request on the free plan → the API does only light work (streaming partial reads,
an allocation-free OVATION parser at ~3 ms, small normalised payloads) and the forecasting
engine runs in the browser.

## 2. System overview

```
Browser (React PWA)                         Cloudflare Worker (/api/*)                 Providers
┌────────────────────────────┐             ┌──────────────────────────────┐          ┌──────────────┐
│ UI: Tonight, Forecast, Map, │  /api/...   │ Router · rate limit · headers │  fetch   │ NOAA SWPC    │
│ Weather, Science, Settings  │ ──────────► │ Layered cache (memory +       │ ───────► │ FMI WFS      │
│                             │ ◄────────── │ Cache API), stale-if-error    │ ◄─────── │ MET Norway   │
│ Forecasting engine (pure TS)│   JSON      │ Provider adapters (validate,  │          │ Open-Meteo   │
│ runs here, every minute     │             │ normalise, round coordinates) │          └──────────────┘
│ localStorage: prefs, history│             │ Cron: validation archive → D1 │
│ Service worker: offline     │             └──────────────────────────────┘
└────────────────────────────┘
```

The **engine** (`src/engine`) is pure TypeScript with no DOM, network or platform code; it is
type-checked under both the browser and the Workers configurations and runs identically in
the browser, the Worker (archive), Node tests and backtest scripts.

## 3. Module map (the ten required modules)

| # | Module | Location |
|---|---|---|
| 1 | Space-weather ingestion | `src/providers/noaa/swpc.ts`, `src/providers/fmi/fmi.ts` (magnetometers) |
| 2 | Aurora forecast processing | `src/engine/aurora/activity.ts`, `spaceweather.ts`, `estimate.ts` |
| 3 | Weather ingestion | `src/providers/metno/`, `src/providers/openmeteo/`, `src/providers/fmi/fmi.ts` (obs) |
| 4 | Astronomical calculations | `src/engine/astro/astronomy.ts` |
| 5 | Location processing | `src/engine/geo/geo.ts`, `src/shared/regions.ts`, `src/data/places-fi.json`, `features/location` |
| 6 | Visibility assessment | `src/engine/weather/sky.ts`, `src/engine/visibility.ts`, `src/engine/outlook.ts`, `src/engine/cloudgap.ts` |
| 7 | Probability calibration | `src/engine/calibration/registry.ts`, `fit.ts` |
| 8 | Historical validation | `src/engine/calibration/metrics.ts`, `validation.ts`, `src/worker/archive.ts`, `migrations/` |
| 9 | User preferences | `src/client/state/store.ts` (localStorage) |
| 10 | Notifications | `src/client/features/settings/notifications.ts`, `src/sw/sw.js` |

## 4. API

| Endpoint | Cache (edge) | Payload |
|---|---|---|
| `GET /api/space-weather` | rtsw 1 min, Kp 5 min, magnetometers 2 min, alerts 10 min | solar wind (3 h, 1-min), Kp blocks, magnetometer RX, alerts, statuses |
| `GET /api/ovation` | 2 min | 61×360 northern-hemisphere grid (~45 kB) |
| `GET /api/weather?lat&lon` | 30 min per 0.05° cell (FMI obs 10 min) | model series + observation + statuses |
| `GET /api/cloud-grid?region=fi` | 60 min | ~87 places × 30 h × 2 models |
| `GET /api/geocode?q=` | 24 h | rounded results within the supported area |
| `GET/POST /api/reports` | 1 min | optional (D1) |
| `GET /api/health` | none | feature flags |

Every response carries per-source `SourceStatus` (`state`, `dataTime`, `fetchedAt`,
`notes`). Stale-if-error responses are relabelled `stale` with the retrieval time.

## 5. Reliability

* Timeouts (6–15 s), one jittered retry for 5xx/429/timeouts, no retry for 4xx.
* Request coalescing: concurrent misses share one upstream fetch.
* Stale-if-error for 1–6 h, always labelled.
* Schema validation (zod) for MET Norway, Open-Meteo, geocoding; structural checks for NOAA
  and FMI (grid size, required fields), reported as `degraded`.
* Each provider fails independently; the client renders as soon as the first attempt of
  each source settles and labels what is missing.

## 6. Security and privacy

* No secrets in the client; Open-Meteo key is a Worker secret.
* Strict CSP (`script-src 'self'`), HSTS, `X-Frame-Options: DENY`, `nosniff`,
  `Permissions-Policy` (geolocation self only), COOP, referrer policy (`public/_headers`).
* API responses: `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, no CORS headers
  (same-origin use only).
* Input validation and the supported-area check on every coordinate; coordinates rounded on
  device (0.01°) and on server (0.05°) — providers never see users' IPs or precise positions.
* Best-effort per-IP token buckets (in memory, never stored).
* Reports: validated, size-limited, rate-limited, stored without IP, 0.1° cells only.

## 7. Performance

* Main bundle ~158 kB gzip (React, TanStack Query, astronomy-engine, gazetteer); the map
  (MapLibre ~300 kB gzip) loads only on the Map page; fonts self-hosted, Latin subsets
  precached.
* Engine run for one place/night: ~10–25 ms in the browser.
* Worker: OVATION parse ~3 ms; solar-wind files read only up to ~0.3–0.5 MB.

## 8. Extending to Sweden, Norway, Iceland

1. Add a gazetteer (`src/data/places-se.json`, built like `scripts/build-gazetteer.mjs`).
2. Add a `Region` in `src/shared/regions.ts` (bbox, timezone, grid places).
3. Extend `cloudGridRoute` to accept the region id.
4. Magnetometer cross-check: add the station list/thresholds for that country (e.g. SGU,
   Tromsø Geophysical Observatory) as another adapter.
5. Re-check the Kp rules-of-thumb tests for the new latitudes.
