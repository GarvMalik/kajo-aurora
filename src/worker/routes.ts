import type { SourceStatus, WeatherInputs, WeatherModelSeries } from '../engine/types.ts';
import type { CloudGrid } from '../engine/cloudgap.ts';
import { roundCoord } from '../engine/geo/geo.ts';
import type {
  CloudGridResponse,
  GeocodeResponse,
  HealthResponse,
  OvationResponse,
  SpaceWeatherResponse,
  WeatherResponse,
} from '../shared/api.ts';
import { SERVER_COORD_STEP } from '../shared/api.ts';
import { FINLAND, inSupportedArea, regionFor } from '../shared/regions.ts';
import { fetchAlerts, fetchKp, fetchOvation, fetchSolarWind } from '../providers/noaa/swpc.ts';
import { fetchMagnetometers, fetchNearestObservation } from '../providers/fmi/fmi.ts';
import { fetchLocationforecast } from '../providers/metno/locationforecast.ts';
import { fetchGrid, fetchPointForecast, geocode, GRID_MODELS, OM_MODELS } from '../providers/openmeteo/openmeteo.ts';
import { cached } from './cache.ts';
import { ConfigNotice, redact } from '../providers/http.ts';
import { errorJson, flag, json, parseCoord, unavailable, withCacheStatus, type Env } from './support.ts';

export const APP_VERSION = '1.0.0';

/**
 * MET Norway requires an identifying User-Agent with a contact. Prefer the configured value;
 * otherwise identify the app by its own site, using only a well-formed host name.
 */
export function metUserAgent(env: Env, url: URL | null): string {
  const version = env.APP_VERSION ?? APP_VERSION;
  if (env.MET_USER_AGENT) return env.MET_USER_AGENT;
  const host = url?.host ?? '';
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `KajoAurora/${version} (+https://${host})` : `KajoAurora/${version}`;
}

/* ------------------------------------------------------------------ /api/space-weather */

export async function spaceWeatherRoute(ctx: ExecutionContext): Promise<Response> {
  const now = new Date();
  const [sw, kp, mag, alerts] = await Promise.allSettled([
    cached('sw:rtsw', 60, 3600, () => fetchSolarWind(), ctx),
    cached('sw:kp', 300, 6 * 3600, () => fetchKp(), ctx),
    cached('sw:fmi-mag', 120, 3600, () => fetchMagnetometers(now), ctx),
    cached('sw:alerts', 600, 6 * 3600, () => fetchAlerts(now), ctx),
  ]);
  const statuses: SourceStatus[] = [];
  const body: SpaceWeatherResponse = { generatedAt: now.toISOString(), solarWind: null, kp: null, magnetometers: null, alerts: [], statuses };
  if (sw.status === 'fulfilled') {
    body.solarWind = { ...sw.value.value, status: withCacheStatus(sw.value.value.status, sw.value) };
    statuses.push(body.solarWind.status);
  } else statuses.push(unavailable('noaa-rtsw', 'NOAA real-time solar wind', 'NOAA SWPC', sw.reason));
  if (kp.status === 'fulfilled') {
    body.kp = { ...kp.value.value, status: withCacheStatus(kp.value.value.status, kp.value) };
    statuses.push(body.kp.status);
  } else statuses.push(unavailable('noaa-kp', 'NOAA planetary Kp', 'NOAA SWPC', kp.reason));
  if (mag.status === 'fulfilled') {
    body.magnetometers = { ...mag.value.value, status: withCacheStatus(mag.value.value.status, mag.value) };
    statuses.push(body.magnetometers.status);
  } else statuses.push(unavailable('fmi-magnetometers', 'FMI ground magnetometers', 'Finnish Meteorological Institute', mag.reason));
  if (alerts.status === 'fulfilled') body.alerts = alerts.value.value;
  // Never let shared caches keep a total outage around.
  const anyData = body.solarWind || body.kp || body.magnetometers;
  return json(body, { maxAge: anyData ? 30 : 0 });
}

/* ------------------------------------------------------------------ /api/ovation */

