/**
 * Regression tests for defects found in the CTO audit (November 2026).
 * Each block names the audit item it guards.
 */
import { describe, expect, it } from 'vitest';
import {
  buildNightOutlook,
  computeNight,
  fitIsotonic,
  findCloudGaps,
  formatHM,
  assertNoLeakage,
  LeakageError,
  newellCoupling,
  type CloudGrid,
} from '../../src/engine/index.ts';
import { publicErrorMessage, redact, UpstreamError } from '../../src/providers/http.ts';
import { parseMagnetometers } from '../../src/providers/fmi/fmi.ts';
import { mergeSolarWind, parseKp } from '../../src/providers/noaa/swpc.ts';
import { PLACES, WINTER_NOW, band, kpData, magnetometers, ovationGrid, place, solarWind, spaceWeather, weather } from './helpers.ts';

describe('P1-18 Lapland winter: twilight after midnight', () => {
  // 03:00 local in Rovaniemi on 10 Dec: the previous sunset was yesterday afternoon.
  const now = new Date('2026-12-10T01:00:00Z');
  const n = computeNight(PLACES.rovaniemi, now);
  it('finds the coming sunrise and dawn after now', () => {
    expect(n.sunrise).not.toBeNull();
    expect(Date.parse(n.sunrise!)).toBeGreaterThan(now.getTime());
    expect(Date.parse(n.nauticalDawn!)).toBeGreaterThan(now.getTime());
    expect(Date.parse(n.nauticalDawn!)).toBeLessThan(Date.parse(n.sunrise!));
  });
  it("reports this night's dusk (yesterday afternoon), not tomorrow's", () => {
    expect(n.sunset).not.toBeNull();
    expect(Date.parse(n.sunset!)).toBeLessThan(now.getTime());
    expect(formatHM(n.sunset!, 'Europe/Helsinki')).toMatch(/^13:/);
    expect(Date.parse(n.nauticalDusk!)).toBeLessThan(now.getTime());
  });
  it('limits a polar-night window to about a day', () => {
    const utsjoki = { lat: 69.9079, lon: 27.0278 };
    const pn = computeNight(utsjoki, new Date('2026-12-21T10:00:00Z'));
    expect(Date.parse(pn.windowEnd) - Date.parse(pn.windowStart)).toBeLessThanOrEqual(26 * 3600_000);
  });
});

describe('P1-19 cloud-gap finder', () => {
  const home = place('Home', 61.5, 23.79);
  const near = place('Near', 61.9, 23.0); // ~60 km
  const near2 = place('Near2', 61.95, 23.25);
  const times = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 11, 10, 17 + i)).toISOString());
  const grid = (cloudHome: number, cloudNear: number, secondModel: 'present' | 'missing-near' = 'present'): CloudGrid => ({
    places: [home, near, near2].map((p) => ({ ...p, gridId: p.id })),
    time: times,
    models: [
      { id: 'a', label: 'A', cloudTotal: [times.map(() => cloudHome), times.map(() => cloudNear), times.map(() => cloudNear)], cloudHigh: null },
      {
        id: 'b',
        label: 'B',
        cloudTotal: [
          times.map(() => cloudHome),
          times.map(() => (secondModel === 'present' ? cloudNear : null)),
          times.map(() => (secondModel === 'present' ? cloudNear : null)),
        ],
        cloudHigh: null,
      },
    ],
    fetchedAt: WINTER_NOW.toISOString(),
  });
  const sw = spaceWeather({ ovation: ovationGrid(band(61.5, 40)), kp: kpData(5), solarWind: solarWind() });

  it('keeps supplied home values aligned when leading target hours are missing from the grid', () => {
    // First target hour is not in the grid; supplied home values are per target hour.
    const target = ['2026-12-10T16:00:00.000Z', times[0]!, times[1]!];
    const r = findCloudGaps({
      home,
      grid: grid(95, 10),
      spaceWeather: sw,
      now: WINTER_NOW,
      targetHours: target,
      homeCloudByModel: { a: [0, 95, 95], b: [0, 95, 95] }, // index 0 (missing hour) must be ignored
    });
    expect(r.status).toBe('suggestions');
    expect(r.candidates[0]!.homeCloud).toBe(95);
  });

  it('compares only models present at both ends', () => {
    const r = findCloudGaps({ home, grid: grid(95, 10, 'missing-near'), spaceWeather: sw, now: WINTER_NOW, targetHours: [times[2]!, times[3]!] });
    expect(r.status).toBe('suggestions');
    const c = r.candidates[0]!;
    expect(c.homeCloud).toBe(95);
    expect(c.cloud).toBe(10);
  });

  it('uses the same total-cloud basis at home and at candidates (no one-sided cirrus discount)', () => {
    const r = findCloudGaps({ home, grid: grid(60, 45), spaceWeather: sw, now: WINTER_NOW, targetHours: [times[2]!] });
    // 15-point difference is below the 30-point rule on a like-for-like basis.
    expect(r.status).not.toBe('suggestions');
  });
});

