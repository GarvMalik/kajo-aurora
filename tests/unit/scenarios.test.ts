import { describe, expect, it } from 'vitest';
import { buildNightOutlook, categoryRank } from '../../src/engine/index.ts';
import {
  HOUR,
  PLACES,
  WINTER_NOW,
  band,
  kpData,
  magnetometers,
  ovationGrid,
  solarWind,
  spaceWeather,
  weather,
} from './helpers.ts';

const rankOf = (c: string) => categoryRank(c as never);

describe('Scenario A — strong activity, clear skies, darkness', () => {
  const sw = spaceWeather({
    ovation: ovationGrid(band(61.5, 60)),
    kp: kpData(6),
    solarWind: solarWind(WINTER_NOW, { bz: -12, by: 3, speed: 620 }),
  });
  const out = buildNightOutlook({
    place: PLACES.tampere,
    now: WINTER_NOW,
    spaceWeather: sw,
    weather: weather(WINTER_NOW, [
      { id: 'm1', cloud: 5 },
      { id: 'm2', cloud: 8 },
    ]),
  });

  it('recommends going out', () => {
    expect(out.recommendation).toBe('go-out');
    expect(out.headline).toBe('Go out now');
  });
  it('rates the current hour as promising or better, from the nowcast', () => {
    expect(out.current).not.toBeNull();
    expect(rankOf(out.current!.category)).toBeGreaterThanOrEqual(rankOf('promising'));
    expect(out.current!.activity.basis).toBe('nowcast');
  });
  it('keeps the three dimensions separately readable', () => {
    expect(['high', 'very-high']).toContain(out.dimensions.activity.level);
    expect(['clear', 'mostly-clear']).toContain(out.dimensions.sky.level);
    expect(out.dimensions.darkness.label).toBe('Fully dark');
  });
  it('never presents an uncalibrated percentage', () => {
    expect(out.probability.kind).toBe('category');
  });
});

describe('Scenario B — strong activity, thick clouds', () => {
  const out = buildNightOutlook({
    place: PLACES.tampere,
    now: WINTER_NOW,
    spaceWeather: spaceWeather({ ovation: ovationGrid(band(61.5, 60)), kp: kpData(6), solarWind: solarWind(WINTER_NOW, { bz: -12 }) }),
    weather: weather(WINTER_NOW, [
      { id: 'm1', cloud: 98, low: 95, mid: 80, high: 40 },
      { id: 'm2', cloud: 95, low: 90, mid: 70, high: 30 },
    ]),
  });
  it('does not let strong aurora override overcast skies', () => {
    expect(['not-favourable', 'low-chance']).toContain(out.recommendation);
    expect(out.current!.limitingFactor).toBe('clouds');
    expect(out.summary).toMatch(/clouds/i);
  });
  it('still reports the activity as high in its own dimension', () => {
    expect(['high', 'very-high']).toContain(out.dimensions.activity.level);
    expect(out.dimensions.sky.level).toBe('overcast');
  });
  it('is confident in the negative because the models agree on overcast', () => {
    expect(out.confidence).toBe('high');
  });
});

describe('Scenario C/D — latitude matters (northern vs southern Finland)', () => {
  const sw = spaceWeather({ ovation: ovationGrid(band(69.5, 22)), kp: kpData(2), solarWind: solarWind() });
  const wx = weather(WINTER_NOW, [
    { id: 'm1', cloud: 5 },
    { id: 'm2', cloud: 10 },
  ]);
  const inari = buildNightOutlook({ place: PLACES.inari, now: WINTER_NOW, spaceWeather: sw, weather: wx });
  const rovaniemi = buildNightOutlook({ place: PLACES.rovaniemi, now: WINTER_NOW, spaceWeather: sw, weather: wx });
  const helsinki = buildNightOutlook({ place: PLACES.helsinki, now: WINTER_NOW, spaceWeather: sw, weather: wx });

  it('gives a location-specific assessment under the same moderate activity', () => {
    expect(rankOf(inari.current!.category)).toBeGreaterThanOrEqual(rankOf('promising'));
    expect(rankOf(helsinki.current!.category)).toBeLessThanOrEqual(rankOf('low'));
    expect(rankOf(rovaniemi.current!.category)).toBeGreaterThan(rankOf(helsinki.current!.category));
  });
  it('produces different recommendations north and south', () => {
    expect(['go-out', 'improving']).toContain(inari.recommendation);
    expect(['not-favourable', 'low-chance']).toContain(helsinki.recommendation);
  });
  it('explains that Helsinki is limited by activity, not by weather', () => {
    expect(helsinki.current!.limitingFactor).toBe('activity');
  });
  it('keeps later (Kp-forecast) hours latitude dependent too', () => {
    const late = (o: typeof inari) => o.hours.find((h) => h.activity.basis === 'kp-forecast');
    expect(late(inari)!.activity.index!).toBeGreaterThan(late(helsinki)!.activity.index!);
  });
});

