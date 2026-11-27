import type { Confidence, GeoPoint, OutlookCategory, Place, SpaceWeatherInputs } from './types.ts';
import { PARAMS } from './parameters.ts';
import { bearingDeg, compassWord, distanceKm } from './geo/geo.ts';
import { effectiveCloud } from './weather/sky.ts';
import { sunDarknessFactor, fastSunAltitude } from './astro/astronomy.ts';
import { buildActivityContext, estimateActivity } from './aurora/estimate.ts';
import { categoryFromFavourability, categoryRank } from './visibility.ts';

/** Cloud forecast at a set of named places (from the /api/cloud-grid endpoint). */
export interface CloudGrid {
  places: (Place & { gridId: string })[];
  /** Hour starts (UTC ISO). */
  time: string[];
  models: {
    id: string;
    label: string;
    /** [placeIndex][hourIndex] */
    cloudTotal: (number | null)[][];
    cloudHigh: (number | null)[][] | null;
  }[];
  /** [placeIndex][hourIndex] wind gusts (m/s) from the first model, when available. */
  windGust?: (number | null)[][] | null;
  /** [placeIndex][hourIndex] snowfall (cm/h), when available. */
  snowfall?: (number | null)[][] | null;
  fetchedAt: string;
}

export interface CloudGapCandidate {
  place: Place;
  distanceKm: number;
  bearing: number;
  direction: string;
  /** Mean effective cloud over the target hours at the candidate and at home (same models). */
  cloud: number;
  homeCloud: number;
  improvement: number;
  category: OutlookCategory;
  /** Per-model improvement in percentage points. */
  modelImprovements: { id: string; label: string; improvement: number | null }[];
  coherent: boolean;
  confidence: Confidence;
  speculative: boolean;
  safetyNotes: string[];
}

export type CloudGapResult =
  | { status: 'suggestions'; summary: string; candidates: CloudGapCandidate[]; targetHours: string[] }
  | { status: 'home-clear' | 'activity-limited' | 'no-improvement' | 'no-darkness' | 'insufficient-data'; summary: string; candidates: []; targetHours: string[] };

export const CLOUD_GAP_RULES = {
  /** Minimum mean improvement in effective cloud (percentage points). */
  minImprovement: 30,
  /** Candidate must have at most this effective cloud. */
  maxCandidateCloud: 50,
  /** Home must be at least this cloudy to look elsewhere. */
  minHomeCloud: 50,
  /** Each model must individually show at least this improvement (robustness to model error). */
  minModelImprovement: 15,
  /** A neighbouring grid place within this radius must also be clearer (spatial coherence). */
  coherenceRadiusKm: 60,
  coherenceMinImprovement: 20,
  /** Distance limits. */
  defaultMaxKm: 120,
  hardMaxKm: 200,
  minKm: 15,
  maxResults: 3,
  /** Wind gust above which a destination is not suggested (m/s). */
  maxGust: 18,
} as const;

/**
 * Effective cloud from the regional grid. The grid carries total cloud only, and the same
 * total-only rule is used at home and at candidates, so no side gets a cirrus discount the
 * other cannot get.
 */
function gridEffective(grid: CloudGrid, modelIdx: number, placeIdx: number, hourIdx: number): number | null {
  const m = grid.models[modelIdx];
  if (!m) return null;
  const total = m.cloudTotal[placeIdx]?.[hourIdx] ?? null;
  return effectiveCloud({ total, low: null, mid: null, high: null }).value;
}

/** Interpolate the grid's effective cloud at an arbitrary point (inverse-distance weighting of the nearest 3 places within 40 km). */
function homeEffective(grid: CloudGrid, home: GeoPoint, modelIdx: number, hourIdx: number): number | null {
  const near = grid.places
    .map((p, i) => ({ i, d: distanceKm(home, p) }))
    .filter((x) => x.d <= 40)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
  if (near.length === 0) return null;
  let wsum = 0;
  let vsum = 0;
  for (const n of near) {
    const v = gridEffective(grid, modelIdx, n.i, hourIdx);
    if (v === null) continue;
    const w = 1 / Math.max(1, n.d) ** 2;
    wsum += w;
    vsum += w * v;
  }
  return wsum > 0 ? vsum / wsum : null;
}

