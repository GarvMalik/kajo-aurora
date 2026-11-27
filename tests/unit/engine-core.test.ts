import { describe, expect, it } from 'vitest';
import {
  activityIndex,
  bearingDeg,
  computeNight,
  distanceKm,
  effectiveCloud,
  elevationAngleDeg,
  elevationWeight,
  formatHM,
  geomagnetic,
  GEOMAGNETIC_POLE,
  localAuroraFromKp,
  localAuroraFromOvation,
  magneticLocalTime,
  moonState,
  sunAltitude,
  fastSunAltitude,
  windChill,
  estimateSky,
  summariseSolarWind,
  newellCoupling,
} from '../../src/engine/index.ts';
import { PLACES, WINTER_NOW, band, ovationGrid, solarWind, weather } from './helpers.ts';

describe('geometry', () => {
  it('computes great-circle distances and bearings', () => {
    expect(distanceKm(PLACES.helsinki, PLACES.tampere)).toBeGreaterThan(155);
    expect(distanceKm(PLACES.helsinki, PLACES.tampere)).toBeLessThan(165);
    expect(bearingDeg(PLACES.helsinki, PLACES.rovaniemi)).toBeLessThan(10);
  });
  it('computes the elevation of aurora at 150 km altitude', () => {
    expect(elevationAngleDeg(0, 150)).toBe(90);
    expect(elevationAngleDeg(600, 150)).toBeGreaterThan(10);
    expect(elevationAngleDeg(600, 150)).toBeLessThan(12.5);
    expect(elevationAngleDeg(1400, 150)).toBeLessThan(0);
  });
  it('places the IGRF dipole pole near 80.8°N 72.8°W', () => {
    expect(GEOMAGNETIC_POLE.lat).toBeCloseTo(80.8, 1);
    expect(GEOMAGNETIC_POLE.lon).toBeCloseTo(-72.8, 1);
  });
  it('gives Finnish magnetic latitudes about 2.5–3.5° below geographic', () => {
    const h = geomagnetic(PLACES.helsinki).mlat;
    const i = geomagnetic(PLACES.inari).mlat;
    expect(h).toBeGreaterThan(57);
    expect(h).toBeLessThan(58.5);
    expect(i).toBeGreaterThan(65);
    expect(i).toBeLessThan(66.5);
  });
  it('puts Finnish magnetic midnight around 21–22 UT', () => {
    const mlt = magneticLocalTime(PLACES.sodankyla, new Date('2026-12-10T21:30:00Z'));
    expect(mlt > 22.5 || mlt < 1.5).toBe(true);
  });
});

describe('astronomy (Europe/Helsinki, DST aware)', () => {
  it('matches almanac sunrise/sunset for Helsinki at the winter solstice (±3 min)', () => {
    const n = computeNight(PLACES.helsinki, new Date('2026-12-21T10:00:00Z'));
    // Almanac: sunset 15:13, sunrise 09:25 EET.
    expect(formatHM(n.sunset!, 'Europe/Helsinki')).toMatch(/^15:1[0-6]$/);
    expect(formatHM(n.sunrise!, 'Europe/Helsinki')).toMatch(/^09:2[2-8]$/);
    expect(n.hasAstronomicalDarkness).toBe(true);
  });
  it('knows Helsinki has no astronomical darkness at midsummer', () => {
    const n = computeNight(PLACES.helsinki, new Date('2026-06-21T18:00:00Z'));
    expect(n.hasAstronomicalDarkness).toBe(false);
    expect(n.minSunAltitude).toBeGreaterThan(-7.5);
    expect(n.minSunAltitude).toBeLessThan(-5.5);
  });
  it('detects the midnight sun in Inari and polar night in Utsjoki', () => {
    expect(computeNight(PLACES.inari, new Date('2026-06-21T20:00:00Z')).polarDay).toBe(true);
    const utsjoki = { lat: 69.9079, lon: 27.0278 };
    expect(computeNight(utsjoki, new Date('2026-12-21T10:00:00Z')).polarNight).toBe(true);
  });
  it('handles the DST change in Europe/Helsinki', () => {
    // 29 March 2026: clocks go from 03:00 EET to 04:00 EEST.
    expect(formatHM('2026-03-29T00:30:00Z', 'Europe/Helsinki')).toBe('02:30');
    expect(formatHM('2026-03-29T01:30:00Z', 'Europe/Helsinki')).toBe('04:30');
    expect(formatHM('2026-10-25T00:30:00Z', 'Europe/Helsinki')).toBe('03:30');
    expect(formatHM('2026-10-25T01:30:00Z', 'Europe/Helsinki')).toBe('03:30');
  });
  it('fast solar altitude stays within 1° of astronomy-engine', () => {
    for (const iso of ['2026-12-10T19:00:00Z', '2026-06-21T22:00:00Z', '2026-03-20T05:00:00Z']) {
      const d = new Date(iso);
      expect(Math.abs(fastSunAltitude(PLACES.oulu, d) - sunAltitude(PLACES.oulu, d))).toBeLessThan(1);
    }
  });
  it('reports moon illumination in [0,1]', () => {
    const m = moonState(PLACES.tampere, WINTER_NOW);
    expect(m.illumination).toBeGreaterThanOrEqual(0);
    expect(m.illumination).toBeLessThanOrEqual(1);
  });
});