describe('P1-21 isotonic calibration pools tied scores', () => {
  it('gives tied scores one value regardless of order', () => {
    const a = fitIsotonic([
      { p: 0.5, o: 0 },
      { p: 0.5, o: 1 },
    ]);
    const b = fitIsotonic([
      { p: 0.5, o: 1 },
      { p: 0.5, o: 0 },
    ]);
    expect(a(0.5)).toBe(0.5);
    expect(b(0.5)).toBe(0.5);
  });
  it('remains monotone', () => {
    const f = fitIsotonic([
      { p: 0.1, o: 0 },
      { p: 0.2, o: 1 },
      { p: 0.3, o: 0 },
      { p: 0.9, o: 1 },
    ]);
    expect(f(0.1)).toBeLessThanOrEqual(f(0.3));
    expect(f(0.3)).toBeLessThanOrEqual(f(0.9));
  });
});

describe('P1-17 credentials never reach logs or clients', () => {
  it('redacts API keys in URLs and messages', () => {
    const e = new UpstreamError('fetch failed for https://customer-api.open-meteo.com/v1/forecast?latitude=1&apikey=SECRET123', 502, 'https://customer-api.open-meteo.com/v1/forecast?apikey=SECRET123&x=1');
    expect(e.url).not.toContain('SECRET123');
    expect(e.message).not.toContain('SECRET123');
    expect(redact('a?key=abc&token=def')).toBe('a?key=REDACTED&token=REDACTED');
  });
  it('returns a generic public message for unknown errors', () => {
    expect(publicErrorMessage(new TypeError('connect to https://x?apikey=S failed'))).not.toContain('apikey');
  });
});

describe('P2-21 FMI magnetometer parsing', () => {
  const member = (pos: string, time: string, value: string) => `<wfs:member><BsWfs:BsWfsElement><BsWfs:Location><gml:Point><gml:pos>${pos} </gml:pos></gml:Point></BsWfs:Location><BsWfs:Time>${time}</BsWfs:Time><BsWfs:ParameterName>MAGNX_PT1M_AVG</BsWfs:ParameterName><BsWfs:ParameterValue>${value}</BsWfs:ParameterValue></BsWfs:BsWfsElement></wfs:member>`;
  it('ignores empty values instead of reading them as 0 nT', () => {
    const rows = Array.from({ length: 60 }, (_, i) => member('69.75637 27.00678', new Date(Date.UTC(2026, 11, 10, 18, i)).toISOString(), i === 30 ? '' : String(11000 + (i % 3))));
    const data = parseMagnetometers(`<wfs:FeatureCollection>${rows.join('')}</wfs:FeatureCollection>`, WINTER_NOW.toISOString());
    const kev = data.stations.find((s) => s.code === 'KEV')!;
    expect(kev.samples).toBe(59);
    expect(kev.rx).toBe(2); // not ~11000 from a bogus zero
  });
});

