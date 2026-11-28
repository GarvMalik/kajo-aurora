import type { KpData, KpPoint, OvationGrid, SolarWindData, SolarWindSample, SourceStatus } from '../../engine/types.ts';
import { fetchJson, fetchJsonArrayHead, fetchWithRetry, readBytes, UpstreamError, type FetchOptions } from '../http.ts';

/**
 * NOAA Space Weather Prediction Center adapters.
 * Data: US Government work, public domain. Endpoints verified 2026-11-27 (see DATA_SOURCES_AND_LICENSING.md).
 */
export const SWPC_BASE = 'https://services.swpc.noaa.gov';
export const SWPC_URLS = {
  ovation: `${SWPC_BASE}/json/ovation_aurora_latest.json`,
  rtswMag: `${SWPC_BASE}/json/rtsw/rtsw_mag_1m.json`,
  rtswWind: `${SWPC_BASE}/json/rtsw/rtsw_wind_1m.json`,
  kpForecast: `${SWPC_BASE}/products/noaa-planetary-k-index-forecast.json`,
  kp1m: `${SWPC_BASE}/json/planetary_k_index_1m.json`,
  alerts: `${SWPC_BASE}/products/alerts.json`,
} as const;

const PROVIDER = 'NOAA SWPC';

/** NOAA time tags lack a zone designator but are UTC. */
export function noaaTime(tag: string): string {
  const t = tag.trim().replace(' ', 'T');
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(t) ? t : `${t}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`Bad NOAA time tag: ${tag}`);
  return d.toISOString();
}

/* ------------------------------------------------------------------ OVATION */

const NORTH_LAT_START = 30;

/**
 * Parse the OVATION JSON without materialising 65 160 small arrays: one pass over the raw
 * bytes (no UTF-8 decoding, no allocations per entry), tracking bracket depth so the
 * coordinates array is delimited structurally. Only the northern hemisphere from 30°N is
 * kept. A cold parse of the ~900 kB file takes ~6–7 ms, inside the Workers free plan's
 * 10 ms CPU budget.
 */
export function parseOvation(input: string | Uint8Array, fetchedAt: string): OvationGrid {
  const b = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const head = new TextDecoder().decode(b.subarray(0, 4096));
  const obsRaw = /"Observation Time"\s*:\s*"([^"]+)"/.exec(head)?.[1];
  const fcRaw = /"Forecast Time"\s*:\s*"([^"]+)"/.exec(head)?.[1];
  if (!obsRaw || !fcRaw) throw new UpstreamError('OVATION: missing time stamps', null, SWPC_URLS.ovation);
  const observationTime = noaaTime(obsRaw);
  const forecastTime = noaaTime(fcRaw);
  const keyChars = head.indexOf('"coordinates"');
  if (keyChars < 0) throw new UpstreamError('OVATION: missing coordinates', null, SWPC_URLS.ovation);
  // The header is ASCII, so the character offset equals the byte offset.
  const outer = b.indexOf(91 /* [ */, keyChars);
  if (outer < 0) throw new UpstreamError('OVATION: malformed coordinates', null, SWPC_URLS.ovation);

  const nLat = 91 - NORTH_LAT_START;
  const nLon = 360;
  const values = new Array<number>(nLat * nLon).fill(0);
  const n = b.length;
  let depth = 0;
  let field = 0;
  let num = 0;
  let neg = false;
  let inNum = false;
  let lon = 0;
  let lat = 0;
  let count = 0;
  let closed = false;
  for (let i = outer; i < n; i++) {
    const c = b[i]!;
    if (c >= 48 && c <= 57) {
      num = num * 10 + (c - 48);
      inNum = true;
      continue;
    }
    if (c === 45) {
      neg = true;
      continue;
    }
    if (c === 46) {
      // Fractional parts are not expected; skip them conservatively.
      while (i + 1 < n && b[i + 1]! >= 48 && b[i + 1]! <= 57) i++;
      continue;
    }
    if (inNum) {
      const v = neg ? -num : num;
      if (field === 0) lon = v;
      else if (field === 1) lat = v;
      else if (field === 2 && lat >= NORTH_LAT_START && lat <= 90 && lon >= 0 && lon < nLon) values[(lat - NORTH_LAT_START) * nLon + lon] = v;
      field++;
      num = 0;
      neg = false;
      inNum = false;
    }
    if (c === 91) {
      depth++;
      if (depth === 2) field = 0;
    } else if (c === 93) {
      if (depth === 2 && field === 3) count++;
      depth--;
      if (depth === 0) {
        closed = true;
        break;
      }
    }
  }
  const complete = closed && count === 65160;
  const status: SourceStatus = {
    id: 'noaa-ovation',
    label: 'NOAA OVATION aurora model',
    provider: PROVIDER,
    state: complete ? 'ok' : count > 10000 ? 'degraded' : 'unavailable',
    dataTime: observationTime,
    fetchedAt,
    notes: complete ? [] : [`Unexpected grid (${count} points${closed ? '' : ', truncated'}).`],
  };
  return { observationTime, forecastTime, latStart: NORTH_LAT_START, nLat, nLon, values, status };
}

export async function fetchOvation(opts: FetchOptions = {}): Promise<OvationGrid> {
  const res = await fetchWithRetry(SWPC_URLS.ovation, { timeoutMs: 12000, ...opts });
  const bytes = await readBytes(res, SWPC_URLS.ovation);
  return parseOvation(bytes, new Date().toISOString());
}

/* ------------------------------------------------------------------ Real-time solar wind */

interface RtswMag {
  time_tag: string;
  active: boolean;
  source: string;
  bt: number | null;
  bz_gsm: number | null;
  by_gsm: number | null;
  overall_quality?: number | null;
}
interface RtswWind {
  time_tag: string;
  active: boolean;
  source: string;
  proton_speed: number | null;
  proton_density: number | null;
  overall_quality?: number | null;
}

const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Merge NOAA RTSW magnetometer + plasma records from the spacecraft NOAA flags as
 * "active" (in 2026: SOLAR-1 (SWFO-L1), with IMAP and ACE as backups). Records with
 * a non-zero quality flag are dropped.
 */
export function mergeSolarWind(mag: RtswMag[], wind: RtswWind[], fetchedAt: string, windowMinutes = 180): SolarWindData {
  const activeMag = mag.filter((r) => r && r.active === true && (r.overall_quality ?? 0) === 0);
  const activeWind = wind.filter((r) => r && r.active === true && (r.overall_quality ?? 0) === 0);
  const source = activeMag[0]?.source ?? activeWind[0]?.source ?? null;
  const byMinute = new Map<string, SolarWindSample>();
  // A malformed row is skipped rather than aborting the whole feed.
  const key = (tag: unknown): string | null => {
    if (typeof tag !== 'string') return null;
    try {
      return noaaTime(tag).slice(0, 16);
    } catch {
      return null;
    }
  };
  for (const r of activeMag) {
    const k = key(r.time_tag);
    if (!k) continue;
    const s = byMinute.get(k) ?? { time: `${k}:00.000Z` };
    s.bt = finiteOrNull(r.bt);
    s.bz = finiteOrNull(r.bz_gsm);
    s.by = finiteOrNull(r.by_gsm);
    byMinute.set(k, s);
  }
  for (const r of activeWind) {
    const k = key(r.time_tag);
    if (!k) continue;
    const s = byMinute.get(k) ?? { time: `${k}:00.000Z` };
    // NOAA uses negative fill values for missing plasma moments.
    const sp = finiteOrNull(r.proton_speed);
    const de = finiteOrNull(r.proton_density);
    s.speed = sp !== null && sp > 0 ? sp : null;
    s.density = de !== null && de >= 0 ? de : null;
    byMinute.set(k, s);
  }
  const samples = [...byMinute.values()].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const latestMs = samples.length ? Date.parse(samples[samples.length - 1]!.time) : 0;
  const trimmed = samples.filter((s) => Date.parse(s.time) > latestMs - windowMinutes * 60_000);
  const notes: string[] = [];
  if (!source) notes.push('NOAA did not flag any spacecraft as the active real-time source.');
  if (activeMag.length === 0) notes.push('Interplanetary magnetic field data missing.');
  if (activeWind.length === 0) notes.push('Solar wind plasma data missing.');
  return {
    source,
    samples: trimmed,
    status: {
      id: 'noaa-rtsw',
      label: `NOAA real-time solar wind${source ? ` (${source})` : ''}`,
      provider: PROVIDER,
      state: trimmed.length === 0 ? 'unavailable' : notes.length ? 'degraded' : 'ok',
      dataTime: trimmed.length ? trimmed[trimmed.length - 1]!.time : null,
      fetchedAt,
      notes,
    },
  };
}

export async function fetchSolarWind(opts: FetchOptions = {}): Promise<SolarWindData> {
  // Files are newest-first and interleave 3 spacecraft; ~350 kB ≈ the latest 3 hours.
  // Either feed may fail on its own; partial data are reported as degraded, not lost.
  const [mag, wind] = await Promise.allSettled([
    fetchJsonArrayHead<RtswMag>(SWPC_URLS.rtswMag, 320_000, opts),
    fetchJsonArrayHead<RtswWind>(SWPC_URLS.rtswWind, 520_000, opts),
  ]);
  if (mag.status === 'rejected' && wind.status === 'rejected') throw mag.reason;
  return mergeSolarWind(mag.status === 'fulfilled' ? mag.value : [], wind.status === 'fulfilled' ? wind.value : [], new Date().toISOString());
}

/* ------------------------------------------------------------------ Kp */

interface KpForecastRow {
  time_tag: string;
  kp: number;
  observed: string;
}
interface Kp1mRow {
  time_tag: string;
  estimated_kp: number;
}

export function parseKp(forecast: KpForecastRow[], oneMinute: Kp1mRow[] | null, fetchedAt: string): KpData {
  const blocks: KpPoint[] = [];
  for (const r of forecast) {
    const kp = finiteOrNull(r?.kp);
    if (kp === null || typeof r.time_tag !== 'string') continue;
    let time: string;
    try {
      time = noaaTime(r.time_tag);
    } catch {
      continue;
    }
    let kind: KpPoint['kind'] = r.observed === 'observed' ? 'observed' : r.observed === 'estimated' ? 'estimated' : 'predicted';
    // NOAA labels all of today's unobserved blocks "estimated"; a block that has not started yet is a prediction.
    if (kind === 'estimated' && Date.parse(time) > Date.parse(fetchedAt)) kind = 'predicted';
    blocks.push({ time, kp, kind });
  }
  blocks.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  // 1-minute Kp estimates: NOAA resets the estimate to 0 at the start of each 3-hour UTC block
  // (00, 03, 06 … 21 UTC). Ignore 0 values in the first 30 min of a 3-hour block, and take the
  // maximum over the last 60 minutes so transient resets never show a false "Kp 0.0".
  const valid1m: { time: string; ms: number; kp: number }[] = [];
  for (const r of oneMinute ?? []) {
    const kp = finiteOrNull(r?.estimated_kp);
    if (kp === null || typeof r?.time_tag !== 'string') continue;
    let time: string;
    try {
      time = noaaTime(r.time_tag);
    } catch {
      continue;
    }
    const d = new Date(time);
    const ms = d.getTime();
    if (kp === 0 && d.getUTCHours() % 3 === 0 && d.getUTCMinutes() < 30) continue;
    valid1m.push({ time, ms, kp });
  }
  valid1m.sort((a, b) => a.ms - b.ms);
  let estimatedNow: { time: string; kp: number } | null = null;
  if (valid1m.length) {
    const latest = valid1m[valid1m.length - 1]!;
    const window60 = valid1m.filter((r) => latest.ms - r.ms <= 60 * 60_000);
    const peak = window60.reduce((best, r) => (r.kp > best.kp ? r : best), latest);
    estimatedNow = { time: latest.time, kp: peak.kp };
  }
  const lastPredicted = blocks.filter((b) => b.kind === 'predicted').at(-1);
  return {
    blocks,
    estimatedNow,
    status: {
      id: 'noaa-kp',
      label: 'NOAA planetary Kp (observed, estimated, 3-day forecast)',
      provider: PROVIDER,
      state: blocks.length === 0 ? 'unavailable' : 'ok',
      dataTime: estimatedNow?.time ?? blocks.filter((b) => b.kind !== 'predicted').at(-1)?.time ?? null,
      fetchedAt,
      notes: lastPredicted ? [`Forecast extends to ${lastPredicted.time}.`] : ['No predicted Kp values in the NOAA product.'],
    },
  };
}

export async function fetchKp(opts: FetchOptions = {}): Promise<KpData> {
  const [fc, one] = await Promise.all([
    fetchJson<KpForecastRow[]>(SWPC_URLS.kpForecast, opts),
    fetchJson<Kp1mRow[]>(SWPC_URLS.kp1m, opts).catch(() => null),
  ]);
  if (!Array.isArray(fc)) throw new UpstreamError('Kp forecast: unexpected format', null, SWPC_URLS.kpForecast);
  return parseKp(fc, Array.isArray(one) ? one : null, new Date().toISOString());
}

/* ------------------------------------------------------------------ Alerts */

export interface SpaceWeatherAlert {
  productId: string;
  issued: string;
  kind: 'watch' | 'warning' | 'alert' | 'summary' | 'other';
  title: string;
}

interface AlertRow {
  product_id: string;
  issue_datetime: string;
  message: string;
}

/** Geomagnetic watches/warnings/alerts issued in the last `hours` hours. */
export function parseAlerts(rows: AlertRow[], now: Date, hours = 48): SpaceWeatherAlert[] {
  const out: SpaceWeatherAlert[] = [];
  for (const r of rows) {
    if (!r?.message || !r.issue_datetime) continue;
    let issued: string;
    try {
      issued = noaaTime(r.issue_datetime);
    } catch {
      continue; // one malformed alert must not hide the others
    }
    if (now.getTime() - Date.parse(issued) > hours * 3600_000) continue;
    const line = r.message
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^(WATCH|WARNING|ALERT|EXTENDED WARNING|CANCEL WATCH|SUMMARY):/i.test(l));
    if (!line || !/geomagnetic|k-index|cme|storm/i.test(line)) continue;
    const kind = /^WATCH/i.test(line) ? 'watch' : /WARNING/i.test(line) ? 'warning' : /^ALERT/i.test(line) ? 'alert' : /^SUMMARY/i.test(line) ? 'summary' : 'other';
    out.push({ productId: r.product_id, issued, kind, title: line.replace(/\s+/g, ' ') });
  }
  return out.sort((a, b) => Date.parse(b.issued) - Date.parse(a.issued)).slice(0, 8);
}

export async function fetchAlerts(now: Date, opts: FetchOptions = {}): Promise<SpaceWeatherAlert[]> {
  const rows = await fetchJson<AlertRow[]>(SWPC_URLS.alerts, opts);
  return Array.isArray(rows) ? parseAlerts(rows, now) : [];
}
