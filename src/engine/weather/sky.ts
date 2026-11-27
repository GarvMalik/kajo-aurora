import type { Confidence, ModelAgreement, SkyEstimate, SkyLevel, WeatherInputs, WeatherModelSeries } from '../types.ts';
import { PARAMS } from '../parameters.ts';
import { ageMinutes } from '../freshness.ts';

const HOUR = 3600_000;

export interface CloudLayers {
  total: number | null;
  low: number | null;
  mid: number | null;
  high: number | null;
  fog?: number | null;
  visibility?: number | null;
  precipitation?: number | null;
}

/**
 * Effective obscuring cloud fraction (0–100) for aurora viewing.
 *
 * Aurora emits at 100–300 km, above all weather, so every cloud layer can obscure it.
 * Low and mid clouds are usually optically thick. High (cirrus) cloud is frequently thin
 * enough for bright aurora to shine through. We therefore count the part of the total
 * cover that is explained only by high cloud at `highCloudOpacity` (default 60 %).
 *
 * Fog and precipitation impose a floor on obscuration. Precipitation *probability* is never
 * used as a cloud amount.
 */
export function effectiveCloud(c: CloudLayers): { value: number | null; fog: boolean } {
  const p = PARAMS.clouds;
  let value: number | null = null;
  if (c.total !== null && c.total !== undefined) {
    // The high-cloud discount needs all three layers: without low and mid we cannot tell
    // which part of the total cover is thin cirrus, so the total is used unchanged.
    const hasAllLayers = c.low !== null && c.low !== undefined && c.mid !== null && c.mid !== undefined && c.high !== null && c.high !== undefined;
    if (hasAllLayers) {
      const lowMid = Math.max(c.low!, c.mid!);
      const highOnly = Math.max(0, c.total - lowMid);
      const discount = Math.min(highOnly, c.high!) * (1 - p.highCloudOpacity);
      value = c.total - discount;
    } else {
      value = c.total;
    }
  } else if (c.low !== null || c.mid !== null) {
    // Layers without a total: random-overlap estimate of low+mid, high counted partially.
    const l = (c.low ?? 0) / 100;
    const m = (c.mid ?? 0) / 100;
    const h = ((c.high ?? 0) / 100) * p.highCloudOpacity;
    value = (1 - (1 - l) * (1 - m) * (1 - h)) * 100;
  }
  let fog = false;
  if ((c.fog ?? 0) >= p.fogFractionThreshold || (c.visibility !== null && c.visibility !== undefined && c.visibility < p.fogVisibilityM)) {
    fog = true;
    value = Math.max(value ?? 0, Math.max(c.fog ?? 0, 85));
  }
  const pr = c.precipitation ?? 0;
  if (value !== null || pr > 0) {
    if (pr >= p.heavyPrecipMm) value = Math.max(value ?? 0, p.heavyPrecipObscuration);
    else if (pr >= p.lightPrecipMm) value = Math.max(value ?? 0, p.lightPrecipObscuration);
  }
  return { value: value === null ? null : Math.max(0, Math.min(100, value)), fog };
}

export function skyLevel(effective: number | null): SkyLevel {
  if (effective === null) return 'unknown';
  const l = PARAMS.clouds.levels;
  if (effective >= l.overcast) return 'overcast';
  if (effective >= l.mostlyCloudy) return 'mostly-cloudy';
  if (effective >= l.partly) return 'partly-cloudy';
  if (effective >= l.mostlyClear) return 'mostly-clear';
  return 'clear';
}

const CONF_ORDER: Confidence[] = ['insufficient', 'low', 'medium', 'high'];
export function minConfidence(...cs: Confidence[]): Confidence {
  let idx = 3;
  for (const c of cs) idx = Math.min(idx, CONF_ORDER.indexOf(c));
  return CONF_ORDER[idx] ?? 'insufficient';
}
export function downgrade(c: Confidence): Confidence {
  const i = CONF_ORDER.indexOf(c);
  return CONF_ORDER[Math.max(1, i - 1)] ?? 'low';
}

/** Index of hour `t` in a series (exact hour match), or -1. Builds and caches a lookup. */
const indexCache = new WeakMap<WeatherModelSeries, Map<number, number>>();
export function seriesIndex(series: WeatherModelSeries, t: Date): number {
  let map = indexCache.get(series);
  if (!map) {
    map = new Map();
    series.time.forEach((iso, i) => map!.set(Date.parse(iso), i));
    indexCache.set(series, map);
  }
  return map.get(Math.floor(t.getTime() / HOUR) * HOUR) ?? -1;
}

function at<T>(arr: (T | null)[] | null | undefined, i: number): T | null {
  if (!arr || i < 0) return null;
  const v = arr[i];
  return v === undefined ? null : v;
}

