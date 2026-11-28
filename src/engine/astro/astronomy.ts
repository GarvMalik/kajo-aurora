import * as Astronomy from 'astronomy-engine';
import type { GeoPoint, MoonState, NightTimes, DarknessLevel } from '../types.ts';
import { PARAMS } from '../parameters.ts';
import { subsolarPoint } from '../geo/geo.ts';

/**
 * Astronomical calculations via astronomy-engine (Don Cross, MIT licence), which is
 * accurate to well under an arcminute for the Sun and Moon — far better than needed here.
 * Refraction is applied ("normal") so that sunrise/sunset match published almanac times.
 */

const HOUR = 3600_000;

function observer(p: GeoPoint, elevation = 0): Astronomy.Observer {
  return new Astronomy.Observer(p.lat, p.lon, elevation);
}

export function sunAltitude(p: GeoPoint, date: Date): number {
  const obs = observer(p);
  const eq = Astronomy.Equator(Astronomy.Body.Sun, date, obs, true, true);
  return Astronomy.Horizon(date, obs, eq.ra, eq.dec, 'normal').altitude;
}

/**
 * Fast approximate solar altitude (±0.2°) used for dense sampling loops. Event times
 * (sunset, twilight) are refined with astronomy-engine's searches.
 */
export function fastSunAltitude(p: GeoPoint, date: Date): number {
  const s = subsolarPoint(date);
  const φ = (p.lat * Math.PI) / 180;
  const δ = (s.lat * Math.PI) / 180;
  const H = ((p.lon - s.lon) * Math.PI) / 180;
  const alt = Math.asin(Math.sin(φ) * Math.sin(δ) + Math.cos(φ) * Math.cos(δ) * Math.cos(H));
  // Approximate refraction near the horizon (Bennett), negligible below −1°.
  const deg = (alt * 180) / Math.PI;
  const refr = deg > -1 ? 1.02 / Math.tan(((deg + 10.3 / (deg + 5.11)) * Math.PI) / 180) / 60 : 0;
  return deg + refr;
}

export function moonState(p: GeoPoint, date: Date): MoonState {
  const obs = observer(p);
  const eq = Astronomy.Equator(Astronomy.Body.Moon, date, obs, true, true);
  const hor = Astronomy.Horizon(date, obs, eq.ra, eq.dec, 'normal');
  const illum = Astronomy.Illumination(Astronomy.Body.Moon, date);
  return {
    altitude: hor.altitude,
    illumination: illum.phase_fraction,
    phaseAngle: Astronomy.MoonPhase(date),
  };
}

export function darknessLevel(sunAlt: number): DarknessLevel {
  if (sunAlt > -0.833) return 'daylight';
  if (sunAlt > -6) return 'civil-twilight';
  if (sunAlt > -12) return 'nautical-twilight';
  if (sunAlt > -18) return 'astronomical-twilight';
  return 'dark';
}

/** Sun-only darkness factor: 0 at −6°, rising linearly to 1 at −15°. */
export function sunDarknessFactor(sunAlt: number): number {
  const { zeroAt, fullAt } = PARAMS.darkness;
  return Math.max(0, Math.min(1, (zeroAt - sunAlt) / (zeroAt - fullAt)));
}

/**
 * Moonlight penalty: scattered moonlight raises the sky background and hides faint aurora.
 * factor = 1 − maxPenalty · illumination · sin(moon altitude). Full Moon at zenith → 0.7.
 * Moonlight does not hide bright aurora (FMI), so the penalty is deliberately bounded.
 */
export function moonFactor(moon: MoonState): number {
  if (moon.altitude <= 0) return 1;
  return 1 - PARAMS.darkness.moonMaxPenalty * moon.illumination * Math.sin((moon.altitude * Math.PI) / 180);
}

export function moonPhaseName(phaseAngle: number): string {
  const a = ((phaseAngle % 360) + 360) % 360;
  if (a < 12 || a >= 348) return 'New Moon';
  if (a < 80) return 'Waxing crescent';
  if (a < 100) return 'First quarter';
  if (a < 168) return 'Waxing gibbous';
  if (a < 192) return 'Full Moon';
  if (a < 260) return 'Waning gibbous';
  if (a < 280) return 'Last quarter';
  return 'Waning crescent';
}

