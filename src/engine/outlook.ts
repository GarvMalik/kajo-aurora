import type {
  ActivityLevel,
  BestWindow,
  Confidence,
  DimensionSummary,
  HourAssessment,
  NightOutlook,
  OutlookCategory,
  Place,
  ProbabilityDisplay,
  Reason,
  Recommendation,
  SkyLevel,
  SourceStatus,
  SpaceWeatherInputs,
  WeatherInputs,
} from './types.ts';
import { PARAMS } from './parameters.ts';
import { computeNight } from './astro/astronomy.ts';
import { buildActivityContext } from './aurora/estimate.ts';
import { assessHour, categoryRank, CATEGORY_ORDER } from './visibility.ts';
import { minConfidence } from './weather/sky.ts';
import { currentCalibration } from './calibration/registry.ts';
import { formatHM, formatWindow } from './time.ts';
import { compassAdjective } from './geo/geo.ts';

const HOUR = 3600_000;

export interface OutlookInput {
  place: Place;
  now: Date;
  spaceWeather: SpaceWeatherInputs | null;
  weather: WeatherInputs | null;
  /** Provider statuses to pass through for provenance display. */
  sources?: SourceStatus[];
  /**
   * Evaluate the night that follows this instant instead of the coming night (e.g. tomorrow
   * night). The analysis time stays `now`, so forecast horizons remain honest.
   */
  nightFrom?: Date;
}

export const ACTIVITY_LABEL: Record<ActivityLevel, string> = {
  quiet: 'Quiet',
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  'very-high': 'Very high',
  unknown: 'Unknown',
};

export const SKY_LABEL: Record<SkyLevel, string> = {
  clear: 'Clear',
  'mostly-clear': 'Mostly clear',
  'partly-cloudy': 'Partly cloudy',
  'mostly-cloudy': 'Mostly cloudy',
  overcast: 'Overcast',
  unknown: 'Unknown',
};

export const CATEGORY_LABEL: Record<OutlookCategory | 'too-bright' | 'unknown', string> = {
  'very-low': 'Very low',
  low: 'Low',
  moderate: 'Moderate',
  promising: 'Promising',
  'highly-promising': 'Highly promising',
  'too-bright': 'Too bright',
  unknown: 'Unknown',
};

export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  'go-out': 'Go out',
  improving: 'Improving later',
  'keep-watching': 'Keep watching',
  'low-chance': 'Low chance',
  'not-favourable': 'Not favourable',
  'too-bright': 'Too bright',
  'no-data': 'No data',
};

function isKnown(h: HourAssessment): boolean {
  return categoryRank(h.category) >= 0;
}

/** Best viewing window: contiguous hours around the peak with F ≥ max(0.7·peak, moderate threshold). */
export function findBestWindow(hours: HourAssessment[]): BestWindow | null {
  const known = hours.filter((h) => h.favourability !== null && isKnown(h));
  if (known.length === 0) return null;
  const peak = known.reduce((a, b) => ((b.favourability ?? 0) > (a.favourability ?? 0) ? b : a));
  const fPeak = peak.favourability ?? 0;
  const floor = Math.max(0.7 * fPeak, PARAMS.outlook.categoryThresholds.moderate);
  if (fPeak < PARAMS.outlook.categoryThresholds.moderate) return null;
  const idx = hours.indexOf(peak);
  let s = idx;
  let e = idx;
  while (s - 1 >= 0 && (hours[s - 1]!.favourability ?? -1) >= floor) s--;
  while (e + 1 < hours.length && (hours[e + 1]!.favourability ?? -1) >= floor) e++;
  const span = hours.slice(s, e + 1);
  return {
    start: span[0]!.time,
    end: new Date(Date.parse(span[span.length - 1]!.time) + HOUR).toISOString(),
    peak: peak.time,
    category: peak.category as OutlookCategory,
    confidence: span.reduce<Confidence>((c, h) => minConfidence(c, h.confidence), 'high'),
    resolutionHours: Math.max(...span.map((h) => h.activity.resolutionHours)),
  };
}

function maxCategory(hours: HourAssessment[]): HourAssessment | null {
  let best: HourAssessment | null = null;
  for (const h of hours) {
    if (!isKnown(h)) continue;
    if (!best || (h.favourability ?? 0) > (best.favourability ?? 0)) best = h;
  }
  return best;
}

