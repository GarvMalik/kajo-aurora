# Deploying Kajo — step by step

**Recommended host: Cloudflare Workers (with static assets).** One free service hosts the
web app and the small API, runs the scheduled archive job, and allows commercial use on the
free plan.

Why Cloudflare and not the alternatives (checked 2026-11-27):

* **Cloudflare Workers Free:** 100 000 API requests/day; requests for static files are free
  and unlimited; cron triggers included; 10 ms CPU per request (Kajo's API is designed for
  this: fast parsers, rounded cache keys, the forecast engine runs in the browser).
* Vercel and Netlify would also work for the static part, but they need a different
  serverless setup and have tighter or commercial-use-restricted free tiers.

**Costs you might meet** (none are required):

| Item | When | Cost |
|---|---|---|
| Cloudflare Workers Free | Always | €0 |
| Custom domain | Optional | ~€10–15/year from any registrar (e.g. Cloudflare Registrar at cost) |
| Workers Paid | Only above 100 000 API requests/day, or if CPU limits are hit | US$5/month minimum (10 M requests, 30 M CPU-ms included) |
| Open-Meteo commercial key | Only if the site makes money (ads, subscriptions, paid tours) | ≈ €29/month (confirm on open-meteo.com/en/pricing) |

Accounts you need: **GitHub** (free) and **Cloudflare** (free). No credit card is needed for
the free plans.

---

## 1. Install the software

1. **Node.js 22 LTS or newer** (20.19+ works): download from <https://nodejs.org/en/download>
   and install. On a Mac you can also use Homebrew: `brew install node`.
2. **Git:** <https://git-scm.com/downloads> (macOS: comes with Xcode Command Line Tools —
   run `xcode-select --install` if `git` is missing).
3. Optional but handy: **GitHub CLI** <https://cli.github.com/>.

Check in a terminal:

```bash
node --version
```

```bash
git --version
```

## 2. Open the project

```bash
cd ~/Documents/GitHub/Aurora
```

```bash
npm install
```

## 3. Run it locally

```bash
npm run dev
```

Open <http://localhost:5173>. The dev server runs the real Worker API locally (in Cloudflare's
`workerd` runtime) and fetches live data from NOAA, FMI, MET Norway and Open-Meteo.

Quality checks (all must pass before deploying):

```bash
npm run check
```

That runs lint, type checks, unit/integration tests and a production build. End-to-end tests
use your installed Google Chrome and start the dev server on port 5173 (or reuse it if it is
already running):

```bash
npm run test:e2e
```

Local configuration lives in `.dev.vars` (copy `.env.example`). It is git-ignored.

## 4. Create a GitHub repository

1. Go to <https://github.com/new>. Name it e.g. `kajo-aurora`. Choose Public or Private.
   **Do not** add a README, .gitignore or licence (the project already has them).
2. In your terminal, from the project folder:

```bash
git add .
```

```bash
git commit -m "Kajo: initial version"
```

```bash
git branch -M main
```

```bash
git remote add origin https://github.com/YOUR-USERNAME/kajo-aurora.git
```

```bash
git push -u origin main
```

(With GitHub CLI instead: `gh repo create kajo-aurora --private --source . --push`.)

## 5. Create a Cloudflare account

Sign up at <https://dash.cloudflare.com/sign-up> and verify your e-mail. The Free plan is
selected by default.

## 6. Set your MET Norway contact (required by their terms)

MET Norway requires every application to identify itself with a contact. Edit
`wrangler.jsonc` and set, for example:

```jsonc
"MET_USER_AGENT": "KajoAurora/1.0 https://aurora.example.fi/privacy",
```

Use your own site address or an e-mail address. Commit and push the change.

Also decide on Open-Meteo: if the site will earn money in any way, either set
`"OPEN_METEO_ENABLED": "false"` or buy a key and add it as a secret (step 8).

## 7. Connect the repository to Cloudflare (automatic deploys)

1. In the Cloudflare dashboard open **Workers & Pages** → **Create** → **Import a
   repository** (Workers Builds).
