import type { WeatherInputs, WeatherModelSeries, WeatherObservation } from '../types.ts';
import { ageMinutes } from '../freshness.ts';
import { seriesIndex, usableModels } from './sky.ts';

export interface ComfortSummary {
  temperature: number | null;
  feelsLike: number | null;
  windSpeed: number | null;
  windGust: number | null;
  windDirection: number | null;
  precipitation: number | null;
  snowfall: number | null;
  precipitationProbability: number | null;
  severity: 'ok' | 'caution' | 'harsh' | 'unknown';
  messages: string[];
}

export interface CurrentConditions {
  temperature: number | null;
  feelsLike: number | null;
  windSpeed: number | null;
  windGust: number | null;
  windDirection: number | null;
  source: string | null;
  sourceKind: 'observed' | 'forecast' | 'none';
  observedAt: string | null;
}

/**
 * JAG/TI wind-chill (Environment Canada / Finnish Meteorological Institute use the same
 * formula), valid for T ≤ 10 °C and wind ≥ 1.34 m/s at 10 m.
 */
export function windChill(tempC: number, windMs: number): number {
  const v = windMs * 3.6;
  if (tempC > 10 || v < 4.8) return tempC;
  return 13.12 + 0.6215 * tempC - 11.37 * v ** 0.16 + 0.3965 * tempC * v ** 0.16;
}

/** Short 8-point compass direction ("N", "NE", …) from degrees (meteorological "from" bearing). */
export function compass8(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx]!;
}

/** Unified feels-like formula: FMI/JAG-TI wind chill when T ≤ 10 °C, else temperature itself. */
export function unifiedFeelsLike(tempC: number | null, windMs: number | null): number | null {
  if (tempC === null) return null;
  if (tempC <= 10 && windMs !== null) return Math.round(windChill(tempC, windMs) * 10) / 10;
  return Math.round(tempC * 10) / 10;
}

const TEMP_MODEL_ORDER = ['om-metno_seamless', 'metno-locationforecast', 'om-icon_seamless', 'om-ecmwf_ifs025'];
const WIND_MODEL_ORDER = ['metno-locationforecast', 'om-metno_seamless', 'om-icon_seamless', 'om-ecmwf_ifs025'];

function orderModels(models: WeatherModelSeries[], pref: string[]): WeatherModelSeries[] {
  const rank = (id: string) => {
    const i = pref.indexOf(id);
    return i >= 0 ? i : pref.length;
  };
  return [...models].sort((a, b) => rank(a.id) - rank(b.id));
}

function shortModelName(m: WeatherModelSeries): string {
  if (m.id === 'om-metno_seamless') return 'MET Nordic';
  if (m.id === 'metno-locationforecast') return 'MET Norway';
  if (m.id === 'om-icon_seamless') return 'ICON';
  if (m.id === 'om-ecmwf_ifs025') return 'ECMWF';
  return m.label.split(' (')[0]!;
}

/** Linearly interpolate an hourly series at `now` between surrounding timestamps. */
function interpolateAt(times: string[], values: (number | null)[] | null | undefined, nowMs: number, circular = false): number | null {
  if (!values || times.length === 0) return null;
  let beforeIdx = -1;
  let afterIdx = -1;
  for (let i = 0; i < times.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const ms = Date.parse(times[i]!);
    if (!Number.isFinite(ms)) continue;
    if (ms <= nowMs) beforeIdx = i;
    else {
      afterIdx = i;
      break;
    }
  }
  if (beforeIdx >= 0 && afterIdx >= 0) {
    const t0 = Date.parse(times[beforeIdx]!);
    const t1 = Date.parse(times[afterIdx]!);
    const v0 = values[beforeIdx]!;
    const v1 = values[afterIdx]!;
    if (t1 - t0 <= 3 * 3600_000 && t1 > t0) {
      const f = (nowMs - t0) / (t1 - t0);
      if (circular) {
        let diff = ((v1 - v0 + 540) % 360) - 180;
        if (diff < -180) diff += 360;
        return (((v0 + diff * f) % 360) + 360) % 360;
      }
      return v0 + (v1 - v0) * f;
    }
  }
  // Fall back to nearest point within 90 minutes.
  const pick = beforeIdx >= 0 && nowMs - Date.parse(times[beforeIdx]!) <= 90 * 60_000
    ? beforeIdx
    : afterIdx >= 0 && Date.parse(times[afterIdx]!) - nowMs <= 90 * 60_000
      ? afterIdx
      : -1;
  return pick >= 0 ? (values[pick] ?? null) : null;
}

/**
 * Current temperature, wind and feels-like for "now" (T3):
 *  - Temperature uses a nearby fresh FMI station (≤ 15 km, ≤ 40 min old) when available;
 *    otherwise linearly interpolated between surrounding hours of the preferred model
 *    (MET Nordic 1 km → MEPS → ICON → ECMWF).
 *  - Wind uses MET Norway (interpolated) first, then Open-Meteo models, with direction.
 *  - Feels-like uses one consistent FMI/JAG-TI wind-chill formula everywhere.
 */
