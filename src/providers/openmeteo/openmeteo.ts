import { z } from 'zod';
import type { GeoPoint, SourceStatus, WeatherModelSeries } from '../../engine/types.ts';
import { fetchJson, UpstreamError, type FetchOptions } from '../http.ts';

/**
 * Open-Meteo forecast API (multi-model). Data CC BY 4.0 ("Weather data by Open-Meteo.com").
 * IMPORTANT: the free endpoint is for NON-COMMERCIAL use only (< 10 000 calls/day,
 * 5 000/h, 600/min). For commercial use set OPEN_METEO_API_KEY to use the customer endpoint.
 * Upstream model licences: MET Norway (CC BY 4.0), ECMWF (CC BY 4.0), DWD (CC BY 4.0).
 */
export interface OpenMeteoConfig {
  apiKey?: string | undefined;
}

export function forecastBase(cfg: OpenMeteoConfig): string {
  return cfg.apiKey ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast';
}

export const OM_MODELS = [
  { id: 'metno_seamless', label: 'MET Nordic 1 km (via Open-Meteo)', resolutionKm: 1 },
  { id: 'ecmwf_ifs025', label: 'ECMWF IFS 0.25° (via Open-Meteo)', resolutionKm: 25 },
  { id: 'icon_seamless', label: 'DWD ICON (via Open-Meteo)', resolutionKm: 7 },
] as const;

const POINT_VARS = [
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'visibility',
  'temperature_2m',
  'apparent_temperature',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'precipitation',
  'snowfall',
] as const;

const Hourly = z.record(z.string(), z.array(z.union([z.number(), z.string(), z.null()])));
const PointSchema = z.looseObject({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string().optional(),
  hourly: Hourly,
});

const toIso = (t: string) => new Date(t.endsWith('Z') ? t : `${t}:00Z`).toISOString();

function col(hourly: Record<string, unknown[]>, name: string, model: string): (number | null)[] | null {
  const arr = hourly[`${name}_${model}`] ?? null;
  if (!arr) return null;
  const out = arr.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
  return out.every((v) => v === null) ? null : out;
}

/**
 * Parse a multi-model point forecast. Open-Meteo suffixes each variable with the model id
 * (e.g. cloud_cover_ecmwf_ifs025) when several models are requested — verified live.
 * MET Nordic provides only total cloud cover; any layer columns it returns are filled from
 * ECMWF by Open-Meteo, so for that model we deliberately ignore layers to avoid counting
 * ECMWF twice.
 */
export function parsePointForecast(json: unknown, fetchedAt: string): { series: WeatherModelSeries[]; statuses: SourceStatus[]; timezone: string | null } {
  const parsed = PointSchema.safeParse(json);
  if (!parsed.success) throw new UpstreamError('Open-Meteo: unexpected format', null, 'open-meteo');
  const h = parsed.data.hourly as Record<string, unknown[]>;
  const time = (h.time as string[] | undefined)?.map(toIso) ?? [];
  const series: WeatherModelSeries[] = [];
  const statuses: SourceStatus[] = [];
  for (const m of OM_MODELS) {
    const total = col(h, 'cloud_cover', m.id);
    const id = `om-${m.id}`;
    if (!total) {
      statuses.push({ id, label: m.label, provider: 'Open-Meteo', state: 'unavailable', fetchedAt, notes: ['Model returned no cloud data for this location.'] });
      continue;
    }
    const layered = m.id !== 'metno_seamless';
    const snowCm = col(h, 'snowfall', m.id);
    // Open-Meteo precipitation at timestamp t is the preceding hour (t−1..t), whereas MET Norway's
    // next_1_hours is the following hour (t..t+1). Shift left by 1 so both represent t..t+1.
    const rawPrecip = col(h, 'precipitation', m.id);
    const precipitation = rawPrecip ? rawPrecip.map((_, i) => rawPrecip[i + 1] ?? null) : null;
    series.push({
      id,
      label: m.label,
      provider: 'Open-Meteo',
      issuedAt: null,
      resolutionKm: m.resolutionKm,
      time,
      cloudTotal: total,
      cloudLow: layered ? col(h, 'cloud_cover_low', m.id) : null,
      cloudMid: layered ? col(h, 'cloud_cover_mid', m.id) : null,
      cloudHigh: layered ? col(h, 'cloud_cover_high', m.id) : null,
      fog: null,
      visibility: col(h, 'visibility', m.id),
      temperature: col(h, 'temperature_2m', m.id),
      apparentTemperature: col(h, 'apparent_temperature', m.id),
      humidity: null,
      // Open-Meteo returns km/h by default; we request m/s via wind_speed_unit=ms.
      windSpeed: col(h, 'wind_speed_10m', m.id),
      windGust: col(h, 'wind_gusts_10m', m.id),
      windDirection: col(h, 'wind_direction_10m', m.id),
      precipitation,
      precipitationProbability: null,
      snowfall: snowCm,
      symbol: null,
    });
    statuses.push({ id, label: m.label, provider: 'Open-Meteo', state: 'ok', dataTime: null, fetchedAt, notes: [] });
  }
  return { series, statuses, timezone: parsed.data.timezone ?? null };
}

