# Data sources, attribution and licensing

Verified on **27 November 2026** by reading each provider's documentation and terms and by
calling the live endpoints. Terms change: re-check before a commercial launch (see
`docs/MAINTENANCE.md`). "Verified" below means read in the provider's own documentation or
observed in live responses; anything else is marked as an assumption.

## Summary

| Provider | Used for | Licence | Commercial use | Key limits | Attribution shown in app |
|---|---|---|---|---|---|
| NOAA SWPC | OVATION aurora, real-time solar wind, Kp (observed, estimated, forecast), alerts | US Government work — public domain | Yes | No published hard limit; JSON served with `max-age=60` | "NOAA SWPC" (footer, map, sources) |
| Finnish Meteorological Institute (FMI) open data | Magnetometers, weather station observations | CC BY 4.0 | Yes, with attribution | Observed headers: 1 000 req / 5 min, 50 000 req / day | "FMI" (footer, sources, weather page) |
| MET Norway (api.met.no) | Locationforecast 2.0 "complete" (MEPS 2.5 km for the Nordics) | NLOD 2.0 and CC BY 4.0 | Yes (no non-commercial clause in ToS/licence) | ≤ 20 req/s total per application; identify with User-Agent; ≤ 4 decimals; honour `Expires`/`If-Modified-Since`; browsers via a proxy | "Data from MET Norway" |
| Open-Meteo | MET Nordic 1 km, ECMWF IFS 0.25°, DWD ICON point forecasts; regional cloud grid; geocoding | Data CC BY 4.0 (code AGPLv3) | **Free tier: non-commercial only.** Commercial requires a paid API key | Free: < 10 000 calls/day, 5 000/h, 600/min, 300 000/month; > 10 variables or > 2 weeks count as multiple calls | "Weather data by Open-Meteo.com" |
| GeoNames (via Open-Meteo geocoding; offline gazetteer) | Place names and coordinates | CC BY 4.0 | Yes, with attribution | — | "Location data based on GeoNames" (Science page, this doc) |
| OpenFreeMap / OpenMapTiles / OpenStreetMap | Basemap vector tiles and fonts | OSM data ODbL; OpenMapTiles schema CC BY; service free | Yes | No key; "as-is", may change; offline download limits | "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" (map control) |
| astronomy-engine | Sun/Moon positions, twilight, rise/set | MIT | Yes | Runs locally | Science page |

## NOAA Space Weather Prediction Center

* **Endpoints** (all JSON, CORS `*`):
  * `https://services.swpc.noaa.gov/json/ovation_aurora_latest.json` — OVATION 2020 output,
    65 160 points `[lon, lat, value]`, `Observation Time`, `Forecast Time`. ~900 kB.
  * `https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json`, `rtsw_wind_1m.json` — 1-min
    real-time solar wind from several spacecraft with an `active` flag (observed in 2026:
    `SOLAR1` active, `IMAP` and `ACE` backups). 1.4–2.4 MB, newest first.
  * `https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` — Kp
    observed / estimated / predicted (3-hour blocks, ~3 days ahead).
  * `https://services.swpc.noaa.gov/json/planetary_k_index_1m.json` — 1-minute estimated Kp.
  * `https://services.swpc.noaa.gov/products/alerts.json` — watches, warnings, alerts.
* **Format changes found in research:** the older `products/solar-wind/*-2-hour.json` files
  no longer exist (HTTP 404); Kp products are now arrays of objects. The adapters validate
  formats and report unexpected sizes as *degraded*.
* **Limitations:** OVATION values are model intensities, not ground-visibility probabilities;
  when solar-wind data are unavailable OVATION runs on a Kp-based estimate *with no lead
  time*; NOAA's experimental "viewline" was removed in May 2026. See
  `FORECAST_METHODOLOGY.md` §4.
* **Licence:** US federal government work, public domain in the US. No attribution required;
  courtesy credit is given. NOAA's name and logos are not used to imply endorsement.
