import type {
  KpData,
  MagnetometerData,
  OvationGrid,
  Place,
  SolarWindData,
  SourceStatus,
  SpaceWeatherInputs,
  WeatherInputs,
  WeatherModelSeries,
} from '../../src/engine/index.ts';

export const HOUR = 3600_000;
/** 21:00 local time (EET) on a dark December evening. */
export const WINTER_NOW = new Date('2026-12-10T19:00:00Z');

export function place(name: string, lat: number, lon: number): Place {
  return { id: name.toLowerCase(), name, lat, lon, country: 'FI', timezone: 'Europe/Helsinki' };
}

export const PLACES = {
  helsinki: place('Helsinki', 60.1699, 24.9384),
  tampere: place('Tampere', 61.4978, 23.761),
  oulu: place('Oulu', 65.0121, 25.4651),
  rovaniemi: place('Rovaniemi', 66.5039, 25.7294),
  sodankyla: place('Sodankylä', 67.4167, 26.5833),
  inari: place('Inari', 68.9064, 27.0288),
  kilpisjarvi: place('Kilpisjärvi', 69.0469, 20.7928),
};

const ok = (id: string, dataTime: string | null, now: Date): SourceStatus => ({
  id,
  label: id,
  provider: 'test',
  state: 'ok',
  dataTime,
  fetchedAt: now.toISOString(),
});

/** OVATION grid from a function of geographic latitude/longitude. */
export function ovationGrid(f: (lat: number, lon: number) => number, now = WINTER_NOW, ageMin = 5): OvationGrid {
  const latStart = 30;
  const nLat = 61;
  const nLon = 360;
  const values: number[] = new Array(nLat * nLon).fill(0);
  for (let r = 0; r < nLat; r++) {
    for (let c = 0; c < nLon; c++) {
      const lon = c > 180 ? c - 360 : c;
      values[r * nLon + c] = Math.round(Math.max(0, Math.min(100, f(latStart + r, lon))));
    }
  }
  const obs = new Date(now.getTime() - ageMin * 60_000).toISOString();
  return {
    observationTime: obs,
    forecastTime: new Date(now.getTime() + (40 - ageMin) * 60_000).toISOString(),
    latStart,
    nLat,
    nLon,
    values,
    status: ok('noaa-ovation', obs, now),
  };
}

/** A band of aurora centred on a geographic latitude (Finnish sector), peak value `peak`. */
export function band(centreLat: number, peak: number, width = 2.5) {
  return (lat: number, lon: number) => (lon > -40 && lon < 60 ? peak * Math.exp(-(((lat - centreLat) / width) ** 2)) : 0);
}

export function kpData(kp: number | ((blockStart: Date) => number), now = WINTER_NOW, estimatedNow: number | null = null, estAgeMin = 2): KpData {
  const start = Math.floor((now.getTime() - 24 * HOUR) / (3 * HOUR)) * 3 * HOUR;
  const blocks = [];
  for (let t = start; t < now.getTime() + 72 * HOUR; t += 3 * HOUR) {
    const v = typeof kp === 'number' ? kp : kp(new Date(t));
    blocks.push({
      time: new Date(t).toISOString(),
      kp: v,
      kind: t + 3 * HOUR <= now.getTime() ? ('observed' as const) : t <= now.getTime() ? ('estimated' as const) : ('predicted' as const),
    });
  }
  const est = estimatedNow ?? (typeof kp === 'number' ? kp : null);
  return {
    blocks,
    estimatedNow: est === null ? null : { time: new Date(now.getTime() - estAgeMin * 60_000).toISOString(), kp: est },
    status: ok('noaa-kp', now.toISOString(), now),
  };
}

export function solarWind(now = WINTER_NOW, opts: { bz?: number; by?: number; speed?: number; ageMin?: number; minutes?: number } = {}): SolarWindData {
  const { bz = -2, by = 2, speed = 420, ageMin = 2, minutes = 120 } = opts;
  const latest = now.getTime() - ageMin * 60_000;
  const samples = [];
  for (let m = minutes; m >= 0; m--) {
    samples.push({ time: new Date(latest - m * 60_000).toISOString(), speed, density: 5, bt: Math.hypot(bz, by), bz, by });
  }
  return { source: 'SOLAR1', samples, status: ok('noaa-rtsw', new Date(latest).toISOString(), now) };
}

export function spaceWeather(parts: Partial<SpaceWeatherInputs> = {}): SpaceWeatherInputs {
  return { solarWind: null, kp: null, ovation: null, magnetometers: null, ...parts };
}

export interface ModelSpec {
  id: string;
  cloud: number | ((hourIndex: number, t: Date) => number);
  low?: number | null;
  mid?: number | null;
  high?: number | null;
  fog?: number | null;
  precipitation?: number;
}

export function weather(now: Date, models: ModelSpec[], opts: { hours?: number; fetchedAgeMin?: number } = {}): WeatherInputs {
  const { hours = 48, fetchedAgeMin = 10 } = opts;
  const start = Math.floor(now.getTime() / HOUR) * HOUR - 2 * HOUR;
  const time = Array.from({ length: hours }, (_, i) => new Date(start + i * HOUR).toISOString());
  const series: WeatherModelSeries[] = models.map((m) => {
    const cloud = time.map((t, i) => (typeof m.cloud === 'number' ? m.cloud : m.cloud(i, new Date(t))));
    const fill = (v: number | null | undefined) => (v === undefined ? null : time.map(() => v));
    return {
      id: m.id,
      label: m.id,
      provider: 'test',
      issuedAt: now.toISOString(),
      time,
      cloudTotal: cloud,
      cloudLow: m.low === undefined ? null : fill(m.low),
      cloudMid: m.mid === undefined ? null : fill(m.mid),
      cloudHigh: m.high === undefined ? null : fill(m.high),
      fog: m.fog === undefined ? null : fill(m.fog),
      visibility: null,
      temperature: time.map(() => -12),
      apparentTemperature: time.map(() => -18),
      humidity: time.map(() => 85),
      windSpeed: time.map(() => 3),
      windGust: time.map(() => 6),
      windDirection: time.map(() => 200),
      precipitation: time.map(() => m.precipitation ?? 0),
      precipitationProbability: time.map(() => 10),
      snowfall: null,
      symbol: null,
    };
  });
  const fetchedAt = new Date(now.getTime() - fetchedAgeMin * 60_000).toISOString();
  return {
    models: series,
    observation: null,
    timezone: 'Europe/Helsinki',
    statuses: series.map((s) => ({ id: s.id, label: s.id, provider: 'test', state: 'ok' as const, fetchedAt })),
  };
}

export function magnetometers(now: Date, stations: { code: string; lat: number; lon: number; rx: number; threshold: number }[]): MagnetometerData {
  return {
    stations: stations.map((s) => ({
      ...s,
      name: s.code,
      thresholdPublished: true,
      latestTime: new Date(now.getTime() - 2 * 60_000).toISOString(),
      samples: 60,
    })),
    status: ok('fmi-magnetometer', now.toISOString(), now),
  };
}
