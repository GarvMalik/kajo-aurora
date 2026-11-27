# Kajo — Northern Lights outlook for Finland

**Should you go out tonight to see the aurora — and where?** Kajo answers that question
honestly by combining space weather, local weather and astronomy into one clear
recommendation, while showing each ingredient, how fresh the data are and how much
confidence the outlook deserves.

* **Tonight** — one recommendation (*Go out now · Improving later · Keep watching · Low
  chance · Not favourable · Too bright*), the most promising hours, and three separate
  dimensions: aurora activity, sky visibility, darkness.
* **Forecast** — interactive hour-by-hour timeline (activity, clouds per model, darkness and
  Moon, confidence), tomorrow night, NOAA Kp outlook, Moon phases, and a private history of
  how the forecast changed.
* **Map** — NOAA OVATION aurora layer, cloud forecast at ~87 Finnish places with a time
  slider, saved places, and nearby clearer-sky suggestions.
* **Weather** — cloud layers, model agreement, temperature/feels-like, wind, precipitation,
  station observation and an hour table.
* **Science** — how the forecast works, why there is no percentage yet, live data sources.
* **Also:** cloud-gap finder, place comparison, photography and viewing guide, private
  sighting log with optional anonymous sharing, opt-in notifications, night-vision (red)
  mode, installable PWA with honest offline behaviour.

No account, no tracking, no ads. Location is rounded on your device.

## Quick start

Requires Node.js ≥ 20.19 (22 LTS recommended).

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5173>. The dev server runs the real API in Cloudflare's runtime and
uses live data.

| Script | What it does |
|---|---|
| `npm run dev` | Dev server (Vite + Worker API in `workerd`) |
| `npm run check` | Lint + type check + unit/integration tests + production build |
| `npm test` | Vitest unit and integration tests (offline, recorded fixtures) |
| `npm run test:e2e` | Playwright end-to-end + axe accessibility tests (desktop + mobile) using local Chrome |
| `npm run test:live` | Smoke test a running deployment with real data (`KAJO_BASE_URL=…`) |
| `npm run build` | Production build (client + Worker) |
| `npm run deploy` | Build and deploy with Wrangler |
| `npm run fixtures` | Re-record provider fixtures |
| `npm run gazetteer` | Rebuild the Finnish place list |
| `npm run backtest:clouds` | Verify the cloud component on archived forecasts vs FMI observations |

**Deploying:** see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — step-by-step instructions for
GitHub + Cloudflare Workers (free plan), environment variables, custom domain, verification
and updates.

## How it works (short)

* **Aurora activity** — next hour from NOAA's OVATION model (driven by real-time solar wind
  from L1), weighted by how high in *your* sky each patch of aurora would appear, and
  cross-checked in Finland against FMI ground magnetometers with published auroral
  thresholds. Later hours from NOAA's 3-hourly Kp forecast through a statistical oval model.
* **Sky visibility** — up to four weather models (MET Norway MEPS 2.5 km, MET Nordic 1 km,
  ECMWF, ICON) plus the nearest FMI station observation; thin high cloud counts partially;
  fog and precipitation obscure; model disagreement is shown and lowers confidence.
* **Darkness** — Sun and Moon computed precisely for your coordinates, Europe/Helsinki time.
* **Combined** — favourability F = activity × clear sky × darkness × moonlight, shown as five
  categories. **No probability is displayed until it is calibrated** against verified
  observations; the calibration gate and validation framework are built in.
* **Confidence** — a separate rating from data freshness, model agreement, forecast horizon
  and missing inputs.

Full details: [FORECAST_METHODOLOGY.md](FORECAST_METHODOLOGY.md).

## Technology

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 6 (strict) | type-safe engine shared by browser, Worker and tests |
| Frontend | React 19 + Vite 8, TanStack Query, CSS custom properties | widely maintainable; small, deliberate design system without a UI kit |
| Map | MapLibre GL 6 + OpenFreeMap vector tiles (custom dark style) | open, keyless, BSD/ODbL |
| Astronomy | astronomy-engine | sub-arcminute accuracy, MIT |
| Backend | Cloudflare Worker with static assets, `@cloudflare/vite-plugin` | free commercial-use tier, edge caching, cron |
| Validation | zod (Worker) | runtime schema checks of provider data |
| Storage | localStorage (client); optional Cloudflare D1 | no accounts or databases needed by default |
| Tests | Vitest, Playwright, axe-core | engine, adapters, Worker, UI, accessibility |

## Project structure

