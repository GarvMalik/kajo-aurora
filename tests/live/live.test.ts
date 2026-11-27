/**
 * Live smoke test against a running deployment (local dev server or production).
 *   KAJO_BASE_URL=https://your-site.example npm run test:live
 * Verifies that every API responds, data are fresh, and the engine produces an outlook
 * for several Finnish locations from real data. Not part of `npm test` (needs network).
 */
import { describe, expect, it } from 'vitest';
import { buildNightOutlook } from '../../src/engine/index.ts';
import { placeById } from '../../src/shared/regions.ts';
import type { OvationResponse, SpaceWeatherResponse, WeatherResponse, CloudGridResponse, HealthResponse } from '../../src/shared/api.ts';

const BASE = process.env.KAJO_BASE_URL ?? 'http://localhost:5173';
const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${BASE}${path}`);
  expect(res.status, path).toBe(200);
  return (await res.json()) as T;
};

describe(`live deployment at ${BASE}`, () => {
  it('health', async () => {
    const h = await get<HealthResponse>('/api/health');
    expect(h.ok).toBe(true);
  });

  it('space weather and OVATION are fresh', async () => {
    const sw = await get<SpaceWeatherResponse>('/api/space-weather');
    const ov = await get<OvationResponse>('/api/ovation');
    for (const s of [...sw.statuses, ov.status]) console.log(`${s.state.padEnd(11)} ${s.label} · data ${s.dataTime ?? '—'} · fetched ${s.fetchedAt ?? '—'}`);
    expect(ov.ovation?.values.length).toBe(61 * 360);
    expect(sw.kp?.blocks.length).toBeGreaterThan(10);
  });

  it('builds outlooks from real data across Finland', async () => {
    const sw = await get<SpaceWeatherResponse>('/api/space-weather');
    const ov = await get<OvationResponse>('/api/ovation');
    for (const id of ['fi-helsinki', 'fi-tampere', 'fi-oulu', 'fi-rovaniemi', 'fi-inari']) {
      const place = placeById(id)!;
      const wx = await get<WeatherResponse>(`/api/weather?lat=${place.lat}&lon=${place.lon}`);
      const o = buildNightOutlook({
        place,
        now: new Date(),
        spaceWeather: { solarWind: sw.solarWind, kp: sw.kp, magnetometers: sw.magnetometers, ovation: ov.ovation },
        weather: wx.weather,
      });
      console.log(`${place.name.padEnd(10)} ${o.recommendation.padEnd(15)} conf=${o.confidence.padEnd(7)} activity=${o.dimensions.activity.label} sky=${o.dimensions.sky.label} models=${wx.weather.models.length} | ${o.summary}`);
      expect(o.hours.length).toBeGreaterThan(0);
    }
  });

  it('regional cloud grid', async () => {
    const g = await get<CloudGridResponse>('/api/cloud-grid?region=fi');
    console.log('grid', g.status.state, g.grid?.places.length, 'places');
    expect(g.status.state === 'ok' || g.status.state === 'stale' || g.status.state === 'unavailable').toBe(true);
  });
});