describe('P2-28 NOAA feeds tolerate malformed rows', () => {
  it('skips bad time tags in solar wind and Kp', () => {
    const mag = [
      { time_tag: 'garbage', active: true, source: 'SOLAR1', bt: 5, bz_gsm: -3, by_gsm: 1 },
      { time_tag: '2026-12-10T18:59:00', active: true, source: 'SOLAR1', bt: 5, bz_gsm: -3, by_gsm: 1 },
    ];
    const wind = [{ time_tag: '2026-12-10T18:59:00', active: true, source: 'SOLAR1', proton_speed: -9999, proton_density: 4 }];
    const sw = mergeSolarWind(mag as never, wind as never, WINTER_NOW.toISOString());
    expect(sw.samples).toHaveLength(1);
    expect(sw.samples[0]!.speed).toBeNull(); // negative fill value rejected
    const kp = parseKp(
      [
        { time_tag: 'nope', kp: 3, observed: 'observed' },
        { time_tag: '2026-12-10T18:00:00', kp: 2, observed: 'observed' },
      ],
      [
        { time_tag: '2026-12-10T18:58:00', estimated_kp: 2.3 },
        { time_tag: 'bad', estimated_kp: Number.NaN },
      ],
      WINTER_NOW.toISOString(),
    );
    expect(kp.blocks).toHaveLength(1);
    expect(kp.estimatedNow?.kp).toBe(2.3);
  });
  it('returns NaN coupling for invalid speed instead of poisoning means', () => {
    expect(Number.isNaN(newellCoupling(-9999, 1, -5))).toBe(true);
  });
});

describe('P2-27 FMI magnetometers still count when NOAA OVATION is unavailable', () => {
  it('uses the station when OVATION is missing', () => {
    const out = buildNightOutlook({
      place: PLACES.sodankyla,
      now: WINTER_NOW,
      spaceWeather: spaceWeather({
        ovation: null,
        kp: kpData(1),
        solarWind: solarWind(),
        magnetometers: magnetometers(WINTER_NOW, [{ code: 'SOD', lat: 67.37, lon: 26.63, rx: 500, threshold: 280 }]),
      }),
      weather: weather(WINTER_NOW, [
        { id: 'm1', cloud: 5 },
        { id: 'm2', cloud: 5 },
      ]),
    });
    expect(out.current!.activity.basis).toBe('magnetometer');
    expect(['high', 'very-high']).toContain(out.current!.activity.level);
  });
});

describe('P2-30 activity and weather that never overlap', () => {
  it('reports no-data instead of "not favourable"', () => {
    const now = WINTER_NOW;
    const kpOnlyEarly = kpData(3, now);
    kpOnlyEarly.blocks = kpOnlyEarly.blocks.filter((b) => Date.parse(b.time) < now.getTime() - 6 * 3600_000);
    kpOnlyEarly.estimatedNow = null;
    const out = buildNightOutlook({
      place: PLACES.tampere,
      now,
      spaceWeather: spaceWeather({ kp: kpOnlyEarly }),
      weather: weather(now, [{ id: 'm1', cloud: 5 }]),
    });
    expect(out.recommendation).toBe('no-data');
  });
});

describe('P3 leakage guard rejects invalid timestamps', () => {
  it('throws on NaN dates', () => {
    expect(() =>
      assertNoLeakage({
        id: 'x',
        locationId: 'l',
        issuedAt: 'not a date',
        validStart: '2026-12-10T18:00:00Z',
        validEnd: '2026-12-10T19:00:00Z',
        horizonHours: 1,
        activityIndex: 0.5,
        clearFraction: 0.5,
        darkness: 1,
        favourability: 0.25,
        inputs: [],
      }),
    ).toThrow(LeakageError);
  });
});

describe('Round 2 backend cleanups', () => {
  it('shows intentional configuration notices to clients', async () => {
    const { ConfigNotice } = await import('../../src/providers/http.ts');
    expect(publicErrorMessage(new ConfigNotice('Open-Meteo is disabled by configuration.'))).toBe('Open-Meteo is disabled by configuration.');
  });
  it('skips malformed alert rows instead of dropping all alerts', async () => {
    const { parseAlerts } = await import('../../src/providers/noaa/swpc.ts');
    const now = new Date('2026-12-10T19:00:00Z');
    const alerts = parseAlerts(
      [
        { product_id: 'X', issue_datetime: 'garbage', message: 'WATCH: Geomagnetic Storm Category G1 Predicted' },
        { product_id: 'K04W', issue_datetime: '2026-12-10 18:00:00.000', message: 'WARNING: Geomagnetic K-index of 4 expected' },
      ],
      now,
    );
    expect(alerts).toHaveLength(1);
  });
  it('wraps invalid JSON arrays in an UpstreamError', async () => {
    const { parseArrayHead } = await import('../../src/providers/http.ts');
    expect(() => parseArrayHead('[{"a":1},{"b"', true)).toThrow();
  });
});