```
src/
  engine/        Pure forecasting engine (types, parameters, geo, astro, aurora, weather,
                 visibility, outlook, cloud gaps, calibration & validation)
  providers/     Adapters: NOAA SWPC, FMI, MET Norway, Open-Meteo (+ HTTP helpers)
  worker/        Cloudflare Worker: routes, cache, rate limiting, reports, archive cron
  shared/        API contracts, regions and gazetteer search
  data/          Finnish gazetteer (GeoNames, CC BY 4.0)
  client/        React app: design tokens, components, charts, features, state, hooks
  sw/            Service worker (offline shell, honest offline data, notifications)
tests/
  unit/          Engine tests incl. scenarios A–J and Finnish Kp rules of thumb
  integration/   Provider adapters on recorded real payloads, Worker API, cache
  e2e/           Playwright user flows + axe accessibility (fixtures + frozen clock)
  live/          Smoke test against a running deployment
docs/            DEPLOYMENT, ARCHITECTURE (incl. research), OPERATING_COSTS,
                 MAINTENANCE, DESIGN_SYSTEM
migrations/      Optional D1 schema
scripts/         Gazetteer, fixtures, icons, PWA check
```

## Real integrations

| Integration | Endpoint(s) |
|---|---|
| NOAA OVATION aurora | `services.swpc.noaa.gov/json/ovation_aurora_latest.json` |
| NOAA real-time solar wind | `services.swpc.noaa.gov/json/rtsw/rtsw_{mag,wind}_1m.json` |
| NOAA Kp observed/forecast, 1-min Kp, alerts | `services.swpc.noaa.gov/products/...`, `/json/planetary_k_index_1m.json` |
| FMI magnetometers | `opendata.fmi.fi/wfs` `fmi::observations::magnetometer::simple` |
| FMI weather observations | `opendata.fmi.fi/wfs` `fmi::observations::weather::multipointcoverage` |
| MET Norway forecast | `api.met.no/weatherapi/locationforecast/2.0/complete` |
| Open-Meteo forecasts, grid, geocoding | `api.open-meteo.com/v1/forecast`, `geocoding-api.open-meteo.com` |
| Basemap | `tiles.openfreemap.org` |

Licensing, attribution and commercial-use conditions:
[DATA_SOURCES_AND_LICENSING.md](DATA_SOURCES_AND_LICENSING.md). **Important:** Open-Meteo's
free tier is non-commercial; set `OPEN_METEO_ENABLED=false` or add a paid key before
monetising the site. MET Norway requires your contact in `MET_USER_AGENT`.

## Test results (27 November 2026)

* **Unit + integration:** 111 tests passing (`npm test`) — scenarios A–J, rules of thumb,
  astronomy against almanac times and DST (incl. Lapland after midnight), adapters on real
  recorded payloads, provider failures, stale-if-error caching, Worker routes, report-endpoint
  hardening, credential redaction, privacy rounding, and regression tests for every fixed
  audit item (`tests/unit/audit-regressions.test.ts`).
* **End-to-end:** 102 tests on desktop and mobile (`npm run test:e2e`): user flows, axe
  WCAG 2.2 AA + best-practice scans (serious, critical **and moderate**) of eight pages, of
  night-vision mode and of both dialogs, a no-blue/green/white check in night-vision mode,
  no horizontal overflow at 320 and 375 px on eight pages, and data-bleed and
  timeline-selection regressions.
* **Lint and type check:** clean. **Production build:** passes; Worker 65 kB gzip; Wrangler
  dry-run deploy succeeds.
* **Production preview in Chrome:** service worker active, app shell precached, offline mode
  shows saved data labelled "not a live forecast", no console errors.
* **Live data:** outlooks built from real NOAA/FMI/MET Norway/Open-Meteo data for Helsinki,
  Tampere, Oulu, Rovaniemi and Inari (`npm run test:live`).
* **Cloud-component backtest** (`npm run backtest:clouds`, leakage-free 24-h-ahead archived
  forecasts vs FMI observations, 1 420 dark hours, 5 sites, Nov 2026): multi-model mean Brier
  0.093, skill +0.50 vs climatology, ECE 0.043, AUC 0.92 — better than either model alone.
  One component and one month only; the overall outlook is not yet calibrated.

## Known limitations

* No calibrated probability yet: historical accuracy is not established (see methodology §8–9).
* Activity model parameters are expert-tuned against rules of thumb, not statistically fitted.
* Notifications work while the app is open (including background tabs/installed app), not
  when it is fully closed — that needs Web Push and stored subscriptions (roadmap).
* Cloud map, cloud-gap finder and magnetometer cross-check cover Finland only.
* Light pollution and local horizon obstructions are not modelled.
* English only.

## Roadmap

1. Season-long archive + first calibrated component models (clouds vs FMI observations,
   activity vs magnetometers), published reliability diagrams.
2. Opt-in Web Push alerts (VAPID, D1 subscriptions, cron evaluation; may need Workers Paid).
3. Finnish and Swedish translations.
4. Sweden, Norway, Iceland regions (gazetteers, magnetometer networks).
5. Light-pollution layer (e.g. VIIRS-based dark-sky data) for "dark spot" suggestions.
6. FMI all-sky camera links and community report map with moderation.
7. Ensemble cloud forecasts (ECMWF/ICON EPS) for probabilistic cloud cover.

## Licence

Code: MIT ([LICENSE](LICENSE)). Data: see [DATA_SOURCES_AND_LICENSING.md](DATA_SOURCES_AND_LICENSING.md).
Kajo is an independent project and is not affiliated with NOAA, FMI, MET Norway or
Open-Meteo.
