# Maintenance guide

## Routine checks (monthly, and before each aurora season)

1. `npm run check` and `npm run test:e2e` on the latest main branch.
2. Live smoke test against production:
   `KAJO_BASE_URL=https://your-site npm run test:live` — every source should report `ok`.
3. Review Cloudflare → Worker → **Observability** for errors (upstream timeouts, `Exceeded
   CPU`, 429s from providers).
4. `npm outdated` and `npm audit`; update dependencies in a branch and run all tests.
5. Re-read provider terms (links in `DATA_SOURCES_AND_LICENSING.md`) — especially
   Open-Meteo's free-tier conditions and MET Norway's ToS.

## When a provider changes its format

Symptoms: a source shows *degraded* or *unavailable* permanently.

1. Re-record fixtures: `npm run fixtures` (writes `tests/fixtures/*.gz`).
2. Run `npm test` — adapter tests (`tests/integration/providers.test.ts`) show what changed.
3. Fix the adapter in `src/providers/...`; keep the normalised types in
   `src/engine/types.ts` unchanged so nothing else needs to change.
4. Refresh e2e fixtures by running the dev server and copying API responses into
   `tests/e2e/fixtures/` (see the commands in this file's history or the README).

Known fragile points: NOAA's spacecraft names in the RTSW feed (handled generically via the
`active` flag); NOAA's Kp product labels; FMI station coordinates (matched within 5 km);
MET Norway's switch from hourly to 6-hourly steps.

## Replacing a provider

All providers sit behind adapters returning the engine's types:

* Weather: return `WeatherModelSeries` (hourly arrays) and a `SourceStatus`; add the call in
  `weatherRoute` (`src/worker/routes.ts`). The engine automatically includes any number of
  models in the consensus and disagreement logic.
* Aurora: return `OvationGrid`, `KpData`, `SolarWindData` or `MagnetometerData`.
* Geocoding: `geocodeRoute`.
* Basemap: change `basemapStyle()` in `src/client/features/map/style.ts`.

## Switching Open-Meteo to commercial or off

* Paid: `npx wrangler secret put OPEN_METEO_API_KEY` — requests move to
  `customer-api.open-meteo.com` automatically.
* Off: `"OPEN_METEO_ENABLED": "false"` in `wrangler.jsonc`. The app keeps working with
  MET Norway + FMI; the cloud map and cloud-gap finder show that regional data are
  unavailable.

## Rate limiting

The built-in limiter is per Worker isolate (best effort). For hard limits, add Cloudflare's
Rate Limiting binding (Workers → Settings → Bindings → Rate limiting) or a WAF rate-limit
rule on `/api/*` for your custom domain.

## Calibration workflow (once data exist)

1. Enable the archive (D1 + `ARCHIVE_ENABLED=true`) at the start of a season.
2. Export archived rows (`npx wrangler d1 execute kajo --remote --command "SELECT ..."`),
   re-run the engine on archived inputs to produce `ArchivedForecast` records, and pair them
   with outcomes (FMI cloud oktas, magnetometer RX, explicit reports) using
   `buildPairs()` — the leakage guard rejects any forecast that used later information.
3. Use `timeSplit()`; fit `fitIsotonic` or `fitLogistic` on the earlier part; evaluate with
   `summarise()` on the later part, per horizon.
4. Only if `meetsPolicy()` passes, register the model (`registerCalibration`) — the UI then
   switches from categories to "Estimated chance of visibility: N %" automatically, with
   sample size and methodology.
5. Update `FORECAST_METHODOLOGY.md` with the results, including failures.

## Gazetteer

`npm run gazetteer` rebuilds `src/data/places-fi.json` from GeoNames via Open-Meteo. Re-apply
the corrections listed in `scripts/build-gazetteer.mjs` and review the diff — ambiguous
Finnish place names exist.

## Icons

`node scripts/build-icons.mjs` renders the PWA icons from `scripts/icon-source.svg` using
your local Chrome.

## Releasing

1. Bump `version` in `package.json` and `APP_VERSION` in `wrangler.jsonc`.
2. `npm run check`, commit, push. Cloudflare deploys.
3. The service worker's cache version is derived from the built file list, so users get the
   new app shell on their next visit.
