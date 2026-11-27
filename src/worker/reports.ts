import type { ReportsResponse, SightingReportInput, SightingSummary } from '../shared/api.ts';
import { REPORT_COORD_STEP } from '../shared/api.ts';
import { roundCoord } from '../engine/geo/geo.ts';
import { inSupportedArea } from '../shared/regions.ts';
import { errorJson, flag, json, rateLimit, type Env } from './support.ts';

const WINDOW_HOURS = 6;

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
  if (r.intensity !== undefined && r.intensity !== null) {
    if (typeof r.intensity !== 'number' || !Number.isInteger(r.intensity) || r.intensity < 1 || r.intensity > 5) return { error: 'intensity must be 1–5.' };
    intensity = r.intensity;
  }
  let lat: number | null = null;
  let lon: number | null = null;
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
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > 2000) return errorJson(413, 'Report too large.');
  let body: unknown;
  try {
    body = await req.json();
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