function meanOf(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Statuses for model series: a model is stale when the server fetched it too long ago. */
export function usableModels(weather: WeatherInputs, now: Date): { models: WeatherModelSeries[]; staleOnly: boolean } {
  const fresh: WeatherModelSeries[] = [];
  const stale: WeatherModelSeries[] = [];
  for (const m of weather.models) {
    const status = weather.statuses.find((s) => s.id === m.id);
    const age = ageMinutes(status?.fetchedAt ?? null, now);
    if (status?.state === 'stale' || (age !== null && age > PARAMS.freshness.weatherFetchedStaleMin)) stale.push(m);
    else fresh.push(m);
  }
  if (fresh.length) return { models: fresh, staleOnly: false };
  return { models: stale, staleOnly: stale.length > 0 };
}

export function estimateSky(weather: WeatherInputs | null, hourStart: Date, now: Date): SkyEstimate {
  const notes: string[] = [];
  const empty: SkyEstimate = {
    effectiveCloud: null,
    clearFraction: null,
    totalCloud: null,
    lowCloud: null,
    midCloud: null,
    highCloud: null,
    spread: null,
    perModel: [],
    agreement: 'none',
    fogRisk: false,
    precipitation: null,
    level: 'unknown',
    confidence: 'insufficient',
    notes: ['Weather forecast data are unavailable, so local sky conditions cannot be assessed.'],
  };
  if (!weather || weather.models.length === 0) return empty;
  const { models, staleOnly } = usableModels(weather, now);
  const perModel: SkyEstimate['perModel'] = [];
  const totals: (number | null)[] = [];
  const lows: (number | null)[] = [];
  const mids: (number | null)[] = [];
  const highs: (number | null)[] = [];
  const precs: (number | null)[] = [];
  let fogRisk = false;
  for (const m of models) {
    const i = seriesIndex(m, hourStart);
    if (i < 0) continue;
    const layers: CloudLayers = {
      total: at(m.cloudTotal, i),
      low: at(m.cloudLow, i),
      mid: at(m.cloudMid, i),
      high: at(m.cloudHigh, i),
      fog: at(m.fog, i),
      visibility: at(m.visibility, i),
      precipitation: at(m.precipitation, i),
    };
    const eff = effectiveCloud(layers);
    if (eff.value === null) continue;
    perModel.push({ id: m.id, label: m.label, effectiveCloud: Math.round(eff.value) });
    totals.push(layers.total);
    lows.push(layers.low);
    mids.push(layers.mid);
    highs.push(layers.high);
    precs.push(layers.precipitation ?? null);
    fogRisk ||= eff.fog;
  }
  if (perModel.length === 0) {
    return { ...empty, notes: ['No weather model covers this hour.'] };
  }
  const effs = perModel.map((p) => p.effectiveCloud as number);
  let effective = effs.reduce((a, b) => a + b, 0) / effs.length;
  const spread = Math.max(...effs) - Math.min(...effs);
  const c = PARAMS.clouds;
  let agreement: ModelAgreement;
  if (effs.length === 1) agreement = 'single-model';
  else if (spread < c.agreeSpread) agreement = 'agree';
  else if (spread < c.disagreeSpread) agreement = 'partial';
  else agreement = 'disagree';

  // Station observation for the current hour.
  let observedCloud: number | null = null;
  const obs = weather.observation;
  const hourMs = Math.floor(now.getTime() / HOUR) * HOUR;
  if (obs && obs.cloudOktas !== null && hourStart.getTime() === hourMs) {
    const age = ageMinutes(obs.time, now);
    if (age !== null && age <= c.observationMaxAgeMin) {
      observedCloud = obs.cloudOktas >= 9 ? 100 : (obs.cloudOktas / 8) * 100;
      const diff = Math.abs(observedCloud - effective);
      if (diff >= c.observationConflict) {
        notes.push(
          `The latest observation at ${obs.stationName} (${obs.cloudOktas >= 9 ? 'sky obscured' : `${obs.cloudOktas}/8 cloud`}) differs strongly from the models (${Math.round(effective)} %).`,
        );
      }
      effective = (1 - c.observationWeight) * effective + c.observationWeight * observedCloud;
    }
  }

  // Confidence.
  const horizon = Math.max(0, (hourStart.getTime() + HOUR / 2 - now.getTime()) / HOUR);
  let confidence: Confidence = 'high';
  if (agreement === 'single-model') {
    confidence = minConfidence(confidence, 'medium');
    notes.push('Only one weather model is available for this hour.');
  } else if (agreement === 'partial') {
    confidence = minConfidence(confidence, 'medium');
    notes.push(`Weather models partly disagree (${Math.min(...effs)}–${Math.max(...effs)} % cloud).`);
  } else if (agreement === 'disagree') {
    confidence = minConfidence(confidence, 'low');
    notes.push(`Weather models disagree strongly: ${Math.min(...effs)}–${Math.max(...effs)} % effective cloud.`);
  }
  if (horizon > PARAMS.confidence.cloudMediumMaxHours) confidence = minConfidence(confidence, 'low');
  else if (horizon > PARAMS.confidence.cloudHighMaxHours) confidence = minConfidence(confidence, 'medium');
  const [lo, hi] = PARAMS.confidence.uncertainCloudBand;
  if (effective >= lo && effective <= hi) {
    confidence = minConfidence(confidence, 'medium');
    notes.push('Partial cloud is hard to forecast precisely; gaps may open or close locally.');
  }
  if (observedCloud !== null && Math.abs(observedCloud - effs.reduce((a, b) => a + b, 0) / effs.length) >= c.observationConflict) {
    confidence = downgrade(confidence);
  }
  if (staleOnly) {
    confidence = minConfidence(confidence, 'low');
    notes.push('Only an outdated weather forecast is available; refresh when online.');
  }
  if (fogRisk) notes.push('Fog or very low visibility is possible.');

  const total = meanOf(totals);
  const precipitation = meanOf(precs);
  return {
    effectiveCloud: Math.round(effective),
    clearFraction: 1 - effective / 100,
    totalCloud: total === null ? null : Math.round(total),
    lowCloud: meanOf(lows) === null ? null : Math.round(meanOf(lows)!),
    midCloud: meanOf(mids) === null ? null : Math.round(meanOf(mids)!),
    highCloud: meanOf(highs) === null ? null : Math.round(meanOf(highs)!),
    spread: Math.round(spread),
    perModel,
    agreement,
    fogRisk,
    precipitation,
    level: skyLevel(effective),
    observedCloud,
    confidence,
    notes,
  };
}