export async function fetchPointForecast(p: GeoPoint, cfg: OpenMeteoConfig, opts: FetchOptions = {}) {
  const q = new URLSearchParams({
    latitude: p.lat.toFixed(3),
    longitude: p.lon.toFixed(3),
    hourly: POINT_VARS.join(','),
    models: OM_MODELS.map((m) => m.id).join(','),
    forecast_hours: '60',
    past_hours: '2',
    wind_speed_unit: 'ms',
    timezone: 'auto',
    timeformat: 'iso8601',
  });
  if (cfg.apiKey) q.set('apikey', cfg.apiKey);
  // timezone=auto returns local times; request GMT times separately is not possible, so we
  // ask for unixtime to avoid any local-time ambiguity around DST changes.
  q.set('timeformat', 'unixtime');
  const json = await fetchJson<Record<string, unknown>>(`${forecastBase(cfg)}?${q}`, { timeoutMs: 9000, ...opts });
  if ((json as { error?: boolean }).error) throw new UpstreamError(`Open-Meteo: ${(json as { reason?: string }).reason ?? 'error'}`, null, 'open-meteo');
  const hourly = json.hourly as Record<string, unknown[]> | undefined;
  if (!hourly || !Array.isArray(hourly.time) || !hourly.time.every((t) => typeof t === 'number' && Number.isFinite(t))) {
    throw new UpstreamError('Open-Meteo: missing or invalid time axis', null, 'open-meteo');
  }
  hourly.time = (hourly.time as number[]).map((s) => new Date(s * 1000).toISOString());
  return parsePointForecast(json, new Date().toISOString());
}

/* ------------------------------------------------------------------ Regional grid */

export const GRID_MODELS = ['metno_seamless', 'ecmwf_ifs025'] as const;

export interface GridPointSeries {
  time: string[];
  cloudTotal: Record<string, (number | null)[]>;
  windGust: (number | null)[] | null;
  snowfall: (number | null)[] | null;
}

/** Fetch cloud cover for many points in one request (Open-Meteo multi-location). */
export async function fetchGrid(points: GeoPoint[], cfg: OpenMeteoConfig, hours = 30, opts: FetchOptions = {}): Promise<GridPointSeries[]> {
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(3)).join(','),
    longitude: points.map((p) => p.lon.toFixed(3)).join(','),
    // Total cloud only: the cloud-gap finder compares like with like on a total-cloud basis.
    hourly: 'cloud_cover,wind_gusts_10m,snowfall',
    models: GRID_MODELS.join(','),
    forecast_hours: String(hours),
    wind_speed_unit: 'ms',
    timeformat: 'unixtime',
  });
  if (cfg.apiKey) q.set('apikey', cfg.apiKey);
  const json = await fetchJson<unknown>(`${forecastBase(cfg)}?${q}`, { timeoutMs: 15000, ...opts });
  if (!Array.isArray(json)) {
    const reason = (json as { reason?: string })?.reason;
    if (points.length === 1 && json && typeof json === 'object' && !reason) return [gridSeries(json as Record<string, unknown>)];
    throw new UpstreamError(`Open-Meteo grid: ${reason ?? 'unexpected format'}`, null, 'open-meteo');
  }
  return json.map((j) => gridSeries(j as Record<string, unknown>));
}

function gridSeries(j: Record<string, unknown>): GridPointSeries {
  const h = (j.hourly ?? {}) as Record<string, unknown[]>;
  const rawTime = Array.isArray(h.time) ? h.time : [];
  if (!rawTime.every((t) => typeof t === 'number' && Number.isFinite(t))) throw new UpstreamError('Open-Meteo grid: invalid time axis', null, 'open-meteo');
  const time = (rawTime as number[]).map((s) => new Date(s * 1000).toISOString());
  const cloudTotal: Record<string, (number | null)[]> = {};
  for (const m of GRID_MODELS) {
    cloudTotal[m] = col(h, 'cloud_cover', m) ?? time.map(() => null);
  }
  return {
    time,
    cloudTotal,
    windGust: col(h, 'wind_gusts_10m', GRID_MODELS[0]) ?? col(h, 'wind_gusts_10m', GRID_MODELS[1]),
    snowfall: col(h, 'snowfall', GRID_MODELS[0]) ?? col(h, 'snowfall', GRID_MODELS[1]),
  };
}

/* ------------------------------------------------------------------ Geocoding */

export interface GeocodeResult {
  id: string;
  name: string;
  admin1?: string;
  country: string;
  lat: number;
  lon: number;
  timezone: string;
  population?: number;
  elevation?: number;
}

const GeoSchema = z.looseObject({
  results: z
    .array(
      z.looseObject({
        id: z.number(),
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country_code: z.string().optional(),
        admin1: z.string().optional(),
        timezone: z.string().optional(),
        population: z.number().optional(),
        elevation: z.number().optional(),
      }),
    )
    .optional(),
});

/** Geocoding via Open-Meteo (GeoNames data, CC BY 4.0). Coordinates rounded to 3 decimals. */
export async function geocode(query: string, cfg: OpenMeteoConfig, countryCode?: string, opts: FetchOptions = {}): Promise<GeocodeResult[]> {
  const q = new URLSearchParams({ name: query, count: '8', language: 'en', format: 'json' });
  if (countryCode) q.set('countryCode', countryCode);
  if (cfg.apiKey) q.set('apikey', cfg.apiKey);
  const host = cfg.apiKey ? 'https://customer-geocoding-api.open-meteo.com' : 'https://geocoding-api.open-meteo.com';
  const json = await fetchJson<unknown>(`${host}/v1/search?${q}`, { timeoutMs: 6000, ...opts });
  const parsed = GeoSchema.safeParse(json);
  if (!parsed.success) return [];
  return (parsed.data.results ?? []).map((r) => ({
    id: `gn-${r.id}`,
    name: r.name,
    admin1: r.admin1,
    country: (r.country_code ?? '').toUpperCase(),
    lat: Math.round(r.latitude * 1000) / 1000,
    lon: Math.round(r.longitude * 1000) / 1000,
    timezone: r.timezone ?? 'UTC',
    population: r.population,
    elevation: r.elevation,
  }));
}
