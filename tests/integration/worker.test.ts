import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
import worker from '../../src/worker/index.ts';
import { clearMemoryCache } from '../../src/worker/cache.ts';
import { validateReport } from '../../src/worker/reports.ts';
import type { SpaceWeatherResponse, WeatherResponse, OvationResponse, CloudGridResponse } from '../../src/shared/api.ts';

const fixture = (name: string) => gunzipSync(readFileSync(join(FIXTURES, name))).toString('utf8');

const env = {
  ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher,
  OPEN_METEO_ENABLED: 'true',
  APP_VERSION: 'test',
};
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

/** Route upstream URLs to recorded fixtures; `failing` hosts return 503. */
function mockUpstream(failing: string[] = []) {
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    const ua = new Headers(init?.headers).get('User-Agent');
    if (failing.some((f) => url.includes(f))) return new Response('down', { status: 503 });
    const body = (name: string, type = 'application/json') => new Response(fixture(name), { headers: { 'Content-Type': type } });
    if (url.includes('ovation_aurora_latest')) return body('noaa-ovation.json.gz');
    if (url.includes('rtsw_mag_1m')) return body('noaa-rtsw-mag.json.gz');
    if (url.includes('rtsw_wind_1m')) return body('noaa-rtsw-wind.json.gz');
    if (url.includes('k-index-forecast')) return body('noaa-kp-forecast.json.gz');
    if (url.includes('planetary_k_index_1m')) return body('noaa-kp-1m.json.gz');
    if (url.includes('alerts.json')) return body('noaa-alerts.json.gz');
    if (url.includes('magnetometer')) return body('fmi-magnetometer.xml.gz', 'text/xml');
    if (url.includes('observations::weather')) return body('fmi-observations.xml.gz', 'text/xml');
    if (url.includes('api.met.no')) {
      if (!ua) return new Response('forbidden', { status: 403 });
      return body('metno-complete.json.gz');
    }
    if (url.includes('open-meteo.com') && (new URL(url).searchParams.get('latitude') ?? '').includes(',')) {
      // Expand the 3-point fixture to as many points as requested.
      const n = decodeURIComponent(new URL(url).searchParams.get('latitude') ?? '').split(',').length;
      const pts = JSON.parse(fixture('openmeteo-grid.json.gz')) as unknown[];
      return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => pts[i % pts.length])), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('open-meteo.com')) return body('openmeteo-point.json.gz');
    return new Response('not mocked', { status: 404 });
  });
  return seen;
}

const get = (path: string) => worker.fetch(new Request(`https://kajo.test${path}`), env as never, ctx);

