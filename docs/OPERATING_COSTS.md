# Operating cost estimate

Prepared 27 November 2026. **Verified** figures come from provider documentation read on
that date. **Estimates** are Kajo's own modelling and depend on the assumptions listed.

## Verified provider pricing and limits

| Provider | Free tier | Paid |
|---|---|---|
| Cloudflare Workers | 100 000 Worker requests/day; static-asset requests free and unlimited; 10 ms CPU/request; 5 cron triggers | Workers Paid: US$5/month minimum incl. 10 M requests + 30 M CPU-ms/month; then $0.30/M requests, $0.02/M CPU-ms |
| Cloudflare D1 | 5 M rows read/day, 100 000 rows written/day, 5 GB | Paid plan: 25 bn reads/month, 50 M writes/month, 5 GB included |
| NOAA SWPC | Free (public domain) | — |
| FMI open data | Free; 1 000 req/5 min, 50 000/day (observed headers) | — |
| MET Norway | Free; ≤ 20 req/s total; caching rules | — |
| Open-Meteo | Free **non-commercial**: < 10 000 calls/day, 5 000/h, 600/min, 300 000/month | Standard ≈ €29/month (1 M calls), Professional ≈ €99/month (5 M) — *secondary sources; confirm on open-meteo.com/en/pricing* |
| OpenFreeMap | Free, no key, as-is | — |
| Domain | — | ≈ €10–15/year (registrar-dependent; estimate) |

## Traffic model (assumptions)

* A visit = 1 page load + ~1 refresh cycle while open: space-weather (1 req/min while open),
  OVATION (1 per 2 min), weather (1 per 15 min), cloud grid (1 per 30 min) → **assume ~12
  Worker API requests per visit** (average visit 8 minutes). Static files do not count
  towards Worker limits.
* Users visit ~1.5 times per day on aurora-season evenings (October–March).
* Upstream calls are bounded by cache keys, not by users: NOAA/FMI ≈ constant; weather
  ≈ number of distinct 0.05° cells × 2 per hour; grid 24/day.

## Scenarios (estimates)

| | Launch (≈ 20 users/day) | A few hundred (300/day) | Several thousand (5 000/day) | Tens of thousands (30 000/day) |
|---|---|---|---|---|
| Worker requests/day | ~400 | ~5 400 | ~90 000 | ~540 000 |
| Cloudflare plan | Free | Free | Free (near limit on peak nights) | **Paid** (~16 M req/month) |
| Cloudflare cost | €0 | €0 | €0 (or $5 for headroom) | ≈ $5 + ~$2 overage ≈ **$7/month** |
| Distinct weather cells/day | ~15 | ~150 | ~800 | ~2 000 |
| Open-Meteo calls/day (grid ~2 100 + points) | ~2 800 | ~9 300 ⚠️ | ~40 000 ❌ | ~100 000 ❌ |
| Open-Meteo plan | Free (if non-commercial) | Free limit reached on busy nights → reduce grid or pay | Standard (~1.2 M/month) | Professional (~3 M/month) |
| Open-Meteo cost | €0 | €0–29 | ≈ €29–99 | ≈ €99 |
| MET Norway | free (≤ 2 000 req/day, fine) | free | free (~40/min peak) | free (well under 20 req/s) |
| FMI | free (~2 000 req/day) | free | free | free (cached; ≤ 50 000/day) |
| **Total / month** | **€0** | **€0–29** | **≈ €30–100** | **≈ €105–110** |

Notes:

* The Open-Meteo grid assumption (each of the 87 locations counts as one call) dominates the
  free-tier budget. Mitigations: refresh the grid every 2 h (halves it), reduce grid places
  to ~50, or disable Open-Meteo (`OPEN_METEO_ENABLED=false`) and run on MET Norway + FMI.
* If Kajo is monetised in **any** way (ads, subscriptions, sponsored tours), Open-Meteo's
  free tier no longer applies regardless of volume: budget the Standard plan from day one or
  disable it.
* CPU: Kajo's Worker requests are ~1–4 ms typical; cache misses parsing OVATION reach ~3–5 ms.
  Free-plan CPU should not be the binding limit, but monitor *Exceeded CPU* errors in
  Observability on storm nights.
* Storm nights can bring 10–50× normal traffic. Edge caching keeps upstream load flat; Worker
  request counts scale with visitors, so a viral storm on the free plan could hit the
  100 000/day cap (requests then fail with error 1027). Switching to Workers Paid
  ($5/month) removes the daily cap.
* D1 (optional): reports and the archive are a few thousand writes/day at most — free.