/**
 * Find nearby places with meaningfully clearer skies during the target hours.
 *
 * `homeCloudByModel` (optional) supplies the home location's effective cloud per model id,
 * taken from the detailed point forecast for the same models; otherwise the grid is
 * interpolated at home. Comparisons always use the same models at both ends.
 */
export function findCloudGaps(args: {
  home: Place;
  grid: CloudGrid;
  spaceWeather: SpaceWeatherInputs | null;
  now: Date;
  targetHours: string[];
  maxDistanceKm?: number;
  homeCloudByModel?: Record<string, (number | null)[]>;
}): CloudGapResult {
  const { home, grid, now, targetHours } = args;
  const maxKm = Math.min(CLOUD_GAP_RULES.hardMaxKm, args.maxDistanceKm ?? CLOUD_GAP_RULES.defaultMaxKm);
  const R = CLOUD_GAP_RULES;
  if (targetHours.length === 0) {
    return { status: 'no-darkness', summary: 'There are no dark hours to plan for tonight.', candidates: [], targetHours };
  }
  // Pair each target hour (index k into targetHours / homeCloudByModel) with its grid index,
  // keeping k even when some leading hours are missing from the grid.
  const pairs = targetHours
    .map((t, k) => ({ k, hi: grid.time.findIndex((g) => Date.parse(g) === Date.parse(t)) }))
    .filter((x) => x.hi >= 0);
  const validHours = pairs.map((x) => x.hi);
  if (pairs.length === 0 || grid.models.length === 0) {
    return { status: 'insufficient-data', summary: 'Regional cloud data do not cover the hours of interest.', candidates: [], targetHours };
  }

  // Home effective cloud per model (mean over target hours). Supplied values must be on the
  // same total-cloud basis as the grid.
  const homeByModel = grid.models.map((m, mi) => {
    const vals = pairs
      .map(({ k, hi }) => {
        const supplied = args.homeCloudByModel?.[m.id]?.[k];
        return supplied !== undefined && supplied !== null ? supplied : homeEffective(grid, home, mi, hi);
      })
      .filter((v): v is number => v !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  });
  const homeVals = homeByModel.filter((v): v is number => v !== null);
  if (homeVals.length === 0) {
    return { status: 'insufficient-data', summary: 'No regional cloud data near your location.', candidates: [], targetHours };
  }
  const homeCloud = homeVals.reduce((a, b) => a + b, 0) / homeVals.length;
  if (homeCloud < R.minHomeCloud) {
    return {
      status: 'home-clear',
      summary: `Your sky is forecast to be reasonably clear (≈${Math.round(homeCloud)} % cloud). No need to travel for clearer skies.`,
      candidates: [],
      targetHours,
    };
  }

  // Activity at each candidate (latitude matters). Reuse one activity context per candidate (cheap).
  const evalActivity = (p: GeoPoint): number | null => {
    if (!args.spaceWeather) return null;
    const ctx = buildActivityContext(args.spaceWeather, p, now);
    const idx = targetHours.map((t) => estimateActivity(ctx, new Date(t)).index).filter((v): v is number => v !== null);
    return idx.length ? Math.max(...idx) : null;
  };
  const homeActivity = evalActivity(home);

  const scored: CloudGapCandidate[] = [];
  const perPlace = grid.places.map((p, pi) => {
    const d = distanceKm(home, p);
    const perModel = grid.models.map((m, mi) => {
      const vals = validHours.map((hi) => gridEffective(grid, mi, pi, hi)).filter((v): v is number => v !== null);
      const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      const h = homeByModel[mi];
      return { id: m.id, label: m.label, cloud: mean, improvement: mean !== null && h !== null && h !== undefined ? h - mean : null };
    });
    // Compare like with like: only models available at both home and this place.
    const shared = perModel.filter((x, mi) => x.cloud !== null && homeByModel[mi] !== null && homeByModel[mi] !== undefined);
    const cloud = shared.length ? shared.reduce((a, x) => a + (x.cloud as number), 0) / shared.length : null;
    const homeShared = shared.length
      ? shared.reduce((a, x) => a + (homeByModel[perModel.indexOf(x)] as number), 0) / shared.length
      : null;
    return { p, pi, d, perModel, cloud, homeShared };
  });

  for (const c of perPlace) {
    if (c.d < R.minKm || c.d > maxKm || c.cloud === null || c.homeShared === null) continue;
    const improvement = c.homeShared - c.cloud;
    if (improvement < R.minImprovement || c.cloud > R.maxCandidateCloud) continue;
    const modelImps = c.perModel.map((m) => m.improvement).filter((v): v is number => v !== null);
    if (modelImps.length === 0 || Math.min(...modelImps) < R.minModelImprovement) continue;
    // Spatial coherence: another place nearby also clearer.
    const coherent = perPlace.some(
      (o) =>
        o.pi !== c.pi &&
        o.cloud !== null &&
        o.homeShared !== null &&
        distanceKm(o.p, c.p) <= R.coherenceRadiusKm &&
        o.homeShared - o.cloud >= R.coherenceMinImprovement,
    );
    // Darkness and activity at the candidate.
    const dark = Math.max(
      ...validHours.map((hi) => sunDarknessFactor(fastSunAltitude(c.p, new Date(Date.parse(grid.time[hi]!) + 1800_000)))),
    );
    const act = evalActivity(c.p) ?? homeActivity;
    if (act === null || dark <= 0) continue;
    const f = act * (1 - c.cloud / 100) * dark;
    const category = categoryFromFavourability(f);
    if (categoryRank(category) < categoryRank('moderate')) continue;
    const safetyNotes: string[] = [];
    const gusts = validHours.map((hi) => args.grid.windGust?.[c.pi]?.[hi] ?? null).filter((v): v is number => v !== null);
    const maxGust = gusts.length ? Math.max(...gusts) : null;
    if (maxGust !== null && maxGust > R.maxGust) continue;
    if (maxGust !== null && maxGust >= 12) safetyNotes.push(`Gusty wind up to ${Math.round(maxGust)} m/s at the destination.`);
    const snow = validHours.map((hi) => args.grid.snowfall?.[c.pi]?.[hi] ?? null).filter((v): v is number => v !== null);
    if (snow.length && Math.max(...snow) >= 0.5) safetyNotes.push('Snowfall possible on the way — check road conditions.');
    const horizon = (Date.parse(targetHours[0]!) - now.getTime()) / 3600_000;
    const speculative = !coherent || horizon > 6 || modelImps.length < 2;
    const confidence: Confidence = modelImps.length < 2 ? 'low' : horizon > 12 ? 'low' : coherent ? 'medium' : 'low';
    scored.push({
      place: c.p,
      distanceKm: Math.round(c.d),
      bearing: Math.round(bearingDeg(home, c.p)),
      direction: compassWord(bearingDeg(home, c.p)),
      cloud: Math.round(c.cloud),
      homeCloud: Math.round(c.homeShared),
      improvement: Math.round(improvement),
      category,
      modelImprovements: c.perModel.map((m) => ({ id: m.id, label: m.label, improvement: m.improvement === null ? null : Math.round(m.improvement) })),
      coherent,
      confidence,
      speculative,
      safetyNotes,
    });
  }

  if (scored.length === 0) {
    // Distinguish "activity is the problem" from "nowhere clearer".
    if (homeActivity !== null && homeActivity < PARAMS.outlook.categoryThresholds.moderate) {
      return {
        status: 'activity-limited',
        summary: 'Aurora activity is too weak in this area for clearer skies elsewhere to make a real difference. Travelling is not worth it tonight.',
        candidates: [],
        targetHours,
      };
    }
    return {
      status: 'no-improvement',
      summary: `No place within ${maxKm} km is forecast to be meaningfully clearer (≥${R.minImprovement} percentage points, agreed by every model).`,
      candidates: [],
      targetHours,
    };
  }
  scored.sort((a, b) => b.improvement - a.improvement || a.distanceKm - b.distanceKm);
  const top = scored.slice(0, R.maxResults);
  // Directional summary from the circular mean of the best candidates' bearings.
  const sx = top.reduce((s, c) => s + Math.sin((c.bearing * Math.PI) / 180), 0);
  const cx = top.reduce((s, c) => s + Math.cos((c.bearing * Math.PI) / 180), 0);
  const spreadOk = Math.hypot(sx, cx) / top.length > 0.7;
  const dir = compassWord(((Math.atan2(sx, cx) * 180) / Math.PI + 360) % 360);
  const summary = spreadOk
    ? `Better sky conditions may be available ${dir} of you${top[0]!.speculative ? ' (speculative)' : ''}.`
    : `Clearer pockets may exist in several directions${top[0]!.speculative ? ' (speculative)' : ''}.`;
  return { status: 'suggestions', summary, candidates: top, targetHours };
}