function iso(t: Astronomy.AstroTime | null): string | null {
  return t ? t.date.toISOString() : null;
}

/** Search for the first time in [start, end] at which the Sun crosses `altitude` in `direction` (+1 rising, −1 setting). */
function searchSun(p: GeoPoint, direction: 1 | -1, start: Date, end: Date, altitude: number): string | null {
  const limitDays = (end.getTime() - start.getTime()) / 86400000;
  if (limitDays <= 0) return null;
  const t =
    altitude === -0.833
      ? Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer(p), direction, start, limitDays)
      : Astronomy.SearchAltitude(Astronomy.Body.Sun, observer(p), direction, start, limitDays, altitude);
  return iso(t);
}

function searchMoon(p: GeoPoint, direction: 1 | -1, start: Date, limitDays: number): string | null {
  return iso(Astronomy.SearchRiseSet(Astronomy.Body.Moon, observer(p), direction, start, limitDays));
}

/**
 * Determine the night to evaluate.
 *
 * Rule: starting from `now`, the "night of interest" is the next period in which the
 * Sun is below −6° (nautical twilight or darker), searched within the next 24 h. If we
 * are already inside such a period, the window starts now. If the Sun never gets below
 * −6° in the next 24 h (Finnish summer: white nights / midnight sun), the window spans
 * the 24 h and `hasUsableDarkness` is false.
 *
 * The window always starts at the top of the current hour so that hourly forecasts align.
 */
