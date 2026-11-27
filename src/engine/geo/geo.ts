import type { GeoPoint } from '../types.ts';

export const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

export const toRad = (d: number): number => d * DEG;
export const toDeg = (r: number): number => r / DEG;

/** Normalise longitude to [-180, 180). */
export function normLon(lon: number): number {
  const x = ((((lon + 180) % 360) + 360) % 360) - 180;
  return Object.is(x, -0) ? 0 : x;
}

/** Great-circle distance in km (haversine). */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b, degrees clockwise from true north [0, 360). */
export function bearingDeg(a: GeoPoint, b: GeoPoint): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Destination point given start, bearing (deg) and distance (km). */
export function destination(start: GeoPoint, bearing: number, distKm: number): GeoPoint {
  const δ = distKm / EARTH_RADIUS_KM;
  const θ = toRad(bearing);
  const φ1 = toRad(start.lat);
  const λ1 = toRad(start.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lon: normLon(toDeg(λ2)) };
}

const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const COMPASS_8_WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

export function compassPoint(bearing: number): string {
  return COMPASS_16[Math.round(((bearing % 360) + 360) % 360 / 22.5) % 16] ?? 'N';
}

const COMPASS_8_ADJ = ['northern', 'north-eastern', 'eastern', 'south-eastern', 'southern', 'south-western', 'western', 'north-western'];

export function compassAdjective(bearing: number): string {
  return COMPASS_8_ADJ[Math.round(((bearing % 360) + 360) % 360 / 45) % 8] ?? 'northern';
}

export function compassWord(bearing: number): string {
  return COMPASS_8_WORDS[Math.round(((bearing % 360) + 360) % 360 / 45) % 8] ?? 'north';
}

/**
 * Elevation angle (degrees) at which an observer sees a point at altitude `altitudeKm`
 * located `groundDistanceKm` away along the surface (spherical Earth, no refraction).
 *   tan(e) = (cos θ − R/(R+h)) / sin θ,  θ = d / R
 */
export function elevationAngleDeg(groundDistanceKm: number, altitudeKm: number): number {
  if (groundDistanceKm <= 0.001) return 90;
  const θ = groundDistanceKm / EARTH_RADIUS_KM;
  const k = EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altitudeKm);
  return toDeg(Math.atan2(Math.cos(θ) - k, Math.sin(θ)));
}

/**
 * Centred-dipole geomagnetic coordinates from the IGRF-14 degree-1 Gauss coefficients
 * for epoch 2025.0 (g10 = −29350.0, g11 = −1410.3, h11 = 4545.5 nT). This places the
 * north geomagnetic pole at ≈80.8°N, 72.8°W.
 *
 * Limitation: a centred dipole differs from AACGM/CGM latitude by up to ~1° in
 * Fennoscandia. This is acceptable for Kp-based outlooks whose own uncertainty is
 * several degrees, and is documented in FORECAST_METHODOLOGY.md.
 */
const G10 = -29350.0;
const G11 = -1410.3;
const H11 = 4545.5;
const B0 = Math.sqrt(G10 * G10 + G11 * G11 + H11 * H11);
export const GEOMAGNETIC_POLE: GeoPoint = {
  lat: 90 - toDeg(Math.acos(-G10 / B0)),
  lon: toDeg(Math.atan2(-H11, -G11)),
};

export interface MagneticCoords {
  /** Geomagnetic (dipole) latitude, degrees. */
  mlat: number;
  /** Geomagnetic (dipole) longitude, degrees [-180, 180). */
  mlon: number;
}

export function geomagnetic(p: GeoPoint): MagneticCoords {
  const φ = toRad(p.lat);
  const λ = toRad(p.lon);
  const φp = toRad(GEOMAGNETIC_POLE.lat);
  const λp = toRad(GEOMAGNETIC_POLE.lon);
  // Rotate geographic Cartesian coordinates into the dipole frame.
  const x = Math.cos(φ) * Math.cos(λ);
  const y = Math.cos(φ) * Math.sin(λ);
  const z = Math.sin(φ);
  // Rotation about z by λp, then about y by (90° − φp).
  const x1 = x * Math.cos(λp) + y * Math.sin(λp);
  const y1 = -x * Math.sin(λp) + y * Math.cos(λp);
  const z1 = z;
  const colat = Math.PI / 2 - φp;
  const x2 = x1 * Math.cos(colat) - z1 * Math.sin(colat);
  const z2 = x1 * Math.sin(colat) + z1 * Math.cos(colat);
  const mlat = toDeg(Math.asin(Math.max(-1, Math.min(1, z2))));
  const mlon = normLon(toDeg(Math.atan2(y1, x2)));
  return { mlat, mlon };
}

/** Subsolar point (approximate, ±0.1°), adequate for magnetic local time. */
export function subsolarPoint(date: Date): GeoPoint {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = toRad((357.528 + 0.9856003 * n) % 360);
  const λ = toRad(L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const ε = toRad(23.439 - 0.0000004 * n);
  const dec = Math.asin(Math.sin(ε) * Math.sin(λ));
  const ra = Math.atan2(Math.cos(ε) * Math.sin(λ), Math.cos(λ));
  // Greenwich mean sidereal time (deg)
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  const lon = normLon(toDeg(ra) - gmst);
  return { lat: toDeg(dec), lon };
}

/**
 * Magnetic local time (hours, 0–24) using the dipole approximation:
 * MLT = 12 + (mlon − mlon_subsolar) / 15.
 */
export function magneticLocalTime(p: GeoPoint, date: Date): number {
  const m = geomagnetic(p);
  const s = geomagnetic(subsolarPoint(date));
  const mlt = 12 + (m.mlon - s.mlon) / 15;
  return ((mlt % 24) + 24) % 24;
}

/** Round a coordinate for privacy / cache keys. */
export function roundCoord(value: number, step: number): number {
  const r = Math.round(value / step) * step;
  return Number(r.toFixed(4));
}