* **Caching:** Worker caches OVATION 2 min, solar wind 1 min, Kp 5 min, alerts 10 min, with
  stale-if-error up to 1–6 h (labelled stale). Total outages are served `no-store` so shared
  caches never keep them.
* **Credentials:** none for NOAA. For Open-Meteo's commercial key, every error message and
  log line passes through a redaction step (`apikey`, `key`, `token` parameters), and clients
  only ever receive generic provider-error messages.

## Finnish Meteorological Institute (FMI) open data

* **Endpoint:** `https://opendata.fmi.fi/wfs` (WFS 2.0, XML). No API key.
* **Stored queries used:**
  * `fmi::observations::magnetometer::simple` with `parameters=MAGNX_PT1M_AVG&timestep=1`
    over the last 65 minutes — 9 stations returned (KEV, KIL, IVA, MUO, PEL, RAN, OUJ, MEK,
    HAN), ~340 kB XML.
  * `fmi::observations::weather::multipointcoverage` with a bounding box around the user's
    rounded position; parameters `t2m, n_man, vis, ws_10min, wg_10min, wawa`.
* **Evaluated but not used at runtime:** `fmi::forecast::harmonie::surface::point::simple`
  (HARMONIE surface forecast, cloud layers, visibility, 50 h). It is the same MetCoOp
  HARMONIE-AROME/MEPS system that MET Norway's Locationforecast serves as compact JSON, so
  using MET Norway avoids heavy XML parsing in the Worker while keeping commercially usable,
  high-resolution Nordic data. The FMI adapter can be added as another model series if
  desired.
* **Licence:** CC BY 4.0 — attribution "Finnish Meteorological Institute (FMI)".
* **Rate limits** (from live response headers): `x-5min-ratelimit-limit: 1000`,
  `x-day-ratelimit-limit: 50000`. Kajo caches magnetometers 2 min (one request per edge
  location) and observations 10 min per rounded point.
* **Magnetometer thresholds:** from FMI's "Auroras now!" documentation (Kauristie et al.,
  2016). Interpolated thresholds are Kajo's approximation and are labelled.

## MET Norway — Locationforecast 2.0

* **Endpoint:** `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=..&lon=..`
* **Variables used:** `cloud_area_fraction` (+ `_low/_medium/_high`), `fog_area_fraction`,
  `air_temperature`, `apparent_air_temperature` (added 2026-08), `relative_humidity`,
  `wind_speed`, `wind_speed_of_gust`, `wind_from_direction`, `next_1_hours`
  precipitation amount/probability and symbol.
