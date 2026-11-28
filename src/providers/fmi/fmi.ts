import type { GeoPoint, MagnetometerData, MagnetometerStation, WeatherObservation } from '../../engine/types.ts';
import { distanceKm, geomagnetic } from '../../engine/geo/geo.ts';
import { fetchText, type FetchOptions } from '../http.ts';

/**
 * Finnish Meteorological Institute open data (WFS 2.0). Licence: CC BY 4.0.
 * Limits observed in response headers (2026-11-27): 1000 requests / 5 min, 50 000 / day.
 */
export const FMI_WFS = 'https://opendata.fmi.fi/wfs';
const PROVIDER = 'Finnish Meteorological Institute';

function wfsUrl(storedQuery: string, params: Record<string, string>): string {
  const q = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'getFeature', storedquery_id: storedQuery, ...params });
  return `${FMI_WFS}?${q.toString()}`;
}

const isoMinute = (d: Date) => d.toISOString().slice(0, 16) + ':00Z';

/* ------------------------------------------------------------------ Magnetometers */

/**
 * FMI IMAGE magnetometer stations in the open-data feed and their auroral RX thresholds.
 * Published thresholds (FMI Auroras Now! service, Kauristie et al. 2016, doi:10.5194/gi-5-253-2016):
 *   KEV 326 nT, MUO 303 nT, OUJ 167 nT, HAN 77 nT, NUR 64 nT.
 * When the hourly range of the north component exceeds the threshold, auroras are seen
 * near the station with >80 % probability (camera statistics). Thresholds for other
 * stations are interpolated linearly in geomagnetic latitude and marked as such.
 */
const PUBLISHED: Record<string, number> = { KEV: 326, MUO: 303, OUJ: 167, HAN: 77, NUR: 64 };

export const FMI_MAGNETOMETERS: { code: string; name: string; lat: number; lon: number }[] = [
  { code: 'KEV', name: 'Kevo', lat: 69.75637, lon: 27.00678 },
  { code: 'KIL', name: 'Kilpisjärvi', lat: 69.058, lon: 20.7747 },
  { code: 'IVA', name: 'Ivalo', lat: 68.559, lon: 27.289 },
  { code: 'MUO', name: 'Muonio', lat: 68.0224, lon: 23.5201 },
  { code: 'PEL', name: 'Pello', lat: 66.9042, lon: 24.0798 },
  { code: 'RAN', name: 'Ranua', lat: 65.89567, lon: 26.40917 },
  { code: 'OUJ', name: 'Oulujärvi', lat: 64.5107, lon: 27.2267 },
  { code: 'MEK', name: 'Mekrijärvi', lat: 62.774, lon: 30.968 },
  { code: 'HAN', name: 'Hankasalmi', lat: 62.254, lon: 26.5965 },
  { code: 'NUR', name: 'Nurmijärvi', lat: 60.508, lon: 24.655 },
];

export function stationThreshold(code: string, lat: number, lon: number): { threshold: number; published: boolean } {
  const pub = PUBLISHED[code];
  if (pub !== undefined) return { threshold: pub, published: true };
  const pts = FMI_MAGNETOMETERS.filter((s) => PUBLISHED[s.code] !== undefined)
    .map((s) => ({ m: geomagnetic(s).mlat, t: PUBLISHED[s.code]! }))
    .sort((a, b) => a.m - b.m);
  const m = geomagnetic({ lat, lon }).mlat;
  if (m <= pts[0]!.m) return { threshold: pts[0]!.t, published: false };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (m <= b.m) return { threshold: Math.round(a.t + ((m - a.m) / (b.m - a.m)) * (b.t - a.t)), published: false };
  }
  return { threshold: pts[pts.length - 1]!.t, published: false };
}

const tag = (xml: string, name: string): string | null => {
  const open = xml.indexOf(`<${name}>`);
  if (open < 0) return null;
  const close = xml.indexOf(`</${name}>`, open);
  return close < 0 ? null : xml.slice(open + name.length + 2, close);
};

/**
 * Parse the "simple" feature format into per-station X-component samples. The XML is split
 * per <wfs:member> so a field can never be read from a neighbouring element, and empty or
 * non-numeric values are rejected (Number('') would otherwise become a false 0 nT sample).
 */
