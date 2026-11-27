import type { ActivityLevel, Direction, GeoPoint, OvationGrid } from '../types.ts';
import { PARAMS } from '../parameters.ts';
import { bearingDeg, distanceKm, elevationAngleDeg, geomagnetic, magneticLocalTime, normLon } from '../geo/geo.ts';

/**
 * Aurora activity at a location.
 *
 * Central idea: an observer does not need aurora directly overhead. NOAA notes aurora
 * "can be observed from as much as 1000 km away". We therefore look at all aurora within
 * line of sight and weight each by how visible it is at its elevation angle. The result,
 * V, is an "OVATION-equivalent local value" on the same 0–100 scale as NOAA OVATION.
 *
 * V is NOT a probability of seeing aurora. It is converted into a bounded activity index
 * a = 1 − exp(−V / scale) that feeds the favourability product (see visibility.ts).
 */

/** Visibility weight for aurora seen at elevation `e` degrees. */
export function elevationWeight(e: number): number {
  const g = PARAMS.geometry;
  if (e < g.minElevationDeg) return 0;
  if (e >= g.fullElevationDeg) return 1;
  const ratio = Math.sin((e * Math.PI) / 180) / Math.sin((g.fullElevationDeg * Math.PI) / 180);
  return Math.min(1, Math.max(0, ratio)) ** g.weightExponent;
}

export function activityIndex(localValue: number): number {
  return 1 - Math.exp(-Math.max(0, localValue) / PARAMS.activity.indexScale);
}

export function activityLevelFromValue(v: number | null): ActivityLevel {
  if (v === null || !Number.isFinite(v)) return 'unknown';
  const t = PARAMS.activity.levelThresholds;
  if (v >= t.veryHigh) return 'very-high';
  if (v >= t.high) return 'high';
  if (v >= t.moderate) return 'moderate';
  if (v >= t.low) return 'low';
  return 'quiet';
}

export function directionFromElevation(e: number | null): Direction {
  if (e === null) return 'none';
  if (e >= 45) return 'overhead';
  if (e >= 20) return 'high';
  return 'low-horizon';
}

export interface LocalAurora {
  /** Viewing-geometry-weighted local value (0–100). */
  value: number;
  /** Raw OVATION value in the grid cell containing the observer. */
  overheadValue: number;
  /** Bearing / elevation of the strongest weighted contribution, null if none. */
  bearing: number | null;
  elevation: number | null;
}

/** Read an OVATION grid cell (lat row, lon column 0–359). Returns 0 outside the grid. */
export function ovationAt(grid: OvationGrid, lat: number, lon: number): number {
  const row = Math.round(lat) - grid.latStart;
  if (row < 0 || row >= grid.nLat) return 0;
  const col = ((Math.round(lon) % 360) + 360) % 360;
  if (col >= grid.nLon) return 0;
  return grid.values[row * grid.nLon + col] ?? 0;
}

/**
 * Compute the local aurora value from an OVATION grid by scanning cells within line of sight.
 * Cost: ~ (2·11+1) × (2·Δlon+1) cells, about 1–2 thousand multiplications.
 */
export function localAuroraFromOvation(grid: OvationGrid, p: GeoPoint): LocalAurora {
  const maxKm = PARAMS.geometry.maxDistanceKm;
  const dLat = Math.ceil(maxKm / 111);
  const cosLat = Math.max(0.05, Math.cos((p.lat * Math.PI) / 180));
  const dLon = Math.min(180, Math.ceil(maxKm / (111 * cosLat)));
  const lat0 = Math.round(p.lat);
  const lon0 = Math.round(p.lon);
  let best = 0;
  let bestBearing: number | null = null;
  let bestElev: number | null = null;
  for (let la = lat0 - dLat; la <= lat0 + dLat; la++) {
    if (la < grid.latStart || la >= grid.latStart + grid.nLat || la > 90) continue;
    for (let lo = lon0 - dLon; lo <= lon0 + dLon; lo++) {
      const v = ovationAt(grid, la, lo);
      if (v <= 0) continue;
      const cell = { lat: la, lon: normLon(lo) };
      const d = distanceKm(p, cell);
      if (d > maxKm) continue;
      const e = elevationAngleDeg(d, PARAMS.geometry.auroraAltitudeKm);
      const w = elevationWeight(e);
      const weighted = v * w;
      // Prefer the nearer (higher) cell on ties so the reported direction is the most visible one.
      if (weighted > best + 1e-9 || (weighted > 0 && Math.abs(weighted - best) <= 1e-9 && e > (bestElev ?? -90))) {
        best = weighted;
        bestBearing = d < 30 ? null : bearingDeg(p, cell);
        bestElev = e;
      }
    }
  }
  return {
    value: best,
    overheadValue: ovationAt(grid, p.lat, p.lon),
    bearing: bestBearing,
    elevation: bestElev,
  };
}