describe('Scenario E — weather provider unavailable', () => {
  const out = buildNightOutlook({
    place: PLACES.rovaniemi,
    now: WINTER_NOW,
    spaceWeather: spaceWeather({ ovation: ovationGrid(band(66, 40)), kp: kpData(4), solarWind: solarWind() }),
    weather: null,
  });
  it('says weather is unavailable and lowers confidence', () => {
    expect(out.reasons.some((r) => r.factor === 'data' && /weather/i.test(r.text))).toBe(true);
    expect(out.confidence).toBe('low');
    expect(out.dimensions.sky.level).toBe('unknown');
    expect(out.current!.category).toBe('unknown');
  });
  it('gives an activity-only hint rather than a confident go-out', () => {
    expect(out.recommendation).toBe('keep-watching');
    expect(out.headline).toMatch(/check your sky/i);
  });
});

describe('Scenario F — NOAA solar wind missing', () => {
  const out = buildNightOutlook({
    place: PLACES.sodankyla,
    now: WINTER_NOW,
    spaceWeather: spaceWeather({
      ovation: ovationGrid(band(67.5, 30)),
      kp: kpData(3),
      solarWind: solarWind(WINTER_NOW, { ageMin: 120 }),
    }),
    weather: weather(WINTER_NOW, [
      { id: 'm1', cloud: 5 },
      { id: 'm2', cloud: 5 },
    ]),
  });
  it('flags OVATION as running on its Kp fallback with no lead time', () => {
    expect(out.current!.activity.basis).toBe('nowcast-fallback');
    expect(out.reasons.some((r) => /no lead time/i.test(r.text))).toBe(true);
  });
  it('does not claim high confidence in the nowcast', () => {
    expect(out.current!.activity.confidence).not.toBe('high');
    expect(out.confidence).not.toBe('high');
  });
});

describe('Scenario G — prediction several hours ahead', () => {
  const out = buildNightOutlook({
    place: PLACES.inari,
    now: new Date('2026-12-10T14:00:00Z'), // 16:00 local, daylight just ending
    spaceWeather: spaceWeather({ ovation: ovationGrid(band(69, 30)), kp: kpData(4), solarWind: solarWind(new Date('2026-12-10T14:00:00Z')) }),
    weather: weather(new Date('2026-12-10T14:00:00Z'), [
      { id: 'm1', cloud: 5 },
      { id: 'm2', cloud: 10 },
    ]),
  });
  it('uses the 3-hourly Kp forecast with coarse resolution and low confidence later', () => {
    const later = out.hours.filter((h) => h.horizonHours > 6);
    expect(later.length).toBeGreaterThan(0);
    for (const h of later) {
      expect(h.activity.basis).toBe('kp-forecast');
      expect(h.activity.resolutionHours).toBe(3);
      expect(h.activity.confidence).toBe('low');
      if (rankOf(h.category) >= rankOf('promising')) expect(h.confidence).toBe('low');
    }
  });
  it('trusts the nowcast hour more than the later hours', () => {
    const first = out.hours[0]!;
    expect(['nowcast', 'magnetometer']).toContain(first.activity.basis);
    expect(first.activity.confidence).toBe('high');
  });
});

describe('Scenario H — summer, no astronomical darkness', () => {
  const now = new Date('2026-06-21T20:00:00Z'); // 23:00 local
  for (const p of [PLACES.helsinki, PLACES.rovaniemi, PLACES.inari]) {
    const out = buildNightOutlook({
      place: p,
      now,
      spaceWeather: spaceWeather({ ovation: ovationGrid(band(65, 80), now), kp: kpData(7, now), solarWind: solarWind(now, { bz: -15 }) }),
      weather: weather(now, [{ id: 'm1', cloud: 0 }]),
    });
    it(`${p.name}: explains that aurora cannot be seen in the bright night`, () => {
      expect(out.recommendation).toBe('too-bright');
      expect(out.confidence).toBe('high');
      expect(out.night.hasAstronomicalDarkness).toBe(false);
      expect(out.summary).toMatch(/bright|midnight sun/i);
    });
  }
});