describe('Worker API', () => {
  beforeEach(() => clearMemoryCache());
  afterEach(() => vi.unstubAllGlobals());

  it('serves normalised space weather', async () => {
    mockUpstream();
    const res = await get('/api/space-weather');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const body = (await res.json()) as SpaceWeatherResponse;
    expect(body.solarWind?.samples.length).toBeGreaterThan(10);
    expect(body.kp?.blocks.length).toBeGreaterThan(10);
    expect(body.magnetometers?.stations.length).toBeGreaterThan(5);
  });

  it('reports a failed provider as unavailable without failing the response (Scenario F)', async () => {
    mockUpstream(['rtsw_']);
    const body = (await (await get('/api/space-weather')).json()) as SpaceWeatherResponse;
    expect(body.solarWind).toBeNull();
    expect(body.statuses.find((s) => s.id === 'noaa-rtsw')?.state).toBe('unavailable');
    expect(body.kp).not.toBeNull();
  });

  it('serves a compact OVATION grid', async () => {
    mockUpstream();
    const body = (await (await get('/api/ovation')).json()) as OvationResponse;
    expect(body.ovation?.values.length).toBe(61 * 360);
  });

  it('rounds coordinates before calling providers and sends an identifying User-Agent to MET Norway', async () => {
    const seen = mockUpstream();
    const res = await get('/api/weather?lat=61.49783&lon=23.76102');
    const body = (await res.json()) as WeatherResponse;
    expect(body.location).toEqual({ lat: 61.5, lon: 23.75 });
    expect(seen.every((u) => !u.includes('61.497') && !u.includes('23.761'))).toBe(true);
    expect(body.weather.models.find((m) => m.id === 'metno-locationforecast')).toBeTruthy();
    expect(body.weather.models.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps serving MET Norway when Open-Meteo fails (Scenario E, partial)', async () => {
    mockUpstream(['open-meteo.com']);
    const body = (await (await get('/api/weather?lat=61.5&lon=23.76')).json()) as WeatherResponse;
    expect(body.weather.models.map((m) => m.id)).toEqual(['metno-locationforecast']);
    expect(body.weather.statuses.filter((s) => s.provider === 'Open-Meteo').every((s) => s.state === 'unavailable')).toBe(true);
  });

  it('marks a total weather outage as not cacheable', async () => {
    mockUpstream(['api.met.no', 'open-meteo.com', 'opendata.fmi.fi']);
    const res = await get('/api/weather?lat=61.5&lon=23.76');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('validates the geocode country parameter', async () => {
    mockUpstream();
    expect((await get('/api/geocode?q=Inari&country=FINLAND')).status).toBe(400);
  });

  it('validates input', async () => {
    mockUpstream();
    expect((await get('/api/weather?lat=abc&lon=1')).status).toBe(400);
    expect((await get('/api/weather?lat=10&lon=10')).status).toBe(422);
    expect((await get('/api/nope')).status).toBe(404);
  });

  it('builds the regional cloud grid', async () => {
    mockUpstream();
    const body = (await (await get('/api/cloud-grid?region=fi')).json()) as CloudGridResponse;
    expect(body.grid).not.toBeNull();
    expect(body.grid!.models).toHaveLength(2);
    expect(body.grid!.models[0]!.cloudTotal).toHaveLength(body.grid!.places.length);
  });

  it('disables optional reports cleanly without a database', async () => {
    mockUpstream();
    const res = await worker.fetch(
      new Request('https://kajo.test/api/reports', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }),
      env as never,
      ctx,
    );
    expect(res.status).toBe(501);
    const list = (await (await get('/api/reports')).json()) as { enabled: boolean };
    expect(list.enabled).toBe(false);
  });

  it('passes non-API paths to static assets', async () => {
    mockUpstream();
    const res = await get('/forecast');
    expect(res.headers.get('Content-Type')).toMatch(/html/);
  });
});

describe('POST /api/reports hardening (P1-20)', () => {
  const inserted: unknown[][] = [];
  const db = {
    prepare: () => ({ bind: (...args: unknown[]) => ({ run: async () => { inserted.push(args); return {}; } }) }),
  };
  const envWithDb = { ...env, REPORTS_ENABLED: 'true', DB: db };
  const post = (body: BodyInit, headers: Record<string, string>) =>
    worker.fetch(new Request('https://kajo.test/api/reports', { method: 'POST', body, headers, duplex: 'half' } as RequestInit), envWithDb as never, ctx);
  const valid = JSON.stringify({ observedAt: new Date().toISOString(), saw: true, visibility: 'naked-eye', intensity: 3 });

  it('rejects non-JSON content types (no cross-site simple posts)', async () => {
    expect((await post(valid, { 'Content-Type': 'text/plain' })).status).toBe(415);
  });
  it('rejects cross-origin submissions', async () => {
    expect((await post(valid, { 'Content-Type': 'application/json', Origin: 'https://evil.example' })).status).toBe(403);
  });
  it('rejects oversized bodies even without a Content-Length header', async () => {
    const big = JSON.stringify({ observedAt: new Date().toISOString(), saw: true, visibility: 'naked-eye', pad: 'x'.repeat(5000) });
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    expect((await post(stream, { 'Content-Type': 'application/json' })).status).toBe(413);
  });
  it('stores a valid report', async () => {
    const res = await post(valid, { 'Content-Type': 'application/json', Origin: 'https://kajo.test' });
    expect(res.status).toBe(201);
    expect(inserted.length).toBeGreaterThan(0);
  });
});

describe('sighting report validation (privacy)', () => {
  const now = new Date('2026-12-10T20:00:00Z');
  it('rounds locations to a 0.1° cell and rejects inconsistent reports', () => {
    const ok = validateReport({ observedAt: '2026-12-10T19:30:00Z', saw: true, visibility: 'naked-eye', intensity: 3, lat: 61.49783, lon: 23.76102 }, now);
    expect('row' in ok && ok.row.lat).toBe(61.5);
    expect('row' in ok && ok.row.lon).toBe(23.8);
    expect('error' in validateReport({ observedAt: '2026-12-10T19:30:00Z', saw: true, visibility: 'none' }, now)).toBe(true);
    expect('error' in validateReport({ observedAt: '2026-12-01T19:30:00Z', saw: false, visibility: 'none' }, now)).toBe(true);
    expect('error' in validateReport({ observedAt: '2026-12-10T19:30:00Z', saw: false, visibility: 'none', intensity: 3 }, now)).toBe(true);
    expect('error' in validateReport({ observedAt: '2026-12-10T19:30:00Z', saw: true, visibility: 'naked-eye', lat: 61.5 }, now)).toBe(true);
  });
});
