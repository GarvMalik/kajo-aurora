import type { Pair } from './metrics.ts';
import { brierScore, brierSkillScore, expectedCalibrationError, reliabilityBins, rocAuc, type ReliabilityBin } from './metrics.ts';

/**
 * Leakage-safe verification framework.
 *
 * An ArchivedForecast records what the engine knew at `issuedAt`: every input carries the
 * time it was available. Verification pairs are only formed when
 *   (1) every input's availableAt ≤ issuedAt (no information from the future), and
 *   (2) the observation refers to the forecast's valid time window, and
 *   (3) the observation is a genuine outcome for the event being verified.
 *
 * Outcome sources and how they may be used (FORECAST_METHODOLOGY.md §9):
 *   - 'cloud-okta'      FMI station cloud amount → verifies the cloud component (clear = ≤2/8).
 *   - 'magnetometer'    FMI RX above station threshold → verifies the activity component.
 *   - 'report-positive' a voluntary "saw aurora" report → presence-only; never implies a negative elsewhere.
 *   - 'report-negative' a voluntary "looked, did not see" report → usable only with its own biases noted.
 * Missing reports are UNKNOWN, never negatives.
 */

export interface ArchivedInput {
  name: string;
  availableAt: string;
}

export interface ArchivedForecast {
  id: string;
  locationId: string;
  issuedAt: string;
  validStart: string;
  validEnd: string;
  horizonHours: number;
  /** Component scores in [0,1] and the combined favourability. */
  activityIndex: number | null;
  clearFraction: number | null;
  darkness: number | null;
  favourability: number | null;
  inputs: ArchivedInput[];
}

export type OutcomeKind = 'cloud-okta' | 'magnetometer' | 'report-positive' | 'report-negative';

export interface Outcome {
  locationId: string;
  time: string;
  kind: OutcomeKind;
  /** cloud-okta: oktas 0–8; magnetometer: RX/threshold ratio; reports: 1. */
  value: number;
}

export type Component = 'clouds' | 'activity' | 'combined';

export class LeakageError extends Error {}

export function assertNoLeakage(f: ArchivedForecast): void {
  const issued = Date.parse(f.issuedAt);
  if (!Number.isFinite(issued) || !Number.isFinite(Date.parse(f.validStart)) || !Number.isFinite(Date.parse(f.validEnd))) {
    throw new LeakageError(`Forecast ${f.id} has an invalid timestamp.`);
  }
  for (const inp of f.inputs) {
    const available = Date.parse(inp.availableAt);
    if (!Number.isFinite(available)) throw new LeakageError(`Input ${inp.name} has an invalid availability time.`);
    if (available > issued) {
      throw new LeakageError(`Input ${inp.name} became available after the forecast was issued (${inp.availableAt} > ${f.issuedAt}).`);
    }
  }
  if (Date.parse(f.validStart) < issued - 3600_000) {
    throw new LeakageError(`Forecast ${f.id} is valid before it was issued.`);
  }
}

/** Build verification pairs for one component. Forecasts with leakage are rejected (thrown). */
export function buildPairs(forecasts: ArchivedForecast[], outcomes: Outcome[], component: Component): Pair[] {
  const pairs: Pair[] = [];
  const byLoc = new Map<string, Outcome[]>();
  for (const o of outcomes) {
    const arr = byLoc.get(o.locationId) ?? [];
    arr.push(o);
    byLoc.set(o.locationId, arr);
  }
  for (const f of forecasts) {
    assertNoLeakage(f);
    const s = Date.parse(f.validStart);
    const e = Date.parse(f.validEnd);
    const obs = (byLoc.get(f.locationId) ?? []).filter((o) => {
      const t = Date.parse(o.time);
      return t >= s && t < e;
    });
    if (component === 'clouds') {
      const cloud = obs.filter((o) => o.kind === 'cloud-okta');
      if (f.clearFraction === null || cloud.length === 0) continue;
      const clear = cloud.some((o) => o.value <= 2) ? 1 : 0;
      pairs.push({ p: f.clearFraction, o: clear as 0 | 1 });
    } else if (component === 'activity') {
      const mag = obs.filter((o) => o.kind === 'magnetometer');
      if (f.activityIndex === null || mag.length === 0) continue;
      pairs.push({ p: f.activityIndex, o: mag.some((o) => o.value >= 1) ? 1 : 0 });
    } else {
      // Combined verification needs explicit outcomes. Positive reports confirm events; only
      // explicit negative reports can serve as non-events, and absence of reports is skipped.
      const pos = obs.some((o) => o.kind === 'report-positive');
      const neg = obs.some((o) => o.kind === 'report-negative');
      if (f.favourability === null || (!pos && !neg)) continue;
      pairs.push({ p: f.favourability, o: pos ? 1 : 0 });
    }
  }
  return pairs;
}

export interface VerificationSummary {
  n: number;
  baseRate: number | null;
  brier: number | null;
  brierSkill: number | null;
  ece: number | null;
  auc: number | null;
  reliability: ReliabilityBin[];
  status: 'not-enough-data' | 'evaluated';
  message: string;
}

export function summarise(pairs: Pair[], minN = 100): VerificationSummary {
  if (pairs.length < minN) {
    return {
      n: pairs.length,
      baseRate: pairs.length ? pairs.reduce((s, p) => s + p.o, 0) / pairs.length : null,
      brier: null,
      brierSkill: null,
      ece: null,
      auc: null,
      reliability: [],
      status: 'not-enough-data',
      message: `Historical accuracy not yet established (${pairs.length} verified pairs; at least ${minN} needed).`,
    };
  }
  return {
    n: pairs.length,
    baseRate: pairs.reduce((s, p) => s + p.o, 0) / pairs.length,
    brier: brierScore(pairs),
    brierSkill: brierSkillScore(pairs),
    ece: expectedCalibrationError(pairs),
    auc: rocAuc(pairs),
    reliability: reliabilityBins(pairs),
    status: 'evaluated',
    message: 'Evaluated on archived, leakage-checked forecasts.',
  };
}

/** Time-ordered split: earliest `trainFraction` for fitting, the rest for testing (no shuffling). */
export function timeSplit<T extends { issuedAt: string }>(items: T[], trainFraction = 0.7): { train: T[]; test: T[] } {
  const sorted = [...items].sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));
  const k = Math.floor(sorted.length * trainFraction);
  return { train: sorted.slice(0, k), test: sorted.slice(k) };
}
