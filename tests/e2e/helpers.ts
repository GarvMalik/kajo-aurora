import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (f: string) => readFileSync(join(DIR, f), 'utf8');
export const RECORDED_AT = new Date(read('RECORDED_AT.txt').trim());

export interface MockOptions {
  failWeather?: boolean;
  failSpaceWeather?: boolean;
  offlineHeader?: boolean;
}

/** Serve /api/* from fixtures, freeze the clock, and pre-select a place (skip onboarding). */
export async function setup(page: Page, opts: MockOptions & { placeId?: string } = {}) {
  await page.clock.setFixedTime(new Date(RECORDED_AT.getTime() + 2 * 60_000));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.offlineHeader) headers['X-Kajo-Offline'] = '1';
    const ok = (body: string) => route.fulfill({ status: 200, headers, body });
    switch (url.pathname) {
      case '/api/space-weather':
        return opts.failSpaceWeather ? route.fulfill({ status: 502, body: '{"error":true,"message":"upstream"}' }) : ok(read('space-weather.json'));
      case '/api/ovation':
        return opts.failSpaceWeather ? route.fulfill({ status: 502, body: '{}' }) : ok(read('ovation.json'));
      case '/api/weather': {
        if (opts.failWeather) return route.fulfill({ status: 503, headers, body: '{"error":true,"message":"Weather providers unavailable"}' });
        const lat = Number(url.searchParams.get('lat'));
        return ok(read(lat > 66 ? 'weather-inari.json' : 'weather-tampere.json'));
      }
      case '/api/cloud-grid':
        return ok(read('cloud-grid.json'));
      case '/api/reports':
        return ok(read('reports.json'));
      case '/api/health':
        return ok('{"ok":true}');
      case '/api/geocode':
        return ok('{"results":[],"source":"test"}');
      default:
        return route.fulfill({ status: 404, body: '{}' });
    }
  });
  const placeId = opts.placeId ?? 'fi-tampere';
  await page.addInitScript((id) => {
    const places: Record<string, unknown> = {
      'fi-tampere': { id: 'fi-tampere', name: 'Tampere', admin1: 'Pirkanmaa', country: 'FI', lat: 61.4991, lon: 23.7871, timezone: 'Europe/Helsinki', kind: 'city' },
      'fi-inari': { id: 'fi-inari', name: 'Inari', admin1: 'Lapland', country: 'FI', lat: 68.906, lon: 27.0288, timezone: 'Europe/Helsinki', kind: 'town' },
    };
    if (!localStorage.getItem('kajo.preferences.v1')) {
      localStorage.setItem('kajo.preferences.v1', JSON.stringify({ activePlace: places[id], onboarded: true }));
    }
  }, placeId);
}