export function parseMagnetometers(xml: string, fetchedAt: string): MagnetometerData {
  const byStation = new Map<string, { time: string; x: number }[]>();
  for (const member of xml.split('<wfs:member>').slice(1)) {
    const name = tag(member, 'BsWfs:ParameterName');
    if (!name || !name.startsWith('MAGNX')) continue;
    const raw = (tag(member, 'BsWfs:ParameterValue') ?? '').trim();
    if (raw === '' || raw.toLowerCase() === 'nan') continue;
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    const pos = (tag(member, 'gml:pos') ?? '').trim().split(/\s+/).map(Number);
    const time = (tag(member, 'BsWfs:Time') ?? '').trim();
    if (pos.length < 2 || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1]) || !time || !Number.isFinite(Date.parse(time))) continue;
    const key = `${pos[0]!.toFixed(3)},${pos[1]!.toFixed(3)}`;
    const arr = byStation.get(key) ?? [];
    arr.push({ time, x: v });
    byStation.set(key, arr);
  }
  const stations: MagnetometerStation[] = [];
  for (const [key, samples] of byStation) {
    const [lat, lon] = key.split(',').map(Number) as [number, number];
    const known = FMI_MAGNETOMETERS.reduce((best, s) => (distanceKm(s, { lat, lon }) < distanceKm(best, { lat, lon }) ? s : best));
    if (distanceKm(known, { lat, lon }) > 5) continue;
    samples.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    const latest = samples[samples.length - 1]!;
    const windowStart = Date.parse(latest.time) - 60 * 60_000;
    const hour = samples.filter((s) => Date.parse(s.time) >= windowStart);
    const xs = hour.map((s) => s.x);
    const rx = xs.length >= 45 ? Math.max(...xs) - Math.min(...xs) : null;
    const { threshold, published } = stationThreshold(known.code, known.lat, known.lon);
    stations.push({
      code: known.code,
      name: known.name,
      lat: known.lat,
      lon: known.lon,
      rx: rx === null ? null : Math.round(rx * 10) / 10,
      threshold,
      thresholdPublished: published,
      latestTime: new Date(latest.time).toISOString(),
      samples: hour.length,
    });
  }
  stations.sort((a, b) => b.lat - a.lat);
  const latest = stations.map((s) => s.latestTime).filter((t): t is string => !!t).sort().at(-1) ?? null;
  return {
    stations,
    status: {
      id: 'fmi-magnetometers',
      label: 'FMI ground magnetometers (IMAGE network)',
      provider: PROVIDER,
      state: stations.length === 0 ? 'unavailable' : 'ok',
      dataTime: latest,
      fetchedAt,
      notes: stations.length ? [] : ['No magnetometer stations reported data.'],
    },
  };
}

export async function fetchMagnetometers(now: Date, opts: FetchOptions = {}): Promise<MagnetometerData> {
  const url = wfsUrl('fmi::observations::magnetometer::simple', {
    starttime: isoMinute(new Date(now.getTime() - 65 * 60_000)),
    endtime: isoMinute(now),
    timestep: '1',
    parameters: 'MAGNX_PT1M_AVG',
  });
  const { text } = await fetchText(url, { timeoutMs: 10000, ...opts });
  return parseMagnetometers(text, new Date().toISOString());
}

/* ------------------------------------------------------------------ Weather observations */

