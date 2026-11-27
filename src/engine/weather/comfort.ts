import type { WeatherInputs } from '../types.ts';
import { seriesIndex, usableModels } from './sky.ts';

export interface ComfortSummary {
  temperature: number | null;
  feelsLike: number | null;
  windSpeed: number | null;
  windGust: number | null;
  precipitation: number | null;
  snowfall: number | null;
  precipitationProbability: number | null;
  severity: 'ok' | 'caution' | 'harsh' | 'unknown';
  messages: string[];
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

function first<T>(...xs: (T | null | undefined)[]): T | null {
  for (const x of xs) if (x !== null && x !== undefined) return x;
  return null;
}

/** Outdoor comfort for watching the sky at `hourStart`, using the first model that has data. */
export function comfortAt(weather: WeatherInputs | null, hourStart: Date, now: Date = new Date()): ComfortSummary {
  const out: ComfortSummary = {
    temperature: null,
    feelsLike: null,
    windSpeed: null,
    windGust: null,
    precipitation: null,
    snowfall: null,
    precipitationProbability: null,
    severity: 'unknown',
    messages: [],
  };
  if (!weather) return out;
  // Prefer fresh models; outdated ones only when nothing fresher exists.
  for (const m of usableModels(weather, now).models) {
    const i = seriesIndex(m, hourStart);
    if (i < 0) continue;
    out.temperature ??= m.temperature?.[i] ?? null;
    out.feelsLike ??= m.apparentTemperature?.[i] ?? null;
    out.windSpeed ??= m.windSpeed?.[i] ?? null;
    out.windGust ??= m.windGust?.[i] ?? null;
    out.precipitation ??= m.precipitation?.[i] ?? null;
    out.snowfall ??= m.snowfall?.[i] ?? null;
    out.precipitationProbability ??= m.precipitationProbability?.[i] ?? null;
  }
  if (out.temperature === null) return out;
  if (out.feelsLike === null && out.windSpeed !== null) out.feelsLike = Math.round(windChill(out.temperature, out.windSpeed) * 10) / 10;
  const feels = first(out.feelsLike, out.temperature)!;
  let severity: ComfortSummary['severity'] = 'ok';
  if (feels <= -25) {
    severity = 'harsh';
    out.messages.push(`Severe cold: feels like ${Math.round(feels)} °C. Limit exposure and protect skin from frostbite.`);
  } else if (feels <= -15) {
    severity = 'caution';
    out.messages.push(`Cold conditions: feels like ${Math.round(feels)} °C. Dress in layers and keep batteries warm.`);
  } else if (feels <= -5) {
    out.messages.push(`Chilly: feels like ${Math.round(feels)} °C.`);
  } else {
    out.messages.push(`Mild for night viewing: around ${Math.round(out.temperature)} °C.`);
  }
  if (out.windGust !== null && out.windGust >= 15) {
    severity = 'harsh';
    out.messages.push(`Strong gusts (${Math.round(out.windGust)} m/s) — prolonged observation will be uncomfortable; tripods may shake.`);
  } else if (out.windGust !== null && out.windGust >= 10) {
    if (severity === 'ok') severity = 'caution';
    out.messages.push(`Gusty wind (${Math.round(out.windGust)} m/s) may make long exposures and waiting uncomfortable.`);
  }
  const snow = out.snowfall ?? (out.temperature <= 0 && (out.precipitation ?? 0) > 0 ? out.precipitation : null);
  if ((out.precipitation ?? 0) >= 0.5) {
    if (severity === 'ok') severity = 'caution';
    out.messages.push(out.temperature <= 0 ? 'Snowfall expected.' : 'Rain expected.');
  } else if ((out.precipitation ?? 0) >= 0.1 || (snow ?? 0) > 0.1) {
    out.messages.push(out.temperature <= 0 ? 'Light snowfall possible.' : 'Light rain possible.');
  }
  out.severity = severity;
  return out;
}
