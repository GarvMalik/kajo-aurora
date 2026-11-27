import type { ReportsResponse, SightingReportInput, SightingSummary } from '../shared/api.ts';
import { REPORT_COORD_STEP } from '../shared/api.ts';
import { roundCoord } from '../engine/geo/geo.ts';
import { inSupportedArea } from '../shared/regions.ts';
import { errorJson, flag, json, rateLimit, type Env } from './support.ts';

const WINDOW_HOURS = 6;
const MAX_BODY_BYTES = 2048;

/** Read a request body but stop (and return null) as soon as it exceeds `limit` bytes. */
export async function readBounded(req: Request, limit: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

export function reportsEnabled(env: Env): boolean {
  return flag(env.REPORTS_ENABLED) && !!env.DB;
}

/** Validate and normalise a report. Returns an error message or the clean row. */
export function validateReport(input: unknown, now: Date): { error: string } | { row: Required<Omit<SightingReportInput, 'lat' | 'lon' | 'intensity'>> & { intensity: number | null; lat: number | null; lon: number | null } } {
  if (!input || typeof input !== 'object') return { error: 'Invalid body.' };
  const r = input as Record<string, unknown>;
  const observedAt = typeof r.observedAt === 'string' ? new Date(r.observedAt) : null;
  if (!observedAt || Number.isNaN(observedAt.getTime())) return { error: 'observedAt must be an ISO time.' };
  const age = now.getTime() - observedAt.getTime();
  if (age < -10 * 60_000 || age > 24 * 3600_000) return { error: 'Reports must describe the last 24 hours.' };
  if (typeof r.saw !== 'boolean') return { error: 'saw must be true or false.' };
  const visibility = r.visibility;
  if (visibility !== 'naked-eye' && visibility !== 'camera-only' && visibility !== 'none') return { error: 'Invalid visibility.' };
  if (r.saw && visibility === 'none') return { error: 'A positive report needs naked-eye or camera-only.' };
  if (!r.saw && visibility !== 'none') return { error: 'A negative report must use visibility "none".' };
  let intensity: number | null = null;
  if (!r.saw && r.intensity !== undefined && r.intensity !== null) return { error: 'A negative report cannot have an intensity.' };
  if (r.intensity !== undefined && r.intensity !== null) {
    if (typeof r.intensity !== 'number' || !Number.isInteger(r.intensity) || r.intensity < 1 || r.intensity > 5) return { error: 'intensity must be 1–5.' };
    intensity = r.intensity;
  }
  let lat: number | null = null;
  let lon: number | null = null;
  const hasLat = r.lat !== undefined && r.lat !== null;
  const hasLon = r.lon !== undefined && r.lon !== null;
  if (hasLat !== hasLon) return { error: 'lat and lon must be given together.' };
  if (hasLat && (typeof r.lat !== 'number' || typeof r.lon !== 'number' || !Number.isFinite(r.lat) || !Number.isFinite(r.lon))) return { error: 'Invalid coordinates.' };
  if (typeof r.lat === 'number' && typeof r.lon === 'number') {
    if (!inSupportedArea({ lat: r.lat, lon: r.lon })) return { error: 'Location outside the supported area.' };
    lat = roundCoord(r.lat, REPORT_COORD_STEP);
    lon = roundCoord(r.lon, REPORT_COORD_STEP);
  }
  return { row: { observedAt: observedAt.toISOString(), saw: r.saw, visibility, intensity, lat, lon } };
}

export async function postReport(req: Request, env: Env, ip: string): Promise<Response> {
  if (!reportsEnabled(env)) return errorJson(501, 'Community reports are not enabled on this deployment.');
  if (!rateLimit(ip, 'reports', 6, 0.1)) return errorJson(429, 'Too many reports. Please try again later.');
  // Require JSON: a non-simple content type forces a CORS preflight, so other sites cannot
  // submit reports with "simple" cross-site form posts.
  const type = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('application/json')) return errorJson(415, 'Content-Type must be application/json.');
  const origin = req.headers.get('origin');
  if (origin && new URL(req.url).origin !== origin) return errorJson(403, 'Cross-origin reports are not accepted.');
  const raw = await readBounded(req, MAX_BODY_BYTES);
  if (raw === null) return errorJson(413, 'Report too large.');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return errorJson(400, 'Invalid JSON.');
  }
  const v = validateReport(body, new Date());
  if ('error' in v) return errorJson(400, v.error);
  const { row } = v;
  await env
    .DB!.prepare(
      'INSERT INTO sighting_reports (created_at, observed_at, cell_lat, cell_lon, saw, visibility, intensity) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(new Date().toISOString(), row.observedAt, row.lat, row.lon, row.saw ? 1 : 0, row.visibility, row.intensity)
    .run();
  return json({ ok: true }, { status: 201 });
}

export async function getReports(env: Env): Promise<Response> {
  if (!reportsEnabled(env)) {
    return json({ enabled: false, windowHours: WINDOW_HOURS, cells: [], message: 'Community reports are not enabled on this deployment.' } satisfies ReportsResponse, { maxAge: 300 });
  }
  const since = new Date(Date.now() - WINDOW_HOURS * 3600_000).toISOString();
  const { results } = await env
    .DB!.prepare(
      `SELECT cell_lat AS cellLat, cell_lon AS cellLon,
              SUM(saw) AS seen, SUM(1 - saw) AS notSeen,
              SUM(CASE WHEN visibility = 'naked-eye' THEN 1 ELSE 0 END) AS nakedEye,
              MAX(observed_at) AS latest
         FROM sighting_reports
        WHERE observed_at >= ? AND cell_lat IS NOT NULL
        GROUP BY cell_lat, cell_lon
        ORDER BY latest DESC
        LIMIT 300`,
    )
    .bind(since)
    .all<SightingSummary>();
  return json({ enabled: true, windowHours: WINDOW_HOURS, cells: results ?? [] } satisfies ReportsResponse, { maxAge: 60 });
}