describe('aurora geometry and activity', () => {
  it('weights aurora by elevation monotonically', () => {
    expect(elevationWeight(1)).toBe(0);
    expect(elevationWeight(10)).toBeLessThan(elevationWeight(20));
    expect(elevationWeight(20)).toBeLessThan(elevationWeight(34));
    expect(elevationWeight(60)).toBe(1);
  });
  it('maps local value to a bounded index', () => {
    expect(activityIndex(0)).toBe(0);
    expect(activityIndex(10)).toBeCloseTo(0.39, 2);
    expect(activityIndex(500)).toBeLessThanOrEqual(1);
  });
  it('sees distant aurora on the northern horizon with reduced weight', () => {
    const grid = ovationGrid(band(66, 40, 1.5));
    const far = localAuroraFromOvation(grid, PLACES.helsinki);
    const near = localAuroraFromOvation(grid, PLACES.rovaniemi);
    expect(near.value).toBeGreaterThan(far.value);
    expect(far.value).toBeGreaterThan(0);
    expect(far.bearing!).toBeLessThan(30);
    expect(far.elevation!).toBeLessThan(20);
    expect(near.elevation!).toBeGreaterThan(45);
  });
});

/**
 * Rules of thumb commonly given for Finland (FMI public guidance, NOAA Kp–latitude relation):
 *  - Northern Lapland sees aurora on many clear dark nights even at Kp 0–1.
 *  - Rovaniemi typically needs Kp ≈ 1–2, Oulu Kp ≈ 2–3, Tampere Kp ≈ 3, Helsinki Kp ≈ 4.
 * The Kp model must reproduce these orderings; this is a sanity calibration, not a statistical one.
 */
describe('Kp model reproduces Finnish rules of thumb (perfect sky)', () => {
  const at = (p: typeof PLACES.helsinki, kp: number) => activityIndex(localAuroraFromKp(p, kp, new Date('2026-12-10T21:30:00Z')).value);
  it('Helsinki: unlikely at Kp 2, moderate at Kp 3, good at Kp 4+', () => {
    expect(at(PLACES.helsinki, 2)).toBeLessThan(0.15);
    expect(at(PLACES.helsinki, 3)).toBeGreaterThan(0.15);
    expect(at(PLACES.helsinki, 3)).toBeLessThan(0.35);
    expect(at(PLACES.helsinki, 4)).toBeGreaterThan(0.5);
  });
  it('Rovaniemi: low at Kp 0, promising by Kp 1–2', () => {
    expect(at(PLACES.rovaniemi, 0)).toBeLessThan(0.15);
    expect(at(PLACES.rovaniemi, 2)).toBeGreaterThan(0.5);
  });
  it('Inari/Kilpisjärvi: some chance even at Kp 0, high at Kp 1–2', () => {
    expect(at(PLACES.kilpisjarvi, 0)).toBeGreaterThan(0.15);
    expect(at(PLACES.inari, 1)).toBeGreaterThan(0.45);
  });
  it('orders locations north > south at the same Kp', () => {
    for (const kp of [0, 1, 2]) {
      expect(at(PLACES.inari, kp)).toBeGreaterThan(at(PLACES.oulu, kp));
      expect(at(PLACES.oulu, kp)).toBeGreaterThan(at(PLACES.helsinki, kp));
    }
    // At Kp 3 the oval sits over central Finland, so only the far-south ordering must hold.
    expect(at(PLACES.inari, 3)).toBeGreaterThan(at(PLACES.helsinki, 3));
  });
  it('keeps Lapland in the game during big storms (oval expands south)', () => {
    expect(at(PLACES.inari, 7)).toBeGreaterThan(0.5);
  });
});

