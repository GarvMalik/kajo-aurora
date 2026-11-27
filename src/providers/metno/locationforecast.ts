import { z } from 'zod';
import type { GeoPoint, SourceStatus, WeatherModelSeries } from '../../engine/types.ts';
import { fetchWithRetry, readText, UpstreamError, type FetchOptions } from '../http.ts';

/**
 * MET Norway Locationforecast 2.0 ("complete"). For the Nordic region it is based on the
 * MetCoOp MEPS 2.5 km ensemble (operated jointly by MET Norway, SMHI, FMI and others),
 * updated hourly; beyond ~2.5 days it is 6-hourly ECMWF.
 * Licence: NLOD 2.0 / CC BY 4.0 — "Data from MET Norway". Commercial use permitted.
 * Terms: identifying User-Agent required; ≤ 4 decimals in coordinates; ≤ 20 req/s total;
 * honour Expires / If-Modified-Since; browsers should go through a proxy (this Worker).
 */
export const METNO_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/complete';

const num = z.number().nullable().optional();
const Details = z.looseObject({
  air_temperature: num,
  apparent_air_temperature: num,
  cloud_area_fraction: num,
  cloud_area_fraction_low: num,
  cloud_area_fraction_medium: num,
  cloud_area_fraction_high: num,
  fog_area_fraction: num,
  relative_humidity: num,
  wind_speed: num,
  wind_speed_of_gust: num,
  wind_from_direction: num,
});
const Step = z.looseObject({
  time: z.string(),
  data: z.looseObject({
    instant: z.looseObject({ details: Details }),
    next_1_hours: z
      .looseObject({
        summary: z.looseObject({ symbol_code: z.string() }).optional(),
        details: z.looseObject({ precipitation_amount: num, probability_of_precipitation: num }).optional(),
      })
      .optional(),
  }),
});
const Schema = z.looseObject({
  properties: z.looseObject({
    meta: z.looseObject({ updated_at: z.string() }),
    timeseries: z.array(Step),
  }),
});

export function parseLocationforecast(json: unknown, fetchedAt: string): { series: WeatherModelSeries; status: SourceStatus } {
  const parsed = Schema.safeParse(json);
  if (!parsed.success) throw new UpstreamError(`MET Norway: unexpected format (${parsed.error.issues[0]?.message ?? 'schema'})`, null, METNO_URL);
  const { meta, timeseries } = parsed.data.properties;
  // Only use hourly steps: after ~60 h the product switches to 6-hourly values, which we do
  // not interpolate (cloud cover cannot be meaningfully interpolated over 6 hours).
  const hourly = timeseries.filter((s, i, arr) => {
    const next = arr[i + 1];
    return s.data.next_1_hours !== undefined || (next !== undefined && Date.parse(next.time) - Date.parse(s.time) === 3600_000);
  });
  const g = <K extends keyof z.infer<typeof Details>>(k: K) => hourly.map((s) => (s.data.instant.details[k] as number | null | undefined) ?? null);
  const series: WeatherModelSeries = {
    id: 'metno-locationforecast',
    label: 'MET Norway · MEPS 2.5 km',
    provider: 'MET Norway',
    issuedAt: new Date(meta.updated_at).toISOString(),
    resolutionKm: 2.5,
    time: hourly.map((s) => new Date(s.time).toISOString()),
    cloudTotal: g('cloud_area_fraction'),
    cloudLow: g('cloud_area_fraction_low'),
    cloudMid: g('cloud_area_fraction_medium'),
    cloudHigh: g('cloud_area_fraction_high'),
    fog: g('fog_area_fraction'),
    visibility: null,
    temperature: g('air_temperature'),
    apparentTemperature: g('apparent_air_temperature'),
    humidity: g('relative_humidity'),
    windSpeed: g('wind_speed'),
    windGust: g('wind_speed_of_gust'),
    windDirection: g('wind_from_direction'),
    precipitation: hourly.map((s) => s.data.next_1_hours?.details?.precipitation_amount ?? null),
    precipitationProbability: hourly.map((s) => s.data.next_1_hours?.details?.probability_of_precipitation ?? null),
    snowfall: null,
    symbol: hourly.map((s) => s.data.next_1_hours?.summary?.symbol_code ?? null),
  };
  return {
    series,
    status: {
      id: series.id,
      label: 'MET Norway Locationforecast (MEPS)',
      provider: 'MET Norway',
      state: hourly.length > 0 ? 'ok' : 'unavailable',
      dataTime: series.issuedAt,
      fetchedAt,
      notes: [`Hourly values for ${hourly.length} h.`],
    },
  };
}

export async function fetchLocationforecast(p: GeoPoint, userAgent: string, opts: FetchOptions = {}): Promise<{ series: WeatherModelSeries; status: SourceStatus }> {
  if (!userAgent || /example|changeme/i.test(userAgent)) {
    throw new UpstreamError('MET Norway requires an identifying User-Agent (set MET_USER_AGENT).', null, METNO_URL);
  }
  // MET Norway rejects more than 4 decimals.
  const url = `${METNO_URL}?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  const res = await fetchWithRetry(url, { timeoutMs: 8000, ...opts, headers: { 'User-Agent': userAgent, ...(opts.headers ?? {}) } });
  let json: unknown;
  try {
    json = JSON.parse(await readText(res, url));
  } catch (e) {
    throw e instanceof UpstreamError ? e : new UpstreamError('MET Norway: invalid JSON', res.status, url);
  }
  return parseLocationforecast(json, new Date().toISOString());
}