export async function ovationRoute(ctx: ExecutionContext): Promise<Response> {
  try {
    const r = await cached('ovation', 120, 90 * 60, () => fetchOvation(), ctx);
    const status = withCacheStatus(r.value.status, r);
    const body: OvationResponse = { generatedAt: new Date().toISOString(), ovation: { ...r.value, status }, status };
    return json(body, { maxAge: 60 });
  } catch (e) {
    const status = unavailable('noaa-ovation', 'NOAA OVATION aurora model', 'NOAA SWPC', e);
    return json({ generatedAt: new Date().toISOString(), ovation: null, status } satisfies OvationResponse, { maxAge: 0 });
  }
}

/* ------------------------------------------------------------------ /api/weather */

export async function weatherRoute(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const lat = parseCoord(url.searchParams.get('lat'), -90, 90);
  const lon = parseCoord(url.searchParams.get('lon'), -180, 180);
  if (lat === null || lon === null) return errorJson(400, 'lat and lon are required decimal degrees.');
  if (!inSupportedArea({ lat, lon })) return errorJson(422, 'Location outside the supported Nordic area.');
  // Privacy + cache efficiency: upstream providers only ever see a ~5 km rounded point.
  const p = { lat: roundCoord(lat, SERVER_COORD_STEP), lon: roundCoord(lon, SERVER_COORD_STEP) };
  const key = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
  const now = new Date();
  const useOm = flag(env.OPEN_METEO_ENABLED, true);
  // MET Norway terms: identify the application and a contact point (website or e-mail).
  const ua = metUserAgent(env, url);

  const tasks = await Promise.allSettled([
    ua ? cached(`wx:metno:${key}`, 1800, 6 * 3600, () => fetchLocationforecast(p, ua), ctx) : Promise.reject(new ConfigNotice('MET Norway is not configured on this deployment.')),
    useOm ? cached(`wx:om:${key}`, 1800, 6 * 3600, () => fetchPointForecast(p, { apiKey: env.OPEN_METEO_API_KEY }), ctx) : Promise.reject(new ConfigNotice('Open-Meteo is disabled by configuration.')),
    regionFor(p)?.id === 'fi' ? cached(`wx:fmi-obs:${key}`, 600, 3600, () => fetchNearestObservation(p, now), ctx) : Promise.resolve(null),
  ]);

  const models: WeatherModelSeries[] = [];
  const statuses: SourceStatus[] = [];
  let timezone: string | null = null;
  const [metno, om, obs] = tasks;
  if (metno.status === 'fulfilled') {
    models.push(metno.value.value.series);
    statuses.push(withCacheStatus(metno.value.value.status, metno.value));
  } else statuses.push(unavailable('metno-locationforecast', 'MET Norway Locationforecast (MEPS)', 'MET Norway', metno.reason));
  if (om.status === 'fulfilled') {
    models.push(...om.value.value.series);
    statuses.push(...om.value.value.statuses.map((s) => withCacheStatus(s, om.value)));
    timezone = om.value.value.timezone;
  } else {
    for (const m of OM_MODELS) statuses.push(unavailable(`om-${m.id}`, m.label, 'Open-Meteo', om.reason));
  }
  let observation = null;
  if (obs.status === 'fulfilled' && obs.value) {
    observation = obs.value.value;
    statuses.push({
      id: 'fmi-observation',
      label: observation ? `FMI observation · ${observation.stationName}` : 'FMI weather observation',
      provider: 'Finnish Meteorological Institute',
      state: observation ? 'ok' : 'unavailable',
      dataTime: observation?.time ?? null,
      fetchedAt: new Date(obs.value.storedAt).toISOString(),
      notes: observation ? [] : ['No FMI station with recent data within 60 km.'],
    });
  } else if (obs.status === 'rejected') {
    statuses.push(unavailable('fmi-observation', 'FMI weather observation', 'Finnish Meteorological Institute', obs.reason));
  }
  const weather: WeatherInputs = { models, observation, timezone, statuses };
  const body: WeatherResponse = { generatedAt: now.toISOString(), location: p, weather };
  return json(body, { maxAge: models.length ? 300 : 0 });
}

/* ------------------------------------------------------------------ /api/cloud-grid */