/** Parse fmi::observations::weather::multipointcoverage into the latest record per station. */
export function parseObservations(xml: string, origin: GeoPoint): WeatherObservation[] {
  const fields = [...xml.matchAll(/<swe:field name="([^"]+)"/g)].map((m) => m[1]!);
  const stations = [...xml.matchAll(/<gml:Point gml:id="point-(\d+)"[\s\S]*?<gml:name>([^<]*)<\/gml:name>\s*<gml:pos>\s*([-\d.]+)\s+([-\d.]+)\s*<\/gml:pos>/g)].map(
    (m) => ({ id: m[1]!, name: m[2]!, lat: Number(m[3]), lon: Number(m[4]) }),
  );
  const posBlock = /<gmlcov:positions>([\s\S]*?)<\/gmlcov:positions>/.exec(xml)?.[1] ?? '';
  const valBlock = /<gml:doubleOrNilReasonTupleList>([\s\S]*?)<\/gml:doubleOrNilReasonTupleList>/.exec(xml)?.[1] ?? '';
  const positions = posBlock.trim().split(/\n/).map((l) => l.trim().split(/\s+/).map(Number));
  const values = valBlock.trim().split(/\n/).map((l) => l.trim().split(/\s+/).map(Number));
  const latest = new Map<string, WeatherObservation>();
  const idx = (name: string) => fields.indexOf(name);
  const pick = (row: number[], name: string) => {
    const i = idx(name);
    const v = i >= 0 ? row[i] : undefined;
    return v === undefined || !Number.isFinite(v) ? null : v;
  };
  positions.forEach((p, k) => {
    const [lat, lon, epoch] = p as [number, number, number];
    const row = values[k];
    if (!row || !Number.isFinite(epoch)) return;
    const st = stations.find((s) => Math.abs(s.lat - lat) < 1e-4 && Math.abs(s.lon - lon) < 1e-4);
    if (!st) return;
    const obs: WeatherObservation = {
      stationName: st.name,
      stationId: st.id,
      lat,
      lon,
      distanceKm: Math.round(distanceKm(origin, { lat, lon }) * 10) / 10,
      time: new Date(epoch * 1000).toISOString(),
      cloudOktas: pick(row, 'n_man'),
      visibilityM: pick(row, 'vis'),
      temperature: pick(row, 't2m'),
      windSpeed: pick(row, 'ws_10min'),
      windGust: pick(row, 'wg_10min'),
      presentWeather: pick(row, 'wawa'),
    };
    const prev = latest.get(st.id);
    // Keep the latest record that actually reports cloud amount, else the latest record,
    // preserving recent wind/temperature values if the newest cloud row omitted them.
    if (!prev || (obs.cloudOktas !== null && (prev.cloudOktas === null || obs.time > prev.time)) || (prev.cloudOktas === null && obs.time > prev.time)) {
      latest.set(st.id, {
        ...obs,
        temperature: obs.temperature ?? prev?.temperature ?? null,
        windSpeed: obs.windSpeed ?? prev?.windSpeed ?? null,
        windGust: obs.windGust ?? prev?.windGust ?? null,
      });
    } else if (prev) {
      latest.set(st.id, {
        ...prev,
        temperature: prev.temperature ?? obs.temperature,
        windSpeed: prev.windSpeed ?? obs.windSpeed,
        windGust: prev.windGust ?? obs.windGust,
      });
    }
  });
  return [...latest.values()].sort((a, b) => a.distanceKm - b.distanceKm);
}

/** Nearest station (≤ 60 km) with a recent cloud observation, if any. */
export async function fetchNearestObservation(p: GeoPoint, now: Date, opts: FetchOptions = {}): Promise<WeatherObservation | null> {
  // ±62 km box: longitude degrees shrink with latitude (only ~38 km per degree at 70°N).
  const dLat = 0.56;
  const dLon = Math.min(3, 0.56 / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)));
  const bbox = [p.lon - dLon, p.lat - dLat, p.lon + dLon, p.lat + dLat].map((v) => v.toFixed(2)).join(',');
  const url = wfsUrl('fmi::observations::weather::multipointcoverage', {
    bbox,
    starttime: isoMinute(new Date(now.getTime() - 90 * 60_000)),
    parameters: 't2m,n_man,vis,ws_10min,wg_10min,wawa',
  });
  const { text } = await fetchText(url, { timeoutMs: 8000, ...opts });
  const list = parseObservations(text, p).filter((o) => o.distanceKm <= 60);
  const chosen = list.find((o) => o.cloudOktas !== null) ?? list[0] ?? null;
  if (!chosen) return null;
  if (chosen.windSpeed === null) {
    const withWind = list.find((o) => o.distanceKm <= 40 && o.windSpeed !== null);
    if (withWind) return { ...chosen, windSpeed: withWind.windSpeed, windGust: chosen.windGust ?? withWind.windGust };
  }
  return chosen;
}
