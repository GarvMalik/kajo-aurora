import type { SourceStatus } from '../engine/types.ts';
import type { CachedResult } from './cache.ts';
import { publicErrorMessage, redact } from '../providers/http.ts';

export interface Env {
  ASSETS: Fetcher;
  DB?: D1Database;
  /** Identifying User-Agent for MET Norway, e.g. "KajoAurora/1.0 https://example.org/contact". Required by MET's terms. */
  MET_USER_AGENT?: string;
  /** "false" disables Open-Meteo (e.g. for commercial deployments without a key). */
  OPEN_METEO_ENABLED?: string;
  /** Commercial Open-Meteo key; switches to customer-api.open-meteo.com. Secret. */
  OPEN_METEO_API_KEY?: string;
  /** "true" enables community sighting reports (requires the DB binding). */
  REPORTS_ENABLED?: string;
  /** "true" enables the hourly forecast-input archive for validation (requires DB). */
  ARCHIVE_ENABLED?: string;
  APP_VERSION?: string;
}

export const flag = (v: string | undefined, dflt = false) => (v === undefined || v === '' ? dflt : v.toLowerCase() === 'true');

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export function json(body: unknown, init: { status?: number; maxAge?: number; headers?: Record<string, string> } = {}): Response {
  const { status = 200, maxAge = 0, headers = {} } = init;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge > 0 ? `public, max-age=${maxAge}, stale-while-revalidate=${maxAge}` : 'no-store',
      ...SECURITY_HEADERS,
      ...headers,
    },
  });
}

export function errorJson(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ error: true, message, ...extra }, { status });
}

/** Apply cache provenance to a status (stale-if-error responses are labelled). */
export function withCacheStatus(status: SourceStatus, result: CachedResult<unknown>): SourceStatus {
  const fetchedAt = new Date(result.storedAt).toISOString();
  if (result.status !== 'stale') return { ...status, fetchedAt };
  return {
    ...status,
    state: 'stale',
    fetchedAt,
    notes: [...(status.notes ?? []), `Provider currently unreachable (${redact(result.error ?? 'error')}); showing data retrieved at ${fetchedAt}.`],
  };
}

export function unavailable(id: string, label: string, provider: string, error: unknown): SourceStatus {
  return {
    id,
    label,
    provider,
    state: 'unavailable',
    fetchedAt: new Date().toISOString(),
    notes: [publicErrorMessage(error)],
  };
}

export function parseCoord(v: string | null, min: number, max: number): number | null {
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

/* ------------------------------------------------------------ best-effort rate limiting */

const buckets = new Map<string, { tokens: number; updated: number }>();

/**
 * Token bucket per client IP and route class. In-memory, so it is per isolate and best-effort;
 * the real protection against upstream overuse is caching on rounded keys. For stronger
 * guarantees bind Cloudflare's Rate Limiting API (see docs/MAINTENANCE.md).
 */
export function rateLimit(ip: string, bucket: string, capacity: number, refillPerMinute: number, now = Date.now()): boolean {
  const key = `${bucket}:${ip}`;
  const b = buckets.get(key) ?? { tokens: capacity, updated: now };
  const elapsedMin = (now - b.updated) / 60_000;
  b.tokens = Math.min(capacity, b.tokens + elapsedMin * refillPerMinute);
  b.updated = now;
  if (b.tokens < 1) {
    // Keep throttled clients most-recently-used so they are not evicted (and reset) first.
    buckets.delete(key);
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.delete(key);
  buckets.set(key, b); // most recently used last
  if (buckets.size > 5000) {
    // Evict the least recently used fifth instead of resetting everyone's limits.
    let drop = 1000;
    for (const k of buckets.keys()) {
      if (drop-- <= 0) break;
      buckets.delete(k);
    }
  }
  return true;
}