export async function cloudGridRoute(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const regionId = url.searchParams.get('region') ?? 'fi';
  const region = regionId === 'fi' ? FINLAND : null;
  if (!region) return errorJson(404, 'Unknown region.');
  if (!flag(env.OPEN_METEO_ENABLED, true)) {
    const status = unavailable('om-grid', 'Regional cloud grid', 'Open-Meteo', new ConfigNotice('Open-Meteo is disabled by configuration.'));
    return json({ generatedAt: new Date().toISOString(), regionId, grid: null, status } satisfies CloudGridResponse);
  }
  try {
    const r = await cached(
      `grid:${region.id}`,
      3600,
      6 * 3600,
      async () => {
        const series = await fetchGrid(region.gridPlaces, { apiKey: env.OPEN_METEO_API_KEY }, 30);
        if (series.length !== region.gridPlaces.length) throw new Error(`Grid size mismatch (${series.length}/${region.gridPlaces.length})`);
        const time = series[0]?.time ?? [];
        const grid: CloudGrid = {
          places: region.gridPlaces.map((p) => ({ ...p, gridId: p.id })),
          time,
          models: GRID_MODELS.map((m) => ({
            id: `om-${m}`,
            label: OM_MODELS.find((x) => x.id === m)?.label ?? m,
            cloudTotal: series.map((s) => s.cloudTotal[m] ?? []),
            cloudHigh: null,
          })),
          windGust: series.map((s) => s.windGust ?? time.map(() => null)),
          snowfall: series.map((s) => s.snowfall ?? time.map(() => null)),
          fetchedAt: new Date().toISOString(),
        };
        return grid;
      },
      ctx,
    );
    const status = withCacheStatus(
      {
        id: 'om-grid',
        label: `Regional cloud forecast (${region.gridPlaces.length} places)`,
        provider: 'Open-Meteo',
        state: 'ok',
        dataTime: r.value.time[0] ?? null,
        notes: ['Models: MET Nordic 1 km and ECMWF IFS 0.25°.'],
      },
      r,
    );
    return json({ generatedAt: new Date().toISOString(), regionId, grid: r.value, status } satisfies CloudGridResponse, { maxAge: 600 });
  } catch (e) {
    const status = unavailable('om-grid', 'Regional cloud grid', 'Open-Meteo', e);
    return json({ generatedAt: new Date().toISOString(), regionId, grid: null, status } satisfies CloudGridResponse, { maxAge: 0 });
  }
}

/* ------------------------------------------------------------------ /api/geocode */

export async function geocodeRoute(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  // Normalise to keep cache keys (and upstream quota) bounded.
  const q = (url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ');
  if (q.length < 2 || q.length > 80) return errorJson(400, 'Query must be 2–80 characters.');
  if (!flag(env.OPEN_METEO_ENABLED, true)) return json({ results: [], source: 'disabled' } satisfies GeocodeResponse);
  const countryRaw = url.searchParams.get('country');
  if (countryRaw !== null && !/^[A-Za-z]{2}$/.test(countryRaw)) return errorJson(400, 'country must be a two-letter ISO code.');
  const country = countryRaw ? countryRaw.toUpperCase() : undefined;
  try {
    const r = await cached(`geo:${country ?? '*'}:${q.toLowerCase()}`, 86400, 86400, () => geocode(q, { apiKey: env.OPEN_METEO_API_KEY }, country), ctx);
    const results = r.value.filter((x) => inSupportedArea(x));
    return json({ results, source: 'Open-Meteo Geocoding (GeoNames)' } satisfies GeocodeResponse, { maxAge: 3600 });
  } catch (e) {
    console.error('geocode failed', e instanceof Error ? redact(e.message) : 'unknown');
    return errorJson(502, 'Online place search is unavailable right now.');
  }
}

/* ------------------------------------------------------------------ /api/health */

export function healthRoute(env: Env): Response {
  const body: HealthResponse = {
    ok: true,
    time: new Date().toISOString(),
    version: env.APP_VERSION ?? APP_VERSION,
    features: {
      reports: flag(env.REPORTS_ENABLED) && !!env.DB,
      archive: flag(env.ARCHIVE_ENABLED) && !!env.DB,
      openMeteo: flag(env.OPEN_METEO_ENABLED, true),
      metno: true,
      metnoContactConfigured: !!env.MET_USER_AGENT,
    },
  };
  return json(body);
}
