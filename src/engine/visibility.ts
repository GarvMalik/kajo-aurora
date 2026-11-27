import type {
  Confidence,
  DarknessEstimate,
  GeoPoint,
  HourAssessment,
  HourCategory,
  LimitingFactor,
  OutlookCategory,
  WeatherInputs,
} from './types.ts';
import { PARAMS } from './parameters.ts';
import { darknessLevel, moonFactor, moonState, sunAltitude, sunDarknessFactor } from './astro/astronomy.ts';
import { estimateActivity, type ActivityContext } from './aurora/estimate.ts';
import { estimateSky, minConfidence } from './weather/sky.ts';

const HOUR = 3600_000;

export const CATEGORY_ORDER: OutlookCategory[] = ['very-low', 'low', 'moderate', 'promising', 'highly-promising'];

export function categoryRank(c: HourCategory): number {
  return CATEGORY_ORDER.indexOf(c as OutlookCategory);
}

export function categoryFromFavourability(f: number): OutlookCategory {
  const t = PARAMS.outlook.categoryThresholds;
  if (f >= t.highlyPromising) return 'highly-promising';
  if (f >= t.promising) return 'promising';
  if (f >= t.moderate) return 'moderate';
  if (f >= t.low) return 'low';
  return 'very-low';
}

export function estimateDarkness(p: GeoPoint, hourStart: Date): DarknessEstimate {
  const mid = new Date(hourStart.getTime() + HOUR / 2);
  const sunAlt = sunAltitude(p, mid);
  const moon = moonState(p, mid);
  return {
    sunAltitude: Math.round(sunAlt * 10) / 10,
    level: darknessLevel(sunAlt),
    sunFactor: sunDarknessFactor(sunAlt),
    moonFactor: moonFactor(moon),
    moon,
  };
}

const CONF_RANK: Record<Confidence, number> = { insufficient: 0, low: 1, medium: 2, high: 3 };

/**
 * Assess one hour.
 *
 * Favourability F = a · C · D · M, where
 *   a = aurora activity index at the location (0–1),
 *   C = clear-sky fraction (0–1),
 *   D = sun darkness factor (0–1), M = moonlight factor (0.7–1).
 *
 * The product encodes that every condition is necessary: strong aurora cannot compensate
 * for overcast skies or daylight. Under an independence assumption (space weather and
 * tropospheric weather are physically unrelated) the product of calibrated component
 * probabilities would be a probability; our components are not yet calibrated, so F is
 * reported as an experimental index and mapped to categories only.
 */
export function assessHour(
  place: GeoPoint,
  hourStart: Date,
  now: Date,
  activityCtx: ActivityContext | null,
  weather: WeatherInputs | null,
): HourAssessment {
  const darkness = estimateDarkness(place, hourStart);
  const activity = activityCtx
    ? estimateActivity(activityCtx, hourStart)
    : {
        index: null,
        localValue: null,
        level: 'unknown' as const,
        basis: 'none' as const,
        resolutionHours: 3,
        direction: 'none' as const,
        confidence: 'insufficient' as const,
        notes: ['Space-weather data are unavailable.'],
      };
  const sky = estimateSky(weather, hourStart, now);
  const horizonHours = Math.max(0, (hourStart.getTime() + HOUR / 2 - now.getTime()) / HOUR);
  const darkFactor = darkness.sunFactor * darkness.moonFactor;

  let favourability: number | null = null;
  let category: HourCategory;
  let limitingFactor: LimitingFactor = 'unknown';
  const reasons: string[] = [];
  let confidence: Confidence;

  if (darkness.sunFactor === 0) {
    category = 'too-bright';
    limitingFactor = 'darkness';
    confidence = 'high';
    reasons.push('The Sun is too close to the horizon for aurora to be visible (astronomical calculation).');
  } else if (activity.index === null || sky.clearFraction === null) {
    category = 'unknown';
    confidence = 'insufficient';
    if (activity.index === null) reasons.push('Aurora activity data are missing.');
    if (sky.clearFraction === null) reasons.push('Cloud forecast data are missing.');
  } else {
    favourability = activity.index * sky.clearFraction * darkFactor;
    category = categoryFromFavourability(favourability);
    const components: { f: LimitingFactor; v: number; c: Confidence }[] = [
      { f: 'activity', v: activity.index, c: activity.confidence },
      { f: 'clouds', v: sky.clearFraction, c: sky.confidence },
      { f: 'darkness', v: darkFactor, c: 'high' },
    ];
    const t = PARAMS.outlook.categoryThresholds;
    if (favourability >= t.promising) {
      limitingFactor = 'none';
      confidence = minConfidence(activity.confidence, sky.confidence);
      reasons.push('A favourable outlook needs every factor to hold, so confidence is limited by the least certain one.');
    } else {
      const sorted = [...components].sort((x, y) => x.v - y.v);
      limitingFactor = sorted[0]!.f;
      // A negative conclusion is as reliable as the most reliable factor that alone rules it out.
      const decisive = components.filter((x) => x.v < t.moderate);
      if (decisive.length > 0) {
        const best = decisive.reduce((a, b) => (CONF_RANK[b.c] > CONF_RANK[a.c] ? b : a));
        confidence = best.c;
        reasons.push(`The outlook is limited mainly by ${best.f === 'clouds' ? 'cloud cover' : best.f === 'activity' ? 'weak aurora activity' : 'insufficient darkness'}.`);
      } else {
        confidence = minConfidence(activity.confidence, sky.confidence);
        reasons.push('Several factors are only moderately favourable at the same time.');
      }
    }
  }

  if (horizonHours > 24 && confidence === 'high' && category !== 'too-bright') confidence = 'medium';

  return {
    time: new Date(hourStart).toISOString(),
    horizonHours: Math.round(horizonHours * 10) / 10,
    darkness,
    activity,
    sky,
    favourability: favourability === null ? null : Math.round(favourability * 1000) / 1000,
    category,
    confidence,
    confidenceReasons: [...reasons, ...activity.notes, ...sky.notes],
    limitingFactor,
  };
}