/** Equatorward boundary of the auroral oval in magnetic latitude for a given Kp. */
export function ovalBoundary(kp: number): number {
  return PARAMS.kpModel.boundaryAtKp0 - PARAMS.kpModel.boundaryPerKp * kp;
}

/** MLT modulation factor in [mltMinFactor, 1]. */
export function mltFactor(mlt: number): number {
  const { mltPeak, mltMinFactor } = PARAMS.kpModel;
  let diff = mlt - mltPeak;
  if (diff > 12) diff -= 24;
  if (diff < -12) diff += 24;
  return mltMinFactor + (1 - mltMinFactor) * Math.max(0, Math.cos((Math.PI * diff) / 12));
}

/**
 * Kp-driven statistical oval → local OVATION-equivalent value.
 *
 * The oval is modelled along the observer's magnetic meridian as an asymmetric Gaussian
 * intensity band centred `peakOffsetDeg` poleward of the boundary λ_eq(Kp). Each latitude of the
 * band is seen at an elevation set by its distance (~111 km per degree), and weighted by
 * the same elevationWeight() used for the OVATION grid, so nowcast and forecast values
 * are on a consistent scale.
 */
export function localAuroraFromKp(p: GeoPoint, kp: number, date: Date): LocalAurora {
  const km = PARAMS.kpModel;
  const { mlat } = geomagnetic(p);
  const boundary = ovalBoundary(kp);
  const centre = boundary + km.peakOffsetDeg;
  const peak = Math.min(km.peakMax, km.peakBase + km.peakPerKp * Math.max(0, kp));
  const mltF = mltFactor(magneticLocalTime(p, date));
  const kpc = Math.max(0, kp);
  const wEq = km.equatorwardWidthBase + km.equatorwardWidthPerKp * kpc;
  const wPole = km.polewardWidthBase + km.polewardWidthPerKp * kpc;
  const profile = (lam: number) => {
    const w = lam < centre ? wEq : wPole;
    return Math.exp(-(((lam - centre) / w) ** 2));
  };
  let best = 0;
  let bestElev: number | null = null;
  let bestSign = 0;
  for (let dl = -10; dl <= 10; dl += 0.25) {
    const lam = mlat + dl;
    if (lam > 90) continue;
    const intensity = peak * mltF * profile(lam);
    if (intensity < 0.05) continue;
    const d = Math.abs(dl) * 111.2;
    const e = elevationAngleDeg(d, PARAMS.geometry.auroraAltitudeKm);
    const v = intensity * elevationWeight(e);
    if (v > best) {
      best = v;
      bestElev = e;
      bestSign = Math.sign(dl);
    }
  }
  // Magnetic north in Finland is within ~15° of true north; report N or S accordingly.
  const bearing = bestElev !== null && bestElev < 85 ? (bestSign >= 0 ? 0 : 180) : null;
  return { value: best, overheadValue: peak * mltF * profile(mlat), bearing, elevation: bestElev };
}

/**
 * Newell et al. (2007) universal solar wind–magnetosphere coupling function,
 *   dΦ/dt = v^{4/3} · B_T^{2/3} · sin^{8/3}(θ/2),  B_T = √(By² + Bz²), θ = atan2(By, Bz).
 * Returned in units of 10^3 (km/s)^{4/3} nT^{2/3} for readability. OVATION Prime itself is
 * driven by this function; we use it only for a qualitative trend indicator.
 */
export function newellCoupling(speed: number, by: number, bz: number): number {
  if (!(speed > 0) || !Number.isFinite(by) || !Number.isFinite(bz)) return NaN;
  const bt = Math.sqrt(by * by + bz * bz);
  const theta = Math.atan2(by, bz);
  return (Math.pow(speed, 4 / 3) * Math.pow(bt, 2 / 3) * Math.pow(Math.abs(Math.sin(theta / 2)), 8 / 3)) / 1000;
}
