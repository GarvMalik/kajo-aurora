import { useEffect } from 'react';
import type { NightOutlook } from '../../../engine/types.ts';
import { formatDay, formatWindow } from '../../../engine/time.ts';
import { recordSnapshot, type ForecastSnapshot } from '../../state/store.ts';

/** Local night key "YYYY-MM-DD" of the night's start, in the place's zone. */
export function nightKey(o: NightOutlook): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: o.place.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(o.night.windowStart));
}

export function snapshotOf(o: NightOutlook): ForecastSnapshot {
  const focus = o.current ?? o.hours.find((h) => h.time === o.bestWindow?.peak) ?? o.hours.find((h) => h.category !== 'too-bright') ?? null;
  return {
    placeId: o.place.id,
    nightKey: nightKey(o),
    windowStart: o.night.windowStart,
    windowEnd: o.night.windowEnd,
    issuedAt: o.generatedAt,
    recommendation: o.recommendation,
    category: o.probability.kind === 'category' ? o.probability.category : 'calibrated',
    confidence: o.confidence,
    activityLevel: o.dimensions.activity.level,
    cloud: focus?.sky.effectiveCloud ?? null,
    darkness: o.dimensions.darkness.label,
    bestWindow: o.bestWindow ? formatWindow(o.bestWindow.start, o.bestWindow.end, o.place.timezone) : null,
    missing: o.sources.filter((s) => s.state === 'unavailable').map((s) => s.label),
  };
}

/** Records the outlook locally as it evolves (on this device only). */
export function useForecastHistoryRecorder(o: NightOutlook | null): void {
  const key = o ? `${o.place.id}|${o.generatedAt}` : '';
  useEffect(() => {
    if (o && o.recommendation !== 'no-data') recordSnapshot(snapshotOf(o));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

const RANK: Record<string, number> = { 'not-favourable': 0, 'too-bright': 0, 'no-data': 0, 'low-chance': 1, 'keep-watching': 2, improving: 3, 'go-out': 4 };
const ACT: Record<string, number> = { unknown: -1, quiet: 0, low: 1, moderate: 2, high: 3, 'very-high': 4 };

/** Explain the change between two snapshots in plain words. */
export function explainChange(prev: ForecastSnapshot, next: ForecastSnapshot, tz = 'Europe/Helsinki'): string[] {
  // Never compare values across different nights (e.g. rolling over from morning twilight to tonight).
  const prevWin = prev.windowStart;
  const nextWin = next.windowStart;
  if (prev.nightKey !== next.nightKey || (prevWin && nextWin && Math.abs(Date.parse(nextWin) - Date.parse(prevWin)) >= 4 * 3600_000)) {
    const startLabel = nextWin ? formatDay(nextWin, tz) : next.nightKey;
    const endLabel = next.windowEnd ? formatDay(next.windowEnd, tz) : startLabel;
    return [startLabel === endLabel ? `New night: now showing ${startLabel}` : `New night: now showing ${startLabel} – ${endLabel}`];
  }
  const out: string[] = [];
  const dir = (RANK[next.recommendation] ?? 0) - (RANK[prev.recommendation] ?? 0);
  if ((ACT[next.activityLevel] ?? 0) < (ACT[prev.activityLevel] ?? 0)) out.push('aurora activity decreased');
  if ((ACT[next.activityLevel] ?? 0) > (ACT[prev.activityLevel] ?? 0)) out.push('aurora activity increased');
  if (next.cloud !== null && prev.cloud !== null && next.cloud - prev.cloud >= 20) out.push('clouds increased');
  if (next.cloud !== null && prev.cloud !== null && prev.cloud - next.cloud >= 20) out.push('clouds decreased');
  if (next.darkness !== prev.darkness) out.push(`darkness: ${next.darkness.toLowerCase()}`);
  const newMissing = next.missing.filter((m) => !prev.missing.includes(m));
  if (newMissing.length) out.push(`data became unavailable (${newMissing.join(', ')})`);
  const restored = prev.missing.filter((m) => !next.missing.includes(m));
  if (restored.length) out.push(`data restored (${restored.join(', ')})`);
  if (out.length === 0 && dir !== 0) out.push(dir > 0 ? 'overall conditions improved' : 'overall conditions worsened');
  return out;
}
