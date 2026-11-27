/**
 * Calibration registry — the single gate that decides whether a numerical visibility
 * probability may be displayed.
 *
 * Policy (FORECAST_METHODOLOGY.md §8):
 *   A probability is shown only when a calibration model has been fitted on archived,
 *   leakage-free forecasts with at least MIN_SAMPLES verified forecast–outcome pairs from
 *   at least MIN_NIGHTS distinct nights, its expected calibration error is ≤ MAX_ECE, and
 *   its Brier skill score against climatology is > 0 on held-out (later) data.
 *
 * No such model exists yet, so `currentCalibration()` reports "not established" and the
 * app displays categories plus an explicitly experimental index.
 */

export const CALIBRATION_POLICY = {
  minSamples: 500,
  minNights: 60,
  minPositives: 50,
  maxExpectedCalibrationError: 0.05,
  minBrierSkillScore: 0,
} as const;

export interface CalibrationModel {
  id: string;
  kind: 'isotonic' | 'logistic';
  fittedAt: string;
  sampleSize: number;
  nights: number;
  positives: number;
  expectedCalibrationError: number;
  brierSkillScore: number;
  /** Maps favourability F → probability. */
  apply: (favourability: number) => number;
  description: string;
}

export type CalibrationStatus =
  | { status: 'not-established'; message: string }
  | { status: 'established'; model: CalibrationModel };

export function meetsPolicy(m: Omit<CalibrationModel, 'apply'>): boolean {
  const p = CALIBRATION_POLICY;
  return (
    m.sampleSize >= p.minSamples &&
    m.nights >= p.minNights &&
    m.positives >= p.minPositives &&
    m.expectedCalibrationError <= p.maxExpectedCalibrationError &&
    m.brierSkillScore > p.minBrierSkillScore
  );
}

let registered: CalibrationModel | null = null;

/** Register a fitted calibration model. Rejected unless it meets the policy. */
export function registerCalibration(model: CalibrationModel): boolean {
  if (!meetsPolicy(model)) return false;
  registered = model;
  return true;
}

export function clearCalibration(): void {
  registered = null;
}

export function currentCalibration(): CalibrationStatus {
  if (registered) return { status: 'established', model: registered };
  return {
    status: 'not-established',
    message:
      'Historical accuracy not yet established. Kajo shows outlook categories instead of a percentage until enough verified forecasts exist to calibrate one.',
  };
}
