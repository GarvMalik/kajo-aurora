import type { GeoPoint, KpData, MagnetometerData, MagnetometerStation, SolarWindData, SourceState } from '../types.ts';
import { PARAMS } from '../parameters.ts';
import { ageMinutes, freshnessState } from '../freshness.ts';
import { distanceKm } from '../geo/geo.ts';
import { newellCoupling } from './activity.ts';

export type Trend = 'strengthening' | 'steady' | 'weakening' | 'unknown';

export interface SolarWindSummary {
  state: SourceState;
  source: string | null;
  latestTime: string | null;
  ageMinutes: number | null;
  speed: number | null;
  density: number | null;
  bt: number | null;
  /** Latest 10-minute mean Bz (GSM). */
  bz: number | null;
  /** 30-minute mean Bz (GSM). */
  bz30: number | null;
  /** Minutes with Bz < −2 nT within the last 60 minutes. */
  southwardMinutes60: number;
  /** Mean Newell coupling over the last 30 min and the 30 min before that. */
  coupling: number | null;
  couplingPrev: number | null;
  trend: Trend;
  /** Driving conditions that typically precede enhanced aurora. */
  favourable: boolean;
  summary: string;
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function summariseSolarWind(sw: SolarWindData | null, now: Date): SolarWindSummary {
  const empty: SolarWindSummary = {
    state: 'unavailable',
    source: sw?.source ?? null,
    latestTime: null,
    ageMinutes: null,
    speed: null,
    density: null,
    bt: null,
    bz: null,
    bz30: null,
    southwardMinutes60: 0,
    coupling: null,
    couplingPrev: null,
    trend: 'unknown',
    favourable: false,
    summary: 'Real-time solar wind data are unavailable.',
  };
  if (!sw || sw.samples.length === 0) return empty;
  const samples = [...sw.samples].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const latest = samples[samples.length - 1]!;
  const age = ageMinutes(latest.time, now);
  const state = freshnessState(age, PARAMS.freshness.solarWindStaleMin, PARAMS.freshness.solarWindUnavailableMin);
  const tLatest = Date.parse(latest.time);
  const within = (mins: number, offset = 0) =>
    samples.filter((s) => {
      const t = Date.parse(s.time);
      return t > tLatest - (mins + offset) * 60_000 && t <= tLatest - offset * 60_000;
    });
  const last10 = within(10);
  const last30 = within(30);
  const prev30 = within(30, 30);
  const last60 = within(60);
  const num = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const speed = mean(num(last10.map((s) => s.speed)));
  const density = mean(num(last10.map((s) => s.density)));
  const bt = mean(num(last10.map((s) => s.bt)));
  const bz = mean(num(last10.map((s) => s.bz)));
  const bz30 = mean(num(last30.map((s) => s.bz)));
  const southwardMinutes60 = num(last60.map((s) => s.bz)).filter((b) => b < -2).length;
  const couplingOf = (xs: typeof samples) =>
    mean(
      xs
        .filter((s) => typeof s.bz === 'number' && typeof s.by === 'number')
        .map((s) => newellCoupling(s.speed && s.speed > 0 ? s.speed : (speed ?? 400), s.by as number, s.bz as number))
        .filter((v) => Number.isFinite(v)),
    );
  const coupling = couplingOf(last30);
  const couplingPrev = couplingOf(prev30);
  let trend: Trend = 'unknown';
  if (coupling !== null && couplingPrev !== null) {
    const diff = coupling - couplingPrev;
    const rel = couplingPrev > 0.5 ? diff / couplingPrev : diff;
    trend = rel > 0.3 && diff > 1 ? 'strengthening' : rel < -0.3 && diff < -1 ? 'weakening' : 'steady';
  }
  const favourable = bz30 !== null && bz30 <= -5 && (speed ?? 0) >= 400 && state === 'ok';

  let summary: string;
  if (state === 'unavailable') summary = 'Real-time solar wind data are unavailable.';
  else if (bz30 === null) summary = 'Solar wind plasma data received, but magnetic field data are missing.';
  else if (favourable) summary = `Southward magnetic field (Bz ≈ ${bz30.toFixed(0)} nT) and fast solar wind favour aurora within roughly an hour.`;
  else if (bz30 <= -3) summary = `The interplanetary magnetic field is tilted southward (Bz ≈ ${bz30.toFixed(0)} nT) — mildly favourable.`;
  else if (bz30 >= 3) summary = `The interplanetary magnetic field points northward (Bz ≈ +${bz30.toFixed(0)} nT), which usually suppresses activity.`;
  else summary = 'Solar wind driving is weak to moderate.';

  return {
    state,
    source: sw.source,
    latestTime: latest.time,
    ageMinutes: age,
    speed,
    density,
    bt,
    bz,
    bz30,
    southwardMinutes60,
    coupling,
    couplingPrev,
    trend,
    favourable,
    summary,
  };
}

/** Kp block (3-hour) containing time t. */
export function kpBlockAt(kp: KpData | null, t: Date): { kp: number; kind: string; time: string } | null {
  if (!kp) return null;
  const ms = t.getTime();
  for (const b of kp.blocks) {
    const start = Date.parse(b.time);
    if (ms >= start && ms < start + 3 * 3600_000) return b;
  }
  return null;
}

/** Best estimate of Kp "now": fresh (≤ 30 min) 1-minute estimate, else latest observed/estimated 3-hour block. */
export function currentKp(kp: KpData | null, now: Date): { kp: number; source: 'estimated-1m' | 'block' } | null {
  if (!kp) return null;
  if (kp.estimatedNow) {
    const age = ageMinutes(kp.estimatedNow.time, now);
    if (age !== null && age <= Math.min(30, PARAMS.freshness.kpNowStaleMin)) {
      return { kp: kp.estimatedNow.kp, source: 'estimated-1m' };
    }
  }
  const b = kpBlockAt(kp, now);
  if (b && b.kind !== 'predicted') return { kp: b.kp, source: 'block' };
  const latestNonPredicted = [...kp.blocks]
    .reverse()
    .find((x) => x.kind !== 'predicted' && Date.parse(x.time) <= now.getTime() && now.getTime() - Date.parse(x.time) < 6 * 3600_000);
  if (latestNonPredicted) return { kp: latestNonPredicted.kp, source: 'block' };
  return b ? { kp: b.kp, source: 'block' } : null;
}

export function maxPredictedKp(kp: KpData | null, from: Date, to: Date): number | null {
  if (!kp) return null;
  let max: number | null = null;
  for (const b of kp.blocks) {
    const s = Date.parse(b.time);
    if (s + 3 * 3600_000 > from.getTime() && s < to.getTime()) max = max === null ? b.kp : Math.max(max, b.kp);
  }
  return max;
}

export type MagnetState = 'likely' | 'elevated' | 'quiet' | 'unknown';

export interface MagnetometerReading {
  station: MagnetometerStation;
  distanceKm: number;
  ratio: number | null;
  state: MagnetState;
  fresh: boolean;
}

/** Nearest FMI magnetometer within range and its RX/threshold ratio (Kauristie et al., 2016). */
export function nearestMagnetometer(data: MagnetometerData | null, p: GeoPoint, now: Date): MagnetometerReading | null {
  if (!data || data.stations.length === 0) return null;
  let best: MagnetometerReading | null = null;
  for (const s of data.stations) {
    const d = distanceKm(p, s);
    if (d > PARAMS.magnetometer.maxStationDistanceKm) continue;
    if (best && d >= best.distanceKm) continue;
    const age = ageMinutes(s.latestTime, now);
    const fresh = age !== null && age <= PARAMS.freshness.magnetometerStaleMin;
    const ratio = s.rx !== null && s.threshold > 0 ? s.rx / s.threshold : null;
    let state: MagnetState = 'unknown';
    if (ratio !== null && fresh) {
      state = ratio >= PARAMS.magnetometer.likelyRatio ? 'likely' : ratio >= PARAMS.magnetometer.elevatedRatio ? 'elevated' : 'quiet';
    }
    best = { station: s, distanceKm: d, ratio, state, fresh };
  }
  return best;
}