export function computeNight(p: GeoPoint, now: Date): NightTimes {
  const startHour = new Date(Math.floor(now.getTime() / HOUR) * HOUR);

  // Sample sun altitude every 10 minutes to find the dark period robustly,
  // including polar day/night where rise/set searches return null.
  const step = 10 * 60_000;
  const scanDark = (fromMs: number) => {
    const endMs = fromMs + 30 * HOUR;
    let dStart: number | null = null;
    let dEnd: number | null = null;
    let mAlt = Infinity;
    let mAt = fromMs;
    for (let t = fromMs; t <= endMs; t += step) {
      const alt = fastSunAltitude(p, new Date(t));
      const inDark = alt <= PARAMS.darkness.zeroAt;
      if (dStart === null) {
        if (t - fromMs > 24 * HOUR) break; // dark period must start within 24 h
        if (inDark) dStart = t;
      } else if (!inDark) {
        dEnd = t;
        break;
      }
      if (dStart !== null && alt < mAlt) {
        mAlt = alt;
        mAt = t;
      }
    }
    return { darkStart: dStart, darkEnd: dEnd, minAlt: mAlt, minAt: mAt };
  };

  const nowAlt = fastSunAltitude(p, now);
  const risingNow = fastSunAltitude(p, new Date(now.getTime() + step)) > nowAlt;
  let { darkStart, darkEnd, minAlt, minAt } = scanDark(startHour.getTime());
  let rolledOver = false;

  // Morning dawn rollover (T1): if we are only catching the tail end of last night's
  // twilight (solar midnight already passed, Sun above nautical-dawn −12° and rising),
  // skip ahead to the coming evening's night instead of showing a 1-hour "too bright" night.
  if (darkStart !== null && darkEnd !== null && darkStart === startHour.getTime() && minAt <= now.getTime() && nowAlt > -12 && risingNow) {
    const next = scanDark(darkEnd);
    darkStart = next.darkStart;
    darkEnd = next.darkEnd;
    minAlt = next.minAlt;
    minAt = next.minAt;
    rolledOver = true;
  }

  let windowStart: number;
  let windowEnd: number;
  if (darkStart === null) {
    // No darkness in the next 24 h. Evaluate the lowest point of the coming 24 h.
    windowStart = startHour.getTime();
    windowEnd = startHour.getTime() + 24 * HOUR;
    minAlt = Infinity;
    for (let t = windowStart; t <= windowEnd; t += step) {
      const a = fastSunAltitude(p, new Date(t));
      if (a < minAlt) {
        minAlt = a;
        minAt = t;
      }
    }
  } else {
    windowStart = Math.max(startHour.getTime(), Math.floor(darkStart / HOUR) * HOUR);
    windowEnd = darkEnd !== null ? Math.ceil(darkEnd / HOUR) * HOUR : windowStart + 24 * HOUR;
    // Include the evening twilight hour before darkness if the window starts later than now.
    if ((nowAlt > PARAMS.darkness.zeroAt || rolledOver) && windowStart > startHour.getTime()) windowStart -= HOUR;
  }

  // Refine the minimum with the precise ephemeris around the sampled minimum (±10 min).
  if (Number.isFinite(minAlt)) {
    minAlt = Math.min(...[-step, 0, step].map((dt) => sunAltitude(p, new Date(minAt + dt))));
  }

  // Polar night: never report more than a 24-hour night.
  windowEnd = Math.min(windowEnd, windowStart + 24 * HOUR);
  const ws = new Date(windowStart);
  const we = new Date(windowEnd);

  // Anchor twilight searches on the solar midnight of this night (the Sun's lowest point
  // within ±12 h of the window start). Every dusk event lies in the 12 h before it and every
  // dawn event in the 12 h after it — also after midnight in a Lapland winter, when the
  // window starts long after the previous afternoon's sunset.
  let solarMidnight = windowStart;
  let lowest = Infinity;
  for (let t = windowStart - 12 * HOUR; t <= windowStart + 12 * HOUR; t += step) {
    const a = fastSunAltitude(p, new Date(t));
    if (a < lowest) {
      lowest = a;
      solarMidnight = t;
    }
  }
  const before = new Date(solarMidnight - 12 * HOUR);
  const mid0 = new Date(solarMidnight);
  const after = new Date(solarMidnight + 12 * HOUR);
  const dusk = (alt: number) => searchSun(p, -1, before, mid0, alt);
  const dawn = (alt: number) => searchSun(p, 1, mid0, after, alt);

  const sunset = dusk(-0.833);
  const sunrise = dawn(-0.833);
  const civilDusk = dusk(-6);
  const nauticalDusk = dusk(-12);
  const astronomicalDusk = dusk(-18);
  const civilDawn = dawn(-6);
  const nauticalDawn = dawn(-12);
  const astronomicalDawn = dawn(-18);

  // Count hours below −12° within the window.
  let darkMinutes = 0;
  for (let t = windowStart; t < windowEnd; t += step) {
    if (fastSunAltitude(p, new Date(t)) <= -12) darkMinutes += 10;
  }

  const mid = new Date((windowStart + windowEnd) / 2);
  const moonMid = moonState(p, mid);
  const moonrise = searchMoon(p, 1, ws, (windowEnd - windowStart) / 86400000 + 0.01);
  const moonset = searchMoon(p, -1, ws, (windowEnd - windowStart) / 86400000 + 0.01);

  // Polar markers: sun above horizon all 24 h, or below all 24 h.
  let maxAlt24 = -Infinity;
  let minAlt24 = Infinity;
  for (let t = startHour.getTime(); t <= startHour.getTime() + 24 * HOUR; t += 20 * 60_000) {
    const a = fastSunAltitude(p, new Date(t));
    maxAlt24 = Math.max(maxAlt24, a);
    minAlt24 = Math.min(minAlt24, a);
  }

  return {
    windowStart: ws.toISOString(),
    windowEnd: we.toISOString(),
    sunset,
    sunrise,
    civilDusk,
    civilDawn,
    nauticalDusk,
    nauticalDawn,
    astronomicalDusk,
    astronomicalDawn,
    minSunAltitude: Number(minAlt.toFixed(2)),
    hasAstronomicalDarkness: minAlt <= -18,
    hasUsableDarkness: minAlt <= PARAMS.darkness.usableSunAltitude,
    darkHours: Math.round((darkMinutes / 60) * 10) / 10,
    moonrise,
    moonset,
    moonIlluminationAtMidnight: moonMid.illumination,
    moonPhaseName: moonPhaseName(moonMid.phaseAngle),
    polarDay: minAlt24 > -0.833,
    polarNight: maxAlt24 < -0.833,
  };
}

/** Next principal Moon phases after `date` (for the Science / Forecast pages). */
export function upcomingMoonQuarters(date: Date, count = 4): { name: string; time: string }[] {
  const names = ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'];
  const out: { name: string; time: string }[] = [];
  let q = Astronomy.SearchMoonQuarter(date);
  for (let i = 0; i < count; i++) {
    out.push({ name: names[q.quarter] ?? 'Moon phase', time: q.time.date.toISOString() });
    q = Astronomy.NextMoonQuarter(q);
  }
  return out;
}