2. Connect GitHub and grant access to the `kajo-aurora` repository.
3. Settings:
   * **Project name:** `kajo-aurora` (must match `"name"` in `wrangler.jsonc`)
   * **Build command:** `npm run build`
   * **Deploy command:** `npx wrangler deploy`
   * Root directory: `/` (default)
4. Click **Deploy**. The first build takes a couple of minutes. Your site appears at
   `https://kajo-aurora.<your-subdomain>.workers.dev`.

**Alternative — deploy from your computer** (no Git integration):

```bash
npx wrangler login
```

```bash
npm run deploy
```

## 8. Configure environment variables and secrets

Plain settings live in `wrangler.jsonc` under `"vars"` (committed with the code):

| Variable | Default | Meaning |
|---|---|---|
| `MET_USER_AGENT` | `""` → `KajoAurora/<version> (+https://<host>)` | Your app name + contact for MET Norway. Required for the validation archive; `/api/health` reports `metnoContactConfigured` |
| `OPEN_METEO_ENABLED` | `"true"` | `"false"` for commercial use without a key |
| `REPORTS_ENABLED` | `"false"` | Community sighting reports (needs D1, step 12) |
| `ARCHIVE_ENABLED` | `"false"` | Validation archive cron (needs D1, step 12) |
| `APP_VERSION` | `"1.0.0"` | Shown in /api/health |

Secrets (never put them in files):

```bash
npx wrangler secret put OPEN_METEO_API_KEY
```

or in the dashboard: your Worker → **Settings** → **Variables and Secrets** → **Add** →
type *Secret*. Note: plain variables set only in the dashboard are replaced by the values in
`wrangler.jsonc` on the next deploy — keep plain variables in the file, secrets in the
dashboard/CLI.

## 9. Deploy

Every push to `main` now builds and deploys automatically. You can watch builds under your
Worker → **Deployments**.

## 10. Optional: custom domain

1. Add your domain to Cloudflare (**Websites** → **Add a domain**) and change the
   nameservers at your registrar as instructed — or buy one in **Domain Registration**.
2. Your Worker → **Settings** → **Domains & Routes** → **Add** → **Custom domain** →
   e.g. `aurora.example.fi`.
3. HTTPS certificates are issued automatically. On a custom domain the Worker's edge cache
   (Cache API) is also fully active.

## 11. Verify production

1. Open the site; choose a place; check that Tonight shows a headline, the three
   dimensions, confidence and data-source chips with recent times.
2. API health:

```bash
curl https://YOUR-SITE/api/health
```

3. Live smoke test from your computer (fetches every endpoint and builds outlooks for five
   places from real data):

```bash
KAJO_BASE_URL=https://YOUR-SITE npm run test:live
```

4. Security headers:

```bash
curl -sI https://YOUR-SITE/ | grep -iE "content-security|x-frame|permissions-policy|strict-transport"
```

5. PWA: in Chrome open the site → address bar install icon → install. Turn on airplane mode
   and reopen: the app shell loads and shows *"You are offline … not a live forecast"*.
6. Logs: your Worker → **Observability** (enabled in `wrangler.jsonc`).

## 12. Optional: community reports and the validation archive (Cloudflare D1, free)

```bash
npx wrangler d1 create kajo
```

Copy the printed `database_id`, then in `wrangler.jsonc` uncomment the `d1_databases`
block and paste the id. Create the tables:

```bash
npx wrangler d1 migrations apply kajo --remote
```

Set `"REPORTS_ENABLED": "true"` and/or `"ARCHIVE_ENABLED": "true"`, commit and push. Update
the privacy policy page if you change what is stored.

## 13. Updating later

```bash
git pull
```

Make your change, then:

```bash
npm run check
```

```bash
git commit -am "Describe the change"
```

```bash
git push
```

Cloudflare rebuilds and deploys. To roll back, open your Worker → **Deployments** → choose an
earlier version → **Rollback**.

Official documentation: Workers <https://developers.cloudflare.com/workers/>, Workers
Builds <https://developers.cloudflare.com/workers/ci-cd/builds/>, custom domains
<https://developers.cloudflare.com/workers/configuration/routing/custom-domains/>, D1
<https://developers.cloudflare.com/d1/>, Wrangler
<https://developers.cloudflare.com/workers/wrangler/>.