describe('Scenario I — weather models disagree', () => {
  const out = buildNightOutlook({
    place: PLACES.oulu,
    now: WINTER_NOW,
    spaceWeather: spaceWeather({ ovation: ovationGrid(band(65, 45)), kp: kpData(5), solarWind: solarWind() }),
    weather: weather(WINTER_NOW, [
      { id: 'metno', cloud: 5 },
      { id: 'ecmwf', cloud: 90 },
      { id: 'icon', cloud: 75 },
    ]),
  });
  it('communicates disagreement instead of a falsely precise cloud value', () => {
    expect(out.current!.sky.agreement).toBe('disagree');
    expect(out.current!.sky.confidence).toBe('low');
    expect(out.reasons.some((r) => /disagree/i.test(r.text))).toBe(true);
    expect(out.current!.sky.perModel).toHaveLength(3);
  });
  it('keeps watching rather than dismissing a strong night', () => {
    expect(['keep-watching', 'go-out', 'improving']).toContain(out.recommendation);
    expect(out.confidence).not.toBe('high');
  });
});

describe('Scenario J — stale API data', () => {
  const out = buildNightOutlook({
    place: PLACES.rovaniemi,
    now: WINTER_NOW,
    spaceWeather: spaceWeather({
      // OVATION shows a big storm, but the file is 3 hours old.
      ovation: ovationGrid(band(66.5, 90), WINTER_NOW, 180),
      kp: kpData(1),
      solarWind: solarWind(),
    }),
    weather: weather(
      WINTER_NOW,
      [
        { id: 'm1', cloud: 5 },
        { id: 'm2', cloud: 5 },
      ],
      { fetchedAgeMin: 300 },
    ),
  });
  it('excludes the outdated OVATION file from the live assessment', () => {
    expect(out.staleInputsExcluded).toBe(true);
    expect(out.current!.activity.basis).not.toBe('nowcast');
    expect(out.reasons.some((r) => /outdated/i.test(r.text))).toBe(true);
    // Kp 1 at Rovaniemi is far from the stale "storm" value.
    expect(out.current!.activity.level).not.toBe('very-high');
  });
  it('marks an old weather forecast and lowers its confidence', () => {
    expect(out.current!.sky.confidence).toBe('low');
    expect(out.current!.sky.notes.some((n) => /outdated/i.test(n))).toBe(true);
  });
});

describe('FMI magnetometer cross-check', () => {
  it('raises the current activity when the local station exceeds its auroral threshold', () => {
    const out = buildNightOutlook({
      place: PLACES.sodankyla,
      now: WINTER_NOW,
      spaceWeather: spaceWeather({
        ovation: ovationGrid(() => 0),
        kp: kpData(2),
        solarWind: solarWind(),
        magnetometers: magnetometers(WINTER_NOW, [{ code: 'SOD', lat: 67.37, lon: 26.63, rx: 450, threshold: 280 }]),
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

describe('Best viewing window', () => {
  it('reports hour-precision windows only and flags 3-hour forecast blocks', () => {
    const now = new Date('2026-12-10T14:00:00Z');
    const out = buildNightOutlook({
      place: PLACES.inari,
      now,
      spaceWeather: spaceWeather({ ovation: ovationGrid(() => 0, now), kp: kpData((t) => (t.getUTCHours() >= 18 && t.getUTCHours() < 24 ? 4 : 1), now), solarWind: solarWind(now) }),
      weather: weather(now, [
        { id: 'm1', cloud: (i) => (i < 6 ? 95 : 5) },
        { id: 'm2', cloud: (i) => (i < 6 ? 90 : 10) },
      ]),
    });
    expect(out.bestWindow).not.toBeNull();
    const s = new Date(out.bestWindow!.start);
    expect(s.getUTCMinutes()).toBe(0);
    expect(Date.parse(out.bestWindow!.end) - Date.parse(out.bestWindow!.start)).toBeGreaterThanOrEqual(HOUR);
    expect(out.bestWindow!.resolutionHours).toBe(3);
    expect(out.recommendation).toBe('improving');
  });
});
