import type { GeoPoint, Place } from '../engine/types.ts';
import { distanceKm } from '../engine/geo/geo.ts';
import placesFi from '../data/places-fi.json';

/**
 * Region configuration. Finland is the first supported region; the structure is built so
 * Sweden, Norway and Iceland can be added by supplying a gazetteer and bounding box.
 */
export interface Region {
  id: string;
  name: string;
  country: string;
  timezone: string;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  places: Place[];
  /** Subset of places sampled for the regional cloud map / cloud-gap finder. */
  gridPlaces: Place[];
  defaultPlaceId: string;
}

const KIND_PRIORITY: Record<string, number> = { destination: 4, city: 3, town: 2, village: 1 };

/**
 * Pick a spatially even subset of places (greedy, by importance, with a minimum spacing).
 * Deterministic so client and server agree on the grid.
 */
export function selectGridPlaces(places: Place[], minSpacingKm: number, max: number): Place[] {
  const ranked = [...places].sort(
    (a, b) =>
      (KIND_PRIORITY[b.kind ?? 'village'] ?? 0) - (KIND_PRIORITY[a.kind ?? 'village'] ?? 0) ||
      (b.population ?? 0) - (a.population ?? 0) ||
      a.id.localeCompare(b.id),
  );
  const chosen: Place[] = [];
  for (const p of ranked) {
    if (chosen.length >= max) break;
    if (chosen.every((c) => distanceKm(c, p) >= minSpacingKm)) chosen.push(p);
  }
  return chosen.sort((a, b) => b.lat - a.lat || a.lon - b.lon);
}

const FI_PLACES = (placesFi as Place[]).map((p) => ({ ...p, country: 'FI' }));

export const FINLAND: Region = {
  id: 'fi',
  name: 'Finland',
  country: 'FI',
  timezone: 'Europe/Helsinki',
  bbox: [19.0, 59.5, 31.6, 70.1],
  places: FI_PLACES,
  gridPlaces: selectGridPlaces(FI_PLACES, 38, 110),
  defaultPlaceId: 'fi-tampere',
};

export const REGIONS: Region[] = [FINLAND];

/** Area in which the API accepts coordinates (Fennoscandia, Iceland, Baltics). */
export const SUPPORTED_BBOX: [number, number, number, number] = [-25, 54, 35, 72];

export function inSupportedArea(p: GeoPoint): boolean {
  const [w, s, e, n] = SUPPORTED_BBOX;
  return p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
}

/**
 * Coarse outline of Finland incl. Åland and coastal waters (lat, lon). The bounding box alone
 * would also contain Kiruna and Alta, giving them the wrong time zone (+1 h). Accuracy ~10 km,
 * which is enough for choosing a region and a fallback time zone.
 */
const FINLAND_OUTLINE: [number, number][] = [
  [65.8, 23.95], [66.4, 23.5], [67.0, 23.65], [67.6, 23.4], [68.2, 23.0], [68.45, 22.0], [68.7, 21.0],
  [69.07, 20.5], [69.3, 21.3], [68.95, 22.4], [68.75, 23.6], [68.65, 24.9], [69.05, 25.75], [69.6, 25.9],
  [69.95, 26.4], [70.12, 27.6], [70.1, 28.4], [69.75, 29.35], [69.3, 29.3], [69.0, 28.9], [68.6, 28.5],
  [68.1, 30.0], [67.65, 29.9], [66.95, 29.1], [66.4, 29.7], [66.0, 30.1], [65.65, 29.8], [65.2, 29.6],
  [64.6, 30.1], [64.2, 30.6], [63.8, 30.0], [63.3, 31.2], [62.9, 31.6], [62.3, 31.2], [61.6, 30.2],
  [61.1, 29.4], [60.65, 28.0], [60.4, 27.6], [60.25, 26.5], [60.05, 25.3], [59.85, 24.0], [59.65, 22.5],
  [59.75, 21.0], [59.9, 19.3], [60.5, 19.3], [60.75, 20.8], [61.5, 21.1], [62.3, 20.9], [63.0, 21.0],
  [63.6, 22.1], [64.1, 23.3], [64.7, 24.2], [65.3, 24.9], [65.6, 24.3],
];

function inPolygon(p: GeoPoint, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i]!;
    const [yj, xj] = poly[j]!;
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function regionFor(p: GeoPoint): Region | null {
  if (inPolygon(p, FINLAND_OUTLINE)) return FINLAND;
  return null;
}

/** Best-effort IANA zone for arbitrary coordinates in the supported area. */
export function guessTimezone(p: GeoPoint): string {
  if (regionFor(p)?.id === 'fi') {
    // Åland uses Europe/Mariehamn (same offsets as Helsinki).
    return p.lon < 21 && p.lat < 60.6 ? 'Europe/Mariehamn' : 'Europe/Helsinki';
  }
  if (p.lon < -12) return 'Atlantic/Reykjavik';
  if (p.lat > 54 && p.lon > 21.5 && p.lat < 59.8) return p.lat < 56.5 ? 'Europe/Vilnius' : p.lat < 57.6 ? 'Europe/Riga' : 'Europe/Tallinn';
  // Rough Norway/Sweden split: everything north of Sweden's northernmost point (69.06°N) that is
  // not Finland is Norway; further south, the border meridians.
  if (p.lat >= 69.07) return 'Europe/Oslo';
  if (p.lat > 58 && (p.lon < 11.5 || (p.lat > 63 && p.lon < 14) || (p.lat > 67 && p.lon < 18.5))) return 'Europe/Oslo';
  return 'Europe/Stockholm';
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase('fi')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** On-device place search (no network): prefix matches first, then substring. */
export function searchPlaces(query: string, limit = 8): Place[] {
  const q = norm(query.trim());
  if (q.length < 2) return [];
  const all = REGIONS.flatMap((r) => r.places);
  const prefix = all.filter((p) => norm(p.name).startsWith(q) || norm(p.name).split(/[\s(]+/).some((w) => w.startsWith(q)));
  const sub = all.filter((p) => !prefix.includes(p) && norm(p.name).includes(q));
  return [...prefix, ...sub].slice(0, limit);
}

export function placeById(id: string): Place | null {
  for (const r of REGIONS) {
    const p = r.places.find((x) => x.id === id);
    if (p) return p;
  }
  return null;
}

/** Featured places shown on first run (spread south→north). */
export const FEATURED_PLACE_IDS = [
  'fi-helsinki',
  'fi-turku',
  'fi-tampere',
  'fi-oulu',
  'fi-rovaniemi',
  'fi-sodankylä',
  'fi-kittilä',
  'fi-levi',
  'fi-ivalo',
  'fi-inari',
  'fi-saariselkä',
  'fi-kilpisjärvi',
];
