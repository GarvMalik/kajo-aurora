import type { CloudGridResponse, GeocodeResponse, OvationResponse, ReportsResponse, SightingReportInput, SpaceWeatherResponse, WeatherResponse } from '../../shared/api.ts';
import { CLIENT_COORD_STEP } from '../../shared/api.ts';
import { roundCoord } from '../../engine/geo/geo.ts';
import type { GeoPoint } from '../../engine/types.ts';

export interface ApiResult<T> {
  data: T;
  /** True when the service worker served a cached copy because the network failed. */
  offline: boolean;
  receivedAt: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<ApiResult<T>> {
  const res = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      msg = ((await res.json()) as { message?: string }).message ?? msg;
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }
  return { data: (await res.json()) as T, offline: res.headers.get('X-Kajo-Offline') === '1', receivedAt: Date.now() };
}

/** Coordinates are rounded on the device (≈1 km) before any request leaves it. */
export function privatePoint(p: GeoPoint): GeoPoint {
  return { lat: roundCoord(p.lat, CLIENT_COORD_STEP), lon: roundCoord(p.lon, CLIENT_COORD_STEP) };
}

export const api = {
  spaceWeather: (s?: AbortSignal) => get<SpaceWeatherResponse>('/api/space-weather', s),
  ovation: (s?: AbortSignal) => get<OvationResponse>('/api/ovation', s),
  weather: (p: GeoPoint, s?: AbortSignal) => {
    const q = privatePoint(p);
    return get<WeatherResponse>(`/api/weather?lat=${q.lat}&lon=${q.lon}`, s);
  },
  cloudGrid: (region = 'fi', s?: AbortSignal) => get<CloudGridResponse>(`/api/cloud-grid?region=${region}`, s),
  geocode: (q: string, s?: AbortSignal) => get<GeocodeResponse>(`/api/geocode?q=${encodeURIComponent(q)}`, s),
  reports: (s?: AbortSignal) => get<ReportsResponse>('/api/reports', s),
  postReport: async (r: SightingReportInput) => {
    const res = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
    if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Could not send report', res.status);
  },
};