function rank(c: HourAssessment | null): number {
  return c ? categoryRank(c.category) : -1;
}

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)} %`);

function skyWord(bearing: number | null | undefined): string {
  return `${bearing !== null && bearing !== undefined ? compassAdjective(bearing) : 'northern'} sky`;
}

/** Where to look: "possibly overhead", "high in the northern sky", "low on the northern horizon". */
function activityWhere(h: HourAssessment): string {
  const a = h.activity;
  if (a.direction === 'overhead') return 'possibly overhead';
  if (a.direction === 'high') return `high in the ${skyWord(a.bearing)}`;
  if (a.direction === 'low-horizon') return `low on the ${a.bearing !== null && a.bearing !== undefined ? compassAdjective(a.bearing) : 'northern'} horizon`;
  return '';
}

/** "high (high in the northern sky)". */
function activityPhrase(h: HourAssessment): string {
  const where = activityWhere(h);
  return `${ACTIVITY_LABEL[h.activity.level].toLowerCase()}${where ? ` (${where})` : ''}`;
}

function basisPhrase(h: HourAssessment): string {
  switch (h.activity.basis) {
    case 'magnetometer':
      return 'FMI ground magnetometer observation';
    case 'nowcast':
      return 'NOAA OVATION nowcast';
    case 'nowcast-fallback':
      return 'NOAA OVATION running on its Kp fallback';
    case 'short-range':
      return 'nowcast blended into the Kp forecast';
    case 'kp-forecast':
      return `NOAA 3-hourly Kp forecast${h.activity.kp !== null && h.activity.kp !== undefined ? ` (Kp ${h.activity.kp.toFixed(1)})` : ''}`;
    default:
      return 'no data';
  }
}

export function buildNightOutlook(input: OutlookInput): NightOutlook {
  const { place, now, spaceWeather, weather } = input;
  const tz = place.timezone;
  const night = computeNight(place, input.nightFrom && input.nightFrom > now ? input.nightFrom : now);
  const ctx = spaceWeather ? buildActivityContext(spaceWeather, place, now) : null;

  const hours: HourAssessment[] = [];
  const currentHourStart = Math.floor(now.getTime() / HOUR) * HOUR;
  const start = Math.max(Date.parse(night.windowStart), currentHourStart);
  const end = Date.parse(night.windowEnd);
  for (let t = start; t < end; t += HOUR) hours.push(assessHour(place, new Date(t), now, ctx, weather));

  const darkHours = hours.filter((h) => h.category !== 'too-bright');
  const current = hours.find((h) => Date.parse(h.time) === currentHourStart) ?? null;
  const currentIsDark = current !== null && current.category !== 'too-bright';
  const best = maxCategory(darkHours);
  const bestWindow = findBestWindow(darkHours);

  const reasons: Reason[] = [];
  const changeFactors: string[] = [];
  let recommendation: Recommendation;
  let headline: string;
  let summary: string;

  const anyActivity = darkHours.some((h) => h.activity.index !== null);
  const anySky = darkHours.some((h) => h.sky.clearFraction !== null);
  // Activity and weather may each exist but never for the same hour (e.g. a Kp forecast that
  // ends before the weather begins): then nothing can be assessed.
  const anyBoth = darkHours.some((h) => h.activity.index !== null && h.sky.clearFraction !== null);
  let focus: HourAssessment | null = null;
  if (currentIsDark) focus = current;
  else if (bestWindow) focus = darkHours.find((h) => h.time === bestWindow.peak) ?? null;
  focus ??= darkHours[0] ?? current;

  // ---------------------------------------------------------------- recommendation
  if (!night.hasUsableDarkness || darkHours.length === 0) {
    recommendation = 'too-bright';
    headline = 'Too bright for aurora';
    summary = night.polarDay
      ? `The midnight sun keeps ${place.name} in daylight around the clock. Aurora cannot be seen until the nights darken again.`
      : !night.hasUsableDarkness
        ? `The Sun only dips to ${night.minSunAltitude.toFixed(0)}° below the horizon tonight, so the sky stays too bright to see aurora. In Finland the viewing season runs from late August to mid-April.`
        : `The remaining sky window over ${place.name} is too bright to see aurora right now.`;
    reasons.push({
      factor: 'darkness',
      tone: 'negative',
      text: `Lowest Sun altitude tonight: ${night.minSunAltitude.toFixed(1)}°. Aurora generally needs the Sun at least 8–10° below the horizon.`,
    });
  } else if (!anyActivity && !anySky) {
    recommendation = 'no-data';
    headline = "Can't assess right now";
    summary = 'Neither aurora activity nor weather data could be retrieved. Try again shortly.';
  } else if (!anySky) {
    // Scenario E: weather unavailable — activity-only judgement with explicit uncertainty.
    const bestAct = darkHours.reduce<HourAssessment | null>(
      (a, b) => ((b.activity.index ?? -1) > (a?.activity.index ?? -1) ? b : a),
      null,
    );
    const lvl = bestAct?.activity.level ?? 'unknown';
    recommendation = lvl === 'high' || lvl === 'very-high' || lvl === 'moderate' ? 'keep-watching' : 'low-chance';
    headline = recommendation === 'keep-watching' ? 'Aurora possible — check your sky' : 'Low chance';
    summary =
      'Weather data are unavailable, so Kajo cannot tell whether clouds will block the view. The outlook below is based on aurora activity only.';
    reasons.push({ factor: 'data', tone: 'warning', text: 'Weather forecast unavailable: local cloud cover is unknown.' });
  } else if (!anyActivity) {
    recommendation = 'no-data';
    headline = 'Aurora data unavailable';
    summary = 'Space-weather data could not be retrieved, so aurora activity is unknown. Sky conditions are shown below.';
    reasons.push({ factor: 'data', tone: 'warning', text: 'NOAA space-weather data unavailable: aurora activity is unknown.' });
  } else if (!anyBoth) {
    recommendation = 'no-data';
    headline = "Can't assess right now";
    summary = 'Aurora and weather forecasts are available, but not for the same hours tonight, so the outlook cannot be combined.';
    reasons.push({ factor: 'data', tone: 'warning', text: 'Activity and weather data do not overlap in time.' });
  } else {
    const curRank = currentIsDark ? rank(current) : -1;
    const bestRank = rank(best);
    const promisingRank = CATEGORY_ORDER.indexOf('promising');
    const moderateRank = CATEGORY_ORDER.indexOf('moderate');
    const lowRank = CATEGORY_ORDER.indexOf('low');
    const disagreeHour = darkHours.find(
      (h) => h.sky.agreement === 'disagree' && (h.activity.level === 'high' || h.activity.level === 'very-high') && h.darkness.sunFactor > 0.5,
    );
    const disagreeWithActivity = disagreeHour !== undefined;
    const whenPhrase = (h: HourAssessment) => (h === current ? 'now' : `around ${formatHM(h.time, tz)}`);

    if (curRank >= promisingRank && current!.confidence !== 'insufficient') {
      recommendation = 'go-out';
      headline = 'Go out now';
      summary = `Aurora activity is ${activityPhrase(current!)}, and the sky over ${place.name} is ${SKY_LABEL[current!.sky.level].toLowerCase()}.`;
    } else if (bestRank >= promisingRank && bestWindow) {
      recommendation = 'improving';
      const when = formatHM(bestWindow.start, tz);
      headline = currentIsDark ? `Better from ${when}` : `Promising tonight from ${when}`;
      const peak = darkHours.find((h) => h.time === bestWindow.peak) ?? best!;
      summary = `The most promising period is ${formatWindow(bestWindow.start, bestWindow.end, tz)}${
        bestWindow.resolutionHours > 1 ? ' (timing follows 3-hour geomagnetic forecast blocks)' : ''
      }. Aurora activity is expected to be ${activityPhrase(peak)}, with ${SKY_LABEL[peak.sky.level].toLowerCase()} skies.`;
    } else if (bestRank === moderateRank || disagreeWithActivity) {
      recommendation = 'keep-watching';
      headline = 'Worth watching';
      summary = disagreeHour
        ? `Aurora activity could be ${ACTIVITY_LABEL[disagreeHour.activity.level].toLowerCase()} ${whenPhrase(disagreeHour)} — ${basisPhrase(disagreeHour)} — but weather models disagree about the clouds. Check the sky; gaps may appear.`
        : `A modest chance${bestWindow ? `, best around ${formatWindow(bestWindow.start, bestWindow.end, tz)}` : ''}. Keep an eye on updates.`;
    } else if (bestRank === lowRank) {
      recommendation = 'low-chance';
      headline = 'Low chance tonight';
      summary = limitingSentence(best!, place.name, best === current ? null : formatHM(best!.time, tz));
    } else {
      recommendation = 'not-favourable';
      headline = 'Not favourable tonight';
      summary = limitingSentence(best ?? focus!, place.name, (best ?? focus) === current ? null : formatHM((best ?? focus)!.time, tz));
    }
  }

  // ---------------------------------------------------------------- reasons
  if (recommendation !== 'too-bright' && focus) {
    const a = focus.activity;
    if (a.level !== 'unknown') {
      const tone = a.level === 'high' || a.level === 'very-high' ? 'positive' : a.level === 'moderate' ? 'neutral' : 'negative';
      reasons.push({
        factor: 'activity',
        tone,
        text: `Aurora activity near ${place.name} is ${activityPhrase(focus)} — ${basisPhrase(focus)}.`,
      });
    }
    const s = focus.sky;
    if (s.level !== 'unknown') {
      const tone = s.level === 'clear' || s.level === 'mostly-clear' ? 'positive' : s.level === 'partly-cloudy' ? 'neutral' : 'negative';
      const darkSky = darkHours.map((h) => h.sky.effectiveCloud).filter((v): v is number => v !== null);
      const minC = darkSky.length ? Math.min(...darkSky) : null;
      const maxC = darkSky.length ? Math.max(...darkSky) : null;
      let text = `Cloud cover around ${formatHM(focus.time, tz)}: about ${pct(s.effectiveCloud)} (${SKY_LABEL[s.level].toLowerCase()}).`;
      if (minC !== null && maxC !== null && maxC - minC >= 30) text += ` During the dark hours it ranges from ${minC} % to ${maxC} %.`;
      else if (minC !== null && minC >= 80) text = `Cloud cover is expected to stay above 80 % through the dark hours.`;
      reasons.push({ factor: 'clouds', tone, text });
      if (s.agreement === 'disagree' || s.agreement === 'partial') {
        reasons.push({ factor: 'clouds', tone: 'warning', text: s.notes.find((n) => n.startsWith('Weather models')) ?? 'Weather models disagree about cloud cover.' });
      }
      if (s.fogRisk) reasons.push({ factor: 'weather', tone: 'warning', text: 'Fog or low visibility is possible.' });
    }
  }
  if (recommendation !== 'too-bright') {
    if (night.hasAstronomicalDarkness && night.astronomicalDusk && night.astronomicalDawn) {
      reasons.push({
        factor: 'darkness',
        tone: 'positive',
        text: `Fully dark (astronomical night) ${formatWindow(night.astronomicalDusk, night.astronomicalDawn, tz)}.`,
      });
    } else if (night.hasAstronomicalDarkness) {
      reasons.push({ factor: 'darkness', tone: 'positive', text: 'The sky gets fully dark tonight.' });
    } else {
      reasons.push({
        factor: 'darkness',
        tone: 'neutral',
        text: `The sky never gets fully dark (Sun lowest at ${night.minSunAltitude.toFixed(0)}°), so only brighter aurora will be visible.`,
      });
    }
    if (focus) {
      const m = focus.darkness.moon;
      if (m.altitude > 5 && m.illumination > 0.5) {
        reasons.push({
          factor: 'moon',
          tone: 'neutral',
          text: `A ${Math.round(m.illumination * 100)} % illuminated Moon is up and will wash out fainter aurora.`,
        });
      } else if (night.moonIlluminationAtMidnight < 0.25) {
        reasons.push({ factor: 'moon', tone: 'positive', text: 'Little moonlight tonight.' });
      }
    }
  }
  for (const n of ctx?.notes ?? []) reasons.push({ factor: 'data', tone: 'warning', text: n });
  if (ctx?.solarWind.favourable) {
    reasons.push({ factor: 'activity', tone: 'positive', text: ctx.solarWind.summary });
  }

  // ---------------------------------------------------------------- what could change
  const limiting = (best ?? focus)?.limitingFactor;
  if (recommendation === 'too-bright') {
    changeFactors.push('Nothing tonight: the limit is the Sun, which is calculated precisely.');
  } else {
    if (limiting === 'clouds' || recommendation === 'keep-watching') {
      changeFactors.push('Breaks in the cloud can open locally even when the forecast shows extensive cover; partial cloud is the least predictable part of the forecast.');
    }
    if (limiting === 'activity' || recommendation === 'low-chance' || recommendation === 'not-favourable') {
      changeFactors.push('Substorms can brighten the aurora within minutes. A sustained southward solar-wind field (Bz below −5 nT) is the usual warning sign, typically 30–90 minutes ahead.');
    }
    if (recommendation === 'go-out' || recommendation === 'improving') {
      changeFactors.push('Aurora activity fluctuates on minute time scales; a promising window is not a guarantee of a display.');
      changeFactors.push('Clouds moving in faster than forecast would close the window.');
    }
    if (darkHours.some((h) => h.activity.basis === 'kp-forecast')) {
      changeFactors.push('Later hours rely on NOAA’s 3-hourly Kp forecast, which cannot time individual substorms.');
    }
  }

  // ---------------------------------------------------------------- confidence
  let confidence: Confidence;
  const confidenceReasons: string[] = [];
  if (recommendation === 'too-bright') {
    confidence = 'high';
    confidenceReasons.push('Based on precise astronomical calculation.');
  } else if (recommendation === 'no-data') {
    confidence = 'insufficient';
    confidenceReasons.push('Key data are missing.');
  } else if (!anySky) {
    confidence = 'low';
    confidenceReasons.push('Without weather data the local visibility cannot be assessed.');
  } else {
    const decisive =
      recommendation === 'go-out' ? current : recommendation === 'improving' || recommendation === 'keep-watching' ? (bestWindow ? darkHours.find((h) => h.time === bestWindow.peak) ?? best : best) : best;
    confidence = decisive?.confidence ?? 'insufficient';
    if (recommendation === 'improving' && bestWindow) confidence = minConfidence(confidence, bestWindow.confidence);
    confidenceReasons.push(...(decisive?.confidenceReasons.slice(0, 3) ?? []));
  }

  // ---------------------------------------------------------------- dimensions
  const peakHour = bestWindow ? (darkHours.find((h) => h.time === bestWindow.peak) ?? null) : null;
  const strongest = darkHours.reduce<HourAssessment | null>((a, b) => ((b.activity.index ?? -1) > (a?.activity.index ?? -1) ? b : a), null);
  const dimensions = {
    activity: withLater(activityDimension(focus, tz), focus, strongest, (h) => h.activity.level, ACTIVITY_LEVEL_RANK, (h) => ACTIVITY_LABEL[h.activity.level], tz),
    sky: withLater(skyDimension(focus, darkHours, tz), focus, peakHour, (h) => h.sky.level, SKY_LEVEL_RANK, (h) => `${SKY_LABEL[h.sky.level]} (${pct(h.sky.effectiveCloud)})`, tz),
    darkness: darknessDimension(night, tz),
  };

  const calibration = currentCalibration();
  let probability: ProbabilityDisplay;
  const cat = recommendation === 'too-bright' ? 'too-bright' : best && isKnown(best) ? (best.category as OutlookCategory) : 'unknown';
  if (calibration.status === 'established' && bestWindow && best?.favourability !== null && best) {
    probability = {
      kind: 'calibrated',
      probability: calibration.model.apply(best.favourability ?? 0),
      windowStart: bestWindow.start,
      windowEnd: bestWindow.end,
      methodology: calibration.model.description,
      sampleSize: calibration.model.sampleSize,
    };
  } else {
    probability = { kind: 'category', category: cat, note: calibration.status === 'not-established' ? calibration.message : '' };
  }

  const staleInputsExcluded = (ctx?.notes ?? []).some((n) => n.includes('excluded') || n.includes('stale') || n.includes('outdated'));

  return {
    generatedAt: now.toISOString(),
    place,
    night,
    hours,
    current,
    bestWindow,
    recommendation,
    headline,
    summary,
    reasons,
    changeFactors,
    confidence,
    confidenceReasons: dedupe(confidenceReasons),
    dimensions,
    probability,
    sources: input.sources ?? [],
    staleInputsExcluded,
  };
}

const ACTIVITY_LEVEL_RANK: Record<string, number> = { unknown: -1, quiet: 0, low: 1, moderate: 2, high: 3, 'very-high': 4 };
const SKY_LEVEL_RANK: Record<string, number> = { unknown: -1, overcast: 0, 'mostly-cloudy': 1, 'partly-cloudy': 2, 'mostly-clear': 3, clear: 4 };

/** Attach a "later tonight" value when a later hour differs meaningfully (≥ 2 levels) from the focus hour. */
function withLater(
  d: DimensionSummary,
  focus: HourAssessment | null,
  later: HourAssessment | null,
  level: (h: HourAssessment) => string,
  ranks: Record<string, number>,
  label: (h: HourAssessment) => string,
  tz: string,
): DimensionSummary {
  if (!focus || !later || later === focus || Date.parse(later.time) <= Date.parse(focus.time)) return d;
  const diff = (ranks[level(later)] ?? -1) - (ranks[level(focus)] ?? -1);
  if (Math.abs(diff) < 2) return d;
  return { ...d, later: { label: label(later), time: later.time, timeLabel: formatHM(later.time, tz), confidence: later.confidence } };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}

function limitingSentence(h: HourAssessment, placeName: string, at: string | null): string {
  const when = at ? ` around ${at}` : '';
  switch (h.limitingFactor) {
    case 'clouds':
      if ((h.activity.level === 'high' || h.activity.level === 'very-high') && h.sky.effectiveCloud !== null)
        return `Aurora activity could be ${ACTIVITY_LABEL[h.activity.level].toLowerCase()}${when}, but clouds (about ${h.sky.effectiveCloud} %) will likely hide the sky over ${placeName}.`;
      return `Clouds (about ${h.sky.effectiveCloud ?? '—'} %) are likely to block the view over ${placeName}${when}.`;
    case 'activity':
      return `Aurora activity is expected to stay too weak to be seen from ${placeName}'s latitude, even where the sky is clear.`;
    case 'darkness':
      return 'The sky does not get dark enough for anything but very bright aurora.';
    default:
      return 'Conditions are only weakly favourable at best.';
  }
}

