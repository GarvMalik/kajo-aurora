/* global caches, document */
/** Verifies the production PWA in Chrome: service worker, precache, map, honest offline mode.
 *   npm run build && npx vite preview --port 4173   (in another terminal)
 *   node scripts/check-pwa.mjs [http://localhost:4173]
 */
import { chromium } from '@playwright/test';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${BASE}/map`);
await page.waitForTimeout(9000);
const info = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  const keys = await caches.keys();
  const shell = keys.find((k) => k.startsWith('kajo-shell'));
  const n = shell ? (await (await caches.open(shell)).keys()).length : 0;
  const m = document.querySelector('.maplibregl-canvas');
  return { sw: reg?.active?.state ?? reg?.installing?.state ?? null, keys, shellEntries: n, canvas: !!m };
});
console.log(JSON.stringify(info));
// Offline: reload with network disabled -> app shell + cached API flagged offline
await page.goto(`${BASE}/`);
await page.waitForTimeout(6000);
await ctx.setOffline(true);
await page.reload();
await page.waitForTimeout(4000);
const offline = await page.evaluate(() => ({ banner: document.querySelector('.offline-banner')?.textContent ?? null, hero: document.querySelector('.hero__title')?.textContent ?? null }));
console.log(JSON.stringify(offline));
await page.screenshot({ path: 'test-results/offline.png' });
console.log('console errors:', errors.length ? errors.map((e) => e.slice(0, 200)) : 'none');
await browser.close();