export function currentConditions(weather: WeatherInputs | null, observation: WeatherObservation | null, now: Date): CurrentConditions {
  const out: CurrentConditions = {
    temperature: null,
    feelsLike: null,
    windSpeed: null,
    windGust: null,
    windDirection: null,
    source: null,
    sourceKind: 'none',
    observedAt: null,
  };
  const nowMs = now.getTime();
  const models = weather ? usableModels(weather, now).models : [];
  const tempModels = orderModels(models, TEMP_MODEL_ORDER);
  const windModels = orderModels(models, WIND_MODEL_ORDER);

  // Temperature: nearby fresh FMI station first, else interpolated preferred model.
  const obsAge = observation ? ageMinutes(observation.time, now) : null;
  if (observation && observation.temperature !== null && observation.distanceKm <= 15 && obsAge !== null && obsAge <= 40) {
    out.temperature = Math.round(observation.temperature * 10) / 10;
    out.source = `Measured at ${observation.stationName}`;
    out.sourceKind = 'observed';
    out.observedAt = observation.time;
  } else {
    for (const m of tempModels) {
      const v = interpolateAt(m.time, m.temperature, nowMs);
      if (v !== null) {
        out.temperature = Math.round(v * 10) / 10;
        out.source = `Forecast (${shortModelName(m)})`;
        out.sourceKind = 'forecast';
        out.observedAt = now.toISOString();
        break;
      }
    }
  }

  // Wind: sustained wind (MET Norway preferred), gusts, and compass direction.
  for (const m of windModels) {
    if (out.windSpeed === null) {
      const v = interpolateAt(m.time, m.windSpeed, nowMs);
      if (v !== null) out.windSpeed = Math.round(v * 10) / 10;
    }
    if (out.windGust === null) {
      const v = interpolateAt(m.time, m.windGust, nowMs);
      if (v !== null) out.windGust = Math.round(v * 10) / 10;
    }
    if (out.windDirection === null) {
      const v = interpolateAt(m.time, m.windDirection, nowMs, true);
      if (v !== null) out.windDirection = Math.round(v);
    }
  }
  if (out.windSpeed === null && observation && observation.windSpeed !== null && observation.distanceKm <= 15 && obsAge !== null && obsAge <= 40) {
    out.windSpeed = Math.round(observation.windSpeed * 10) / 10;
    if (out.windGust === null && observation.windGust !== null) out.windGust = Math.round(observation.windGust * 10) / 10;
  }

  out.feelsLike = unifiedFeelsLike(out.temperature, out.windSpeed);
  return out;
}

/** Actionable outdoor advice (never restating raw temperature/feels-like numbers already displayed). */
export function comfortAdvice(c: { temperature: number | null; feelsLike: number | null; windGust: number | null; precipitation?: number | null; snowfall?: number | null }): {
  severity: ComfortSummary['severity'];
  messages: string[];
} {
  const messages: string[] = [];
  if (c.temperature === null) return { severity: 'unknown', messages };
  const feels = c.feelsLike ?? c.temperature;
  let severity: ComfortSummary['severity'] = 'ok';
  if (feels <= -25) {
    severity = 'harsh';
    messages.push('Severe cold — limit exposure and protect skin from frostbite.');
  } else if (feels <= -15) {
    severity = 'caution';
    messages.push('Dress in warm layers and keep phone and camera batteries in an inner pocket.');
  } else if (feels <= -5) {
    messages.push('Dress in layers for standing still.');
  }
  if (c.windGust !== null && c.windGust >= 15) {
    severity = 'harsh';
    messages.push('Strong gusts — prolonged waiting will be uncomfortable and tripods may shake.');
  } else if (c.windGust !== null && c.windGust >= 10) {
    if (severity === 'ok') severity = 'caution';
    messages.push('Gusty wind may make long exposures and waiting uncomfortable.');
  }
  const precip = c.precipitation ?? 0;
  const snow = c.snowfall ?? (c.temperature <= 0 && precip > 0 ? precip : null);
  if (precip >= 0.5) {
    if (severity === 'ok') severity = 'caution';
    messages.push(c.temperature <= 0 ? 'Snowfall expected.' : 'Rain expected.');
  } else if (precip >= 0.1 || (snow ?? 0) > 0.1) {
    messages.push(c.temperature <= 0 ? 'Light snowfall possible.' : 'Light rain possible.');
  }
  return { severity, messages };
}

/** Outdoor comfort for watching the sky at `hourStart`, using the preferred models. */
export function comfortAt(weather: WeatherInputs | null, hourStart: Date, now: Date = new Date()): ComfortSummary {
  const out: ComfortSummary = {
    temperature: null,
    feelsLike: null,
    windSpeed: null,
    windGust: null,
    windDirection: null,
    precipitation: null,
    snowfall: null,
    precipitationProbability: null,
    severity: 'unknown',
    messages: [],
  };
  if (!weather) return out;
  const models = usableModels(weather, now).models;
  for (const m of orderModels(models, TEMP_MODEL_ORDER)) {
    const i = seriesIndex(m, hourStart);
    if (i < 0) continue;
    out.temperature ??= m.temperature?.[i] ?? null;
    out.precipitation ??= m.precipitation?.[i] ?? null;
    out.snowfall ??= m.snowfall?.[i] ?? null;
    out.precipitationProbability ??= m.precipitationProbability?.[i] ?? null;
  }
  for (const m of orderModels(models, WIND_MODEL_ORDER)) {
    const i = seriesIndex(m, hourStart);
    if (i < 0) continue;
    out.windSpeed ??= m.windSpeed?.[i] ?? null;
    out.windGust ??= m.windGust?.[i] ?? null;
    out.windDirection ??= m.windDirection?.[i] ?? null;
  }
  if (out.temperature === null) return out;
  out.feelsLike = unifiedFeelsLike(out.temperature, out.windSpeed);
  const adv = comfortAdvice(out);
  out.severity = adv.severity;
  out.messages = adv.messages;
  return out;
}
