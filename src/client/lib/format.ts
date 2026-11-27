import type { Confidence, HourCategory, Recommendation, SourceStatus } from '../../engine/types.ts';
import { ageMinutes, relativeAge } from '../../engine/freshness.ts';
import { formatDay, formatHM } from '../../engine/time.ts';
import { CATEGORY_LABEL } from '../../engine/outlook.ts';

export { formatHM, formatDay };

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
  insufficient: 'Insufficient data',
};

export const RECOMMENDATION_TONE: Record<Recommendation, string> = {
  'go-out': 'go',
  improving: 'improving',
  'keep-watching': 'watch',
  'low-chance': 'low',
  'not-favourable': 'no',
  'too-bright': 'bright',
  'no-data': 'nodata',
};

export function categoryLabel(c: HourCategory): string {
  return CATEGORY_LABEL[c];
}

export function categoryRankOf(c: HourCategory): number {
  return ['very-low', 'low', 'moderate', 'promising', 'highly-promising'].indexOf(c);
}

export function pct(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '—' : `${Math.round(v)} %`;
}

export function temp(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : `${Math.round(v)} °C`;
}

/** "Measured 3 min ago" style freshness for a source, honest about which timestamp it is. */
export function sourceFreshness(s: SourceStatus, now: Date): string {
  if (s.state === 'unavailable') return 'unavailable';
  const data = ageMinutes(s.dataTime ?? null, now);
  const fetched = ageMinutes(s.fetchedAt ?? null, now);
  if (data !== null && Math.abs(data) < 60 * 24) {
    return data < -1 ? `valid ${relativeAge(data)}` : `data ${relativeAge(data)}`;
  }
  if (fetched !== null) return `retrieved ${relativeAge(fetched)}`;
  return 'time unknown';
}

export function ago(iso: string | number | null | undefined, now: Date): string {
  if (iso === null || iso === undefined) return 'unknown';
  const t = typeof iso === 'number' ? new Date(iso).toISOString() : iso;
  return relativeAge(ageMinutes(t, now));
}

export function km(v: number): string {
  return `${Math.round(v)} km`;
}

/** "68.90°N 27.03°E" / "64.15°N 21.94°W" — hemisphere-aware coordinates. */
export function formatCoords(lat: number, lon: number, digits = 2): string {
  return `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(digits)}°${lon >= 0 ? 'E' : 'W'}`;
}