describe('v5 T1 — morning dawn rollover shows the coming night', () => {
  const kangasala = { lat: 61.531, lon: 24.225 };
  it('rolls over at 08:07 EET on 28 Nov to the evening of the 28th with real darkness', () => {
    const n = computeNight(kangasala, new Date('2026-11-28T06:07:00Z'));
    const startHM = formatHM(n.windowStart, 'Europe/Helsinki');
    const hour = Number(startHM.slice(0, 2));
    expect(hour).toBeGreaterThanOrEqual(14);
    expect(hour).toBeLessThanOrEqual(17);
    expect(n.minSunAltitude).toBeLessThan(-40);
    expect(n.hasUsableDarkness).toBe(true);
    expect(n.darkHours).toBeGreaterThan(10);
  });
  it('stays on the current night at 22:00 local', () => {
    const now = new Date('2026-11-28T20:00:00Z');
    const n = computeNight(kangasala, now);
    expect(Date.parse(n.windowStart)).toBe(now.getTime());
  });
  it('stays on the current night at 05:00 local before nautical dawn', () => {
    const now = new Date('2026-11-28T03:00:00Z');
    const n = computeNight(kangasala, now);
    expect(Date.parse(n.windowStart)).toBe(now.getTime());
    expect(n.hasUsableDarkness).toBe(true);
  });
  it('keeps polar-night behaviour unchanged at Kilpisjärvi on 20 Dec 12:00', () => {
    const kilpisjarvi = { lat: 69.048, lon: 20.797 };
    const n = computeNight(kilpisjarvi, new Date('2026-12-20T10:00:00Z'));
    expect(n.polarNight).toBe(true);
    expect(n.hasUsableDarkness).toBe(true);
    expect(Date.parse(n.windowEnd) - Date.parse(n.windowStart)).toBeLessThanOrEqual(24 * 3600_000);
  });
  it('never shows "Too bright" or the summer viewing-season message on a winter morning', () => {
    const p = place('Near Kangasala', kangasala.lat, kangasala.lon);
    const now = new Date('2026-11-28T06:07:00Z');
    const out = buildNightOutlook({
      place: p,
      now,
      spaceWeather: spaceWeather({ ovation: ovationGrid(band(62, 20)), kp: kpData(3, now), solarWind: solarWind(now) }),
      weather: weather(now, [{ id: 'm1', cloud: 20 }]),
    });
    expect(out.recommendation).not.toBe('too-bright');
    expect(out.summary).not.toMatch(/viewing season/i);
    expect(out.hours.length).toBeGreaterThanOrEqual(12);
  });
});

describe('v5 T2 — NOAA Kp 1-minute reset at 3-hour UTC boundaries', () => {
  it('ignores 0.0 reset rows at 06:00/06:01 UTC and preserves 2.33 from 05:59 UTC', () => {
    const kp = parseKp(
      [
        { time_tag: '2026-11-28 00:00:00', kp: 4.0, observed: 'observed' },
        { time_tag: '2026-11-28 03:00:00', kp: 2.67, observed: 'observed' },
      ],
      [
        { time_tag: '2026-11-28T05:58:00', estimated_kp: 2.1 },
        { time_tag: '2026-11-28T05:59:00', estimated_kp: 2.33 },
        { time_tag: '2026-11-28T06:00:00', estimated_kp: 0.0 },
        { time_tag: '2026-11-28T06:01:00', estimated_kp: 0.0 },
      ],
      '2026-11-28T06:02:00.000Z',
    );
    expect(kp.estimatedNow?.kp).toBeCloseTo(2.33, 2);
    expect(kp.estimatedNow?.kp.toFixed(1)).toBe('2.3');
  });
  it('falls back to latest observed/estimated 3-hour block when 1-minute estimate is > 30 min old', async () => {
    const { currentKp } = await import('../../src/engine/aurora/spaceweather.ts');
    const kp = parseKp(
      [
        { time_tag: '2026-11-28 03:00:00', kp: 2.67, observed: 'observed' },
        { time_tag: '2026-11-28 06:00:00', kp: 1.33, observed: 'predicted' },
      ],
      [{ time_tag: '2026-11-28T05:10:00', estimated_kp: 2.33 }],
      '2026-11-28T06:05:00.000Z',
    );
    const cur = currentKp(kp, new Date('2026-11-28T06:05:00.000Z'));
    expect(cur?.source).toBe('block');
    expect(cur?.kp).toBeCloseTo(2.67, 2);
  });
});

