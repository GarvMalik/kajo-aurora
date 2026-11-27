import type { ActivityEstimate, Confidence, GeoPoint, SpaceWeatherInputs } from '../types.ts';
import { PARAMS } from '../parameters.ts';
import { ageMinutes } from '../freshness.ts';
import { magneticLocalTime } from '../geo/geo.ts';
import {
  activityIndex,
  activityLevelFromValue,
  directionFromElevation,
  localAuroraFromKp,
  localAuroraFromOvation,
  mltFactor,
  type LocalAurora,
} from './activity.ts';
import {
  currentKp,
  kpBlockAt,
  nearestMagnetometer,
  summariseSolarWind,
  type MagnetometerReading,
  type SolarWindSummary,
} from './spaceweather.ts';

const HOUR = 3600_000;

export interface ActivityContext {
  place: GeoPoint;
  now: Date;
  inputs: SpaceWeatherInputs;
  solarWind: SolarWindSummary;
  ovationLocal: LocalAurora | null;
  /** OVATION is recent enough to describe "now". */
  ovationUsable: boolean;
  /** OVATION is older than the stale threshold but still usable (confidence reduced). */
  ovationStale: boolean;
  /** Real-time solar wind missing/stale ⇒ OVATION likely in Kp-fallback mode (no lead time). */
  ovationFallback: boolean;
  kpNow: { kp: number; source: 'estimated-1m' | 'block' } | null;
  /** OVATION local value ÷ Kp-model local value at analysis time (clamped), null if undefined. */
  anchorRatio: number | null;
  magnet: MagnetometerReading | null;
  notes: string[];
}

export function buildActivityContext(inputs: SpaceWeatherInputs, place: GeoPoint, now: Date): ActivityContext {
  const notes: string[] = [];
  const solarWind = summariseSolarWind(inputs.solarWind, now);
  let ovationLocal: LocalAurora | null = null;
  let ovationUsable = false;
  let ovationStale = false;
  if (inputs.ovation && inputs.ovation.values.length > 0) {
    const age = ageMinutes(inputs.ovation.observationTime, now);
    if (age !== null && age <= PARAMS.freshness.ovationUnusableMin) {
      ovationUsable = true;
      ovationStale = age > PARAMS.freshness.ovationStaleMin;
      ovationLocal = localAuroraFromOvation(inputs.ovation, place);
      if (ovationStale) notes.push(`NOAA OVATION output is ${Math.round(age)} minutes old; treated as less reliable.`);
    } else {
      notes.push('NOAA OVATION output is outdated and was excluded from the current assessment.');
    }
  }
  const ovationFallback = ovationUsable && solarWind.state !== 'ok';
  if (ovationFallback) {
    notes.push(
      'Real-time solar wind data are missing or stale. NOAA then drives OVATION with a Kp-based estimate, so the aurora nowcast has no lead time.',
    );
  }
  const kpNow = currentKp(inputs.kp, now);
  let anchorRatio: number | null = null;
  if (ovationLocal && kpNow) {
    const model = localAuroraFromKp(place, kpNow.kp, now).value;
    if (model > 1 && ovationLocal.value > 1) {
      anchorRatio = Math.min(PARAMS.blending.anchorMax, Math.max(PARAMS.blending.anchorMin, ovationLocal.value / model));
    }
  }
  const magnet = nearestMagnetometer(inputs.magnetometers, place, now);
  return { place, now, inputs, solarWind, ovationLocal, ovationUsable, ovationStale, ovationFallback, kpNow, anchorRatio, magnet, notes };
}

function anchorFactor(ctx: ActivityContext, tauHours: number): number {
  if (ctx.anchorRatio === null) return 1;
  return 1 + (ctx.anchorRatio - 1) * Math.exp(-tauHours / PARAMS.blending.anchorDecayHours);
}

function result(
  value: number | null,
  basis: ActivityEstimate['basis'],
  resolutionHours: number,
  confidence: Confidence,
  notes: string[],
  geometry: { bearing: number | null; elevation: number | null } | null,
  kp: number | null = null,
): ActivityEstimate {
  return {
    index: value === null ? null : activityIndex(value),
    localValue: value === null ? null : Math.round(value * 10) / 10,
    level: activityLevelFromValue(value),
    basis,
    resolutionHours,
    kp,
    bearing: geometry?.bearing ?? null,
    elevation: geometry?.elevation ?? null,
    direction: value !== null && value >= PARAMS.activity.levelThresholds.low ? directionFromElevation(geometry?.elevation ?? null) : 'none',
    confidence,
    notes,
  };
}

/**
 * Aurora activity for the hour starting at `hourStart`.
 *
 *  τ ≤ 1 h          NOAA OVATION nowcast (+ FMI magnetometer cross-check in Finland)
 *  1 h < τ ≤ 4 h    blend: OVATION persistence → Kp-model, Kp from current estimate → NOAA forecast
 *  τ > 4 h          NOAA 3-hourly Kp forecast through the statistical oval model (3-h resolution)
 */