describe('clouds', () => {
  it('discounts thin high cloud but not low cloud', () => {
    expect(effectiveCloud({ total: 80, low: 0, mid: 0, high: 80 }).value).toBeCloseTo(48, 0);
    expect(effectiveCloud({ total: 80, low: 80, mid: 0, high: 0 }).value).toBe(80);
    expect(effectiveCloud({ total: 30, low: null, mid: null, high: null }).value).toBe(30);
    // Without low/mid layers the high-cloud share is unknown: no discount.
    expect(effectiveCloud({ total: 96, low: null, mid: null, high: 90 }).value).toBe(96);
  });
  it('treats fog and precipitation as obscuring', () => {
    expect(effectiveCloud({ total: 10, low: 10, mid: 0, high: 0, fog: 60 }).value!).toBeGreaterThanOrEqual(85);
    expect(effectiveCloud({ total: 20, low: null, mid: null, high: null, precipitation: 1.2 }).value).toBe(90);
  });
  it('never uses precipitation probability as cloud cover', () => {
    const wx = weather(WINTER_NOW, [{ id: 'a', cloud: 10 }]);
    wx.models[0]!.precipitationProbability = wx.models[0]!.time.map(() => 95);
    const s = estimateSky(wx, new Date(Math.floor(WINTER_NOW.getTime() / 3600_000) * 3600_000), WINTER_NOW);
    expect(s.effectiveCloud).toBe(10);
  });
  it('blends a fresh station observation into the current hour and flags conflicts', () => {
    const wx = weather(WINTER_NOW, [
      { id: 'a', cloud: 0 },
      { id: 'b', cloud: 5 },
    ]);
    wx.observation = {
      stationName: 'Tampere-Pirkkala',
      stationId: '101118',
      lat: 61.42,
      lon: 23.62,
      distanceKm: 12,
      time: new Date(WINTER_NOW.getTime() - 20 * 60_000).toISOString(),
      cloudOktas: 7,
      visibilityM: 40000,
      temperature: -5,
      windSpeed: 2,
      windGust: 3,
      presentWeather: 0,
    };
    const s = estimateSky(wx, new Date(Math.floor(WINTER_NOW.getTime() / 3600_000) * 3600_000), WINTER_NOW);
    expect(s.observedCloud).toBeCloseTo(87.5, 1);
    expect(s.effectiveCloud!).toBeGreaterThan(40);
    expect(s.notes.join(' ')).toMatch(/differs strongly/);
  });
});

describe('solar wind', () => {
  it('detects favourable southward IMF and computes Newell coupling', () => {
    const s = summariseSolarWind(solarWind(WINTER_NOW, { bz: -8, by: 2, speed: 550 }), WINTER_NOW);
    expect(s.favourable).toBe(true);
    expect(s.state).toBe('ok');
    expect(newellCoupling(550, 2, -8)).toBeGreaterThan(newellCoupling(550, 2, 8));
  });
  it('marks old solar wind as unavailable', () => {
    expect(summariseSolarWind(solarWind(WINTER_NOW, { ageMin: 90 }), WINTER_NOW).state).toBe('unavailable');
    expect(summariseSolarWind(solarWind(WINTER_NOW, { ageMin: 25 }), WINTER_NOW).state).toBe('stale');
  });
});

describe('comfort', () => {
  it('computes wind chill like FMI/Environment Canada', () => {
    expect(windChill(-20, 5)).toBeCloseTo(-30.0, 0);
    expect(windChill(5, 0.5)).toBe(5);
  });
});