describe('v5 T3 — currentConditions interpolation, nearby FMI observation & unified wind chill', () => {
  it('linearly interpolates temperature and sustained wind at 08:30 between 08:00 and 09:00', async () => {
    const { currentConditions, windChill } = await import('../../src/engine/weather/comfort.ts');
    const base = new Date('2026-11-28T06:00:00.000Z');
    const wx = weather(base, [{ id: 'om-metno_seamless', cloud: 50 }]);
    const m = wx.models[0]!;
    const idx = m.time.indexOf('2026-11-28T06:00:00.000Z');
    m.temperature![idx] = -4.0;
    m.temperature![idx + 1] = -2.0;
    m.windSpeed![idx] = 2.0;
    m.windSpeed![idx + 1] = 4.0;
    m.windGust![idx] = 4.0;
    m.windGust![idx + 1] = 8.0;
    m.windDirection = m.time.map(() => 10);
    m.windDirection[idx] = 350;
    m.windDirection[idx + 1] = 10;
    const cur = currentConditions(wx, null, new Date('2026-11-28T06:30:00.000Z'));
    expect(cur.temperature).toBeCloseTo(-3.0, 1);
    expect(cur.windSpeed).toBeCloseTo(3.0, 1);
    expect(cur.windGust).toBeCloseTo(6.0, 1);
    expect(cur.windDirection).toBe(0);
    expect(cur.feelsLike).toBeCloseTo(windChill(-3.0, 3.0), 1);
    expect(cur.sourceKind).toBe('forecast');
  });

  it('uses a nearby fresh FMI station observation (≤ 15 km, ≤ 40 min) for temperature', async () => {
    const { currentConditions } = await import('../../src/engine/weather/comfort.ts');
    const now = new Date('2026-11-28T06:30:00.000Z');
    const wx = weather(new Date('2026-11-28T06:00:00.000Z'), [{ id: 'metno-locationforecast', cloud: 50 }]);
    const obs = {
      stationName: 'Tampere Härmälä',
      stationId: '101118',
      lat: 61.47,
      lon: 23.75,
      distanceKm: 8.2,
      time: '2026-11-28T06:20:00.000Z',
      cloudOktas: 8,
      visibilityM: 50000,
      temperature: -5.2,
      windSpeed: 2.5,
      windGust: 4.5,
      presentWeather: null,
    };
    const cur = currentConditions(wx, obs, now);
    expect(cur.temperature).toBe(-5.2);
    expect(cur.sourceKind).toBe('observed');
    expect(cur.source).toContain('Tampere Härmälä');
    // Distant (> 15 km) station falls back to interpolated model forecast.
    const far = currentConditions(wx, { ...obs, distanceKm: 25.8 }, now);
    expect(far.sourceKind).toBe('forecast');
  });

  it('parses Open-Meteo windSpeed, windDirection and aligns precipitation to following hour', async () => {
    const { parsePointForecast } = await import('../../src/providers/openmeteo/openmeteo.ts');
    const parsed = parsePointForecast(
      {
        latitude: 61.5,
        longitude: 24.2,
        hourly: {
          time: ['2026-11-28T06:00:00Z', '2026-11-28T07:00:00Z'],
          cloud_cover_metno_seamless: [80, 90],
          temperature_2m_metno_seamless: [-4.3, -4.0],
          wind_speed_10m_metno_seamless: [2.3, 3.1],
          wind_gusts_10m_metno_seamless: [4.7, 5.2],
          wind_direction_10m_metno_seamless: [315, 320],
          precipitation_metno_seamless: [0.0, 0.6],
        },
      },
      '2026-11-28T06:05:00.000Z',
    );
    const m = parsed.series[0]!;
    expect(m.windSpeed).toEqual([2.3, 3.1]);
    expect(m.windDirection).toEqual([315, 320]);
    expect(m.precipitation).toEqual([0.6, null]);
  });
});