function activityDimension(h: HourAssessment | null, tz: string): DimensionSummary {
  if (!h || h.activity.level === 'unknown') {
    return { level: 'unknown', label: 'Unknown', detail: 'Space-weather data unavailable.', confidence: 'insufficient' };
  }
  const a = h.activity;
  const dir =
    a.direction === 'overhead'
      ? 'Possibly overhead'
      : a.direction === 'high'
        ? `High in the ${skyWord(a.bearing)}`
        : a.direction === 'low-horizon'
          ? `Low on the ${a.bearing !== null && a.bearing !== undefined ? compassAdjective(a.bearing) : 'northern'} horizon`
          : 'Nothing expected in view';
  const when = h.horizonHours < 1 ? '' : ` at ${formatHM(h.time, tz)}`;
  return {
    level: a.level,
    label: ACTIVITY_LABEL[a.level],
    detail: `${dir}${when}`,
    source: basisPhrase(h),
    confidence: a.confidence,
  };
}

function skyDimension(h: HourAssessment | null, dark: HourAssessment[], tz: string): DimensionSummary {
  if (!h || h.sky.level === 'unknown') {
    return { level: 'unknown', label: 'Unknown', detail: 'Weather data unavailable.', confidence: 'insufficient' };
  }
  const vals = dark.map((x) => x.sky.effectiveCloud).filter((v): v is number => v !== null);
  const trend =
    vals.length >= 3 ? (vals[vals.length - 1]! - vals[0]! <= -25 ? 'clearing later' : vals[vals.length - 1]! - vals[0]! >= 25 ? 'clouding over later' : '') : '';
  const when = h.horizonHours < 1 ? '' : ` at ${formatHM(h.time, tz)}`;
  const extras = [trend, h.sky.agreement === 'disagree' ? 'models disagree' : ''].filter(Boolean).join(', ');
  return {
    level: h.sky.level,
    label: SKY_LABEL[h.sky.level],
    detail: `${pct(h.sky.effectiveCloud)} cloud cover${when}${extras ? `, ${extras}` : ''}`,
    confidence: h.sky.confidence,
  };
}

function darknessDimension(n: NightOutlook['night'], tz: string): DimensionSummary {
  if (n.polarDay) return { level: 'daylight', label: 'Midnight sun', detail: 'No darkness at all tonight.', confidence: 'high' };
  if (!n.hasUsableDarkness)
    return { level: 'civil-twilight', label: 'Bright night', detail: `Sun lowest at ${n.minSunAltitude.toFixed(0)}°.`, confidence: 'high' };
  if (n.polarNight) return { level: 'dark', label: 'Polar night', detail: 'The Sun stays below the horizon all day.', confidence: 'high' };
  const label = n.hasAstronomicalDarkness ? 'Fully dark' : 'Twilight night';
  const span =
    n.nauticalDusk && n.nauticalDawn
      ? `Dark ${formatWindow(n.nauticalDusk, n.nauticalDawn, tz)}`
      : n.nauticalDusk
        ? `Dark from ${formatHM(n.nauticalDusk, tz)}`
        : `${n.darkHours} h of darkness`;
  return {
    level: n.hasAstronomicalDarkness ? 'dark' : 'nautical-twilight',
    label,
    detail: `${span}, Moon ${Math.round(n.moonIlluminationAtMidnight * 100)} %`,
    confidence: 'high',
  };
}
