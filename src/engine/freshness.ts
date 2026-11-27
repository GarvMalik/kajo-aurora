import type { SourceState } from './types.ts';

/** Minutes between an ISO timestamp and `now` (positive = in the past). Null if unparseable. */
export function ageMinutes(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return (now.getTime() - t) / 60_000;
}

/** Classify freshness given a stale threshold and an "unusable" threshold (minutes). */
export function freshnessState(age: number | null, staleMin: number, unusableMin = Infinity): SourceState {
  if (age === null) return 'unavailable';
  if (age > unusableMin) return 'unavailable';
  if (age > staleMin) return 'stale';
  return 'ok';
}

/** "3 min ago", "2 h ago", "yesterday" — compact, honest relative time. */
export function relativeAge(age: number | null): string {
  if (age === null) return 'time unknown';
  if (age < -1) {
    const ahead = -age;
    if (ahead < 90) return `in ${Math.round(ahead)} min`;
    return `in ${Math.round(ahead / 60)} h`;
  }
  if (age < 1) return 'just now';
  if (age < 90) return `${Math.round(age)} min ago`;
  if (age < 36 * 60) return `${Math.round(age / 60)} h ago`;
  return `${Math.round(age / 1440)} days ago`;
}