export function estimateActivity(ctx: ActivityContext, hourStart: Date): ActivityEstimate {
  const mid = new Date(hourStart.getTime() + HOUR / 2);
  const tau = Math.max(0, (mid.getTime() - ctx.now.getTime()) / HOUR);
  const { nowcastHours, blendHours } = PARAMS.blending;
  const notes: string[] = [];
  const kpBlock = kpBlockAt(ctx.inputs.kp, mid);

  // --- Nowcast -------------------------------------------------------------------------
  if (tau <= nowcastHours && ctx.ovationUsable && ctx.ovationLocal) {
    let value = ctx.ovationLocal.value;
    let basis: ActivityEstimate['basis'] = ctx.ovationFallback ? 'nowcast-fallback' : 'nowcast';
    let confidence: Confidence = ctx.ovationFallback || ctx.ovationStale ? 'medium' : 'high';
    let geometry: { bearing: number | null; elevation: number | null } = ctx.ovationLocal;
    const m = ctx.magnet;
    if (m && m.fresh && m.ratio !== null) {
      const name = m.station.name;
      if (m.state === 'likely') {
        // FMI: above-threshold RX ⇒ aurora seen with >80% probability near the station.
        const implied = PARAMS.activity.levelThresholds.high * Math.min(2, m.ratio);
        if (implied > value) {
          value = implied;
          basis = 'magnetometer';
          geometry = { bearing: null, elevation: m.distanceKm < 150 ? 60 : 30 };
        }
        confidence = 'high';
        notes.push(`The FMI magnetometer at ${name} shows strong activity, above the level at which aurora is usually seen there.`);
      } else if (m.state === 'quiet' && value >= PARAMS.activity.levelThresholds.high) {
        confidence = confidence === 'high' ? 'medium' : confidence;
        notes.push(`NOAA's model indicates aurora, but the FMI magnetometer at ${name} is still quiet.`);
      } else if (m.state === 'elevated') {
        notes.push(`The FMI magnetometer at ${name} shows elevated activity.`);
      }
    }
    return result(value, basis, 1, confidence, notes, geometry, ctx.kpNow?.kp ?? null);
  }

  // --- Ground observation when NOAA's nowcast is missing -----------------------------------
  // FMI magnetometers are independent of NOAA: if OVATION is unavailable or outdated, a
  // nearby station above its auroral threshold still tells us aurora is likely overhead now.
  if (tau <= nowcastHours && !ctx.ovationUsable && ctx.magnet?.fresh && ctx.magnet.ratio !== null && ctx.magnet.state !== 'unknown') {
    const m = ctx.magnet;
    const kpNow = ctx.kpNow?.kp ?? kpBlock?.kp ?? null;
    const model = kpNow !== null ? localAuroraFromKp(ctx.place, kpNow, mid) : null;
    const base = model?.value ?? 0;
    if (m.state === 'likely') {
      const value = Math.max(base, PARAMS.activity.levelThresholds.high * Math.min(2, m.ratio!));
      notes.push(`NOAA's nowcast is unavailable; the FMI magnetometer at ${m.station.name} shows activity above the level at which aurora is usually seen there.`);
      return result(value, 'magnetometer', 1, 'high', notes, { bearing: null, elevation: m.distanceKm < 150 ? 60 : 30 }, kpNow);
    }
    if (m.state === 'quiet' && model) {
      notes.push(`NOAA's nowcast is unavailable; the FMI magnetometer at ${m.station.name} is quiet.`);
      return result(base, 'kp-forecast', 3, 'low', notes, model, kpNow);
    }
  }

  // --- Short range blend ----------------------------------------------------------------
  const kpForecast = kpBlock?.kp ?? null;
  if (tau <= nowcastHours + blendHours && (ctx.kpNow || kpForecast !== null)) {
    const w = Math.min(1, Math.max(0, (tau - nowcastHours) / blendHours));
    const kpA = ctx.kpNow?.kp ?? kpForecast!;
    const kpB = kpForecast ?? kpA;
    const kpEff = (1 - w) * kpA + w * kpB;
    const model = localAuroraFromKp(ctx.place, kpEff, mid);
    const vKp = model.value * anchorFactor(ctx, tau);
    if (ctx.ovationUsable && ctx.ovationLocal) {
      const mltNow = mltFactor(magneticLocalTime(ctx.place, ctx.now));
      const mltThen = mltFactor(magneticLocalTime(ctx.place, mid));
      const persist = ctx.ovationLocal.value * (mltThen / Math.max(0.1, mltNow));
      const value = (1 - w) * persist + w * vKp;
      notes.push('Blend of the current NOAA nowcast and the Kp forecast; short-term aurora changes are not predictable in detail.');
      return result(value, 'short-range', 1, ctx.ovationFallback ? 'low' : 'medium', notes, w < 0.5 ? ctx.ovationLocal : model, kpEff);
    }
    notes.push('Based on Kp only (no recent OVATION nowcast).');
    return result(vKp, 'kp-forecast', 3, 'low', notes, model, kpEff);
  }

  // --- Kp forecast ------------------------------------------------------------------------
  if (kpForecast !== null) {
    const model = localAuroraFromKp(ctx.place, kpForecast, mid);
    const value = model.value * anchorFactor(ctx, tau);
    notes.push(
      `From NOAA's 3-hourly Kp forecast (Kp ${kpForecast.toFixed(1)}). Individual substorms cannot be timed this far ahead.`,
    );
    return result(value, 'kp-forecast', 3, 'low', notes, model, kpForecast);
  }

  return result(null, 'none', 3, 'insufficient', ['No aurora activity data available for this time.'], null);
}