* **Terms (verified 2026-11-27, ToS revision 2026-11-05):**
  * Identify the app with a **User-Agent** including a contact (website or e-mail). Kajo uses
    `MET_USER_AGENT` or `KajoAurora/<version> <your-site-host>`. **Set `MET_USER_AGENT` with
    your own contact before launch.**
  * Max 4 decimals in coordinates (Kajo rounds to 0.05° server-side).
  * Total traffic < 20 requests/second; do not repeat identical requests more often than
    every 30 minutes for the Nordic region (Kajo caches 30 min per rounded point).
  * Browser apps should call through a backend proxy (Kajo's Worker does).
  * Do not use the name "Yr" or its logo.
* **Licence:** NLOD 2.0 and CC BY 4.0. Attribution: "Data from MET Norway".
* Hourly values are used only where hourly steps exist (~2.5 days); later 6-hourly steps are
  not interpolated for cloud.

## Open-Meteo

* **Endpoints:** `api.open-meteo.com/v1/forecast` (free) or `customer-api.open-meteo.com`
  with `&apikey=` (commercial); `geocoding-api.open-meteo.com/v1/search`.
* **Models requested:** `metno_seamless` (MET Nordic 1 km, total cloud only), `ecmwf_ifs025`,
  `icon_seamless`. Variables are returned with a model suffix (e.g.
  `cloud_cover_ecmwf_ifs025`) — verified live.
* **Regional grid:** one multi-location request for ~87 places, 3 variables (total cloud,
  gusts, snowfall), 2 models, 30 h, cached 60 min ⇒ ~24 requests/day. How Open-Meteo counts multiple locations is not
  documented; **assumption:** each location counts as one call ⇒ ~2 100 calls/day for the
  grid. Point forecasts: one call per rounded location per 30 min.
* **Terms:** free use is **non-commercial** (as defined by Creative Commons: no
  subscriptions, no advertising, not a commercial product). Free limits: < 10 000 calls/day,
  5 000/hour, 600/minute; 300 000/month. Monetising Kajo (ads, subscriptions, affiliate
  tours) requires either `OPEN_METEO_API_KEY` (paid plan) or `OPEN_METEO_ENABLED=false`.
  With Open-Meteo disabled, Kajo still works with MET Norway + FMI (single regional model,
  so cloud confidence is capped at *medium*; the cloud map and cloud-gap finder are
  unavailable and say so).
* **Licence:** data CC BY 4.0; attribution "Weather data by Open-Meteo.com" with a link,
  next to where the data are displayed. Upstream model licences: MET Norway, ECMWF and DWD
  are CC BY 4.0.
* **Paid plans** (secondary sources, *confirm on open-meteo.com/en/pricing*): API Standard
  ≈ €29/month for 1 M calls, API Professional ≈ €99/month for 5 M calls; Enterprise on
  request. Standard excludes historical/ensemble/previous-runs APIs.

## GeoNames gazetteer

`src/data/places-fi.json` (152 Finnish towns and aurora destinations) was generated with
`scripts/build-gazetteer.mjs` from the Open-Meteo geocoding API, which is based on
GeoNames (CC BY 4.0). Four ambiguous names were corrected manually and four places added
(recorded in the script). Attribution: "Location data based on GeoNames
(https://www.geonames.org), CC BY 4.0".

## Basemap — OpenFreeMap

* Vector tiles `https://tiles.openfreemap.org/planet` (OpenMapTiles schema) and glyphs
  `https://tiles.openfreemap.org/fonts/...`. No API key, no registration, no usage cap
  advertised; provided as-is and may change. Kajo uses its own minimal dark style
  (`src/client/features/map/style.ts`).
* Attribution (shown in the map): "OpenFreeMap © OpenMapTiles Data from OpenStreetMap".
  OpenStreetMap data © OpenStreetMap contributors, ODbL 1.0.
* The service worker caches at most 400 tiles locally (stale-while-revalidate).
* If OpenFreeMap becomes unavailable, switch the style URL to another provider (e.g.
  MapTiler or Stadia Maps, which require keys and have their own commercial terms).

## Software dependencies shipped to users

| Package | Licence |
|---|---|
| react, react-dom | MIT |
| @tanstack/react-query | MIT |
| astronomy-engine | MIT |
| maplibre-gl | BSD-3-Clause |
| zod (Worker only) | MIT |
| Instrument Serif, Hanken Grotesk, JetBrains Mono (via @fontsource) | SIL Open Font License 1.1 |

Fonts are self-hosted (no requests to Google Fonts). The full dependency tree is
predominantly MIT/ISC/BSD/Apache-2.0; one LGPL-3.0 package (libvips via `sharp`, pulled in
by Wrangler/Miniflare) is a **development tool only** and is not deployed.

## Kajo's own code

MIT licence (`LICENSE`). Data obtained from the providers above keep their own licences;
attribution is displayed in the app footer, map, weather page and Science page.

## Privacy-relevant data flows

| Data | Leaves the device? | Goes to |
|---|---|---|
| Exact GPS position | No — rounded on device to 0.01° | — |
| Rounded position (~1 km) | Yes | Kajo Worker only |
| Further-rounded position (0.05°, ~5 km) | Yes | MET Norway, Open-Meteo, FMI (from our server; your IP is not forwarded) |
| Typed online search text | Only if you press "Search online" | Open-Meteo geocoding via our server |
| Sighting report | Only if you opt in and the feature is enabled | Kajo D1 database (no IP, ~10 km cell) |
| Preferences, favourites, history | No | localStorage |
