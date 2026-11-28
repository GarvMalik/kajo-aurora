import { useSyncExternalStore } from 'react';
import type { Place } from '../../engine/types.ts';

/**
 * Tiny persisted store on top of localStorage. Everything Kajo remembers about you lives
 * here, on your device: saved places, preferences, your own sighting log and forecast
 * history. Nothing is synced to a server.
 */
function createStore<T>(key: string, initial: T, migrate?: (raw: unknown) => T) {
  let state: T = initial;
  try {
    const raw = localStorage.getItem(key);
    if (raw) state = migrate ? migrate(JSON.parse(raw)) : { ...initial, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable (private mode) — keep defaults */
  }
  const listeners = new Set<() => void>();
  const persist = () => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      /* quota or private mode */
    }
  };
  return {
    get: () => state,
    set(update: Partial<T> | ((s: T) => T)) {
      state = typeof update === 'function' ? (update as (s: T) => T)(state) : { ...state, ...update };
      persist();
      listeners.forEach((l) => l());
    },
    replace(next: T) {
      state = next;
      persist();
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    clear() {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
      state = initial;
      listeners.forEach((l) => l());
    },
  };
}

export type NotificationTrigger = 'outlook-improves' | 'activity-surge' | 'clouds-clearing' | 'window-start' | 'data-outage';

export interface Preferences {
  activePlace: Place | null;
  favourites: Place[];
  recent: Place[];
  nightVision: boolean;
  windUnit: 'ms' | 'kmh';
  cloudGapRadiusKm: number;
  onboarded: boolean;
  notifications: {
    enabled: boolean;
    triggers: Record<NotificationTrigger, boolean>;
    quietStart: string | null;
    quietEnd: string | null;
    maxPerNight: number;
  };
  /** Opt-in: also share sighting reports (coarse location) with the community map. */
  shareReports: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  activePlace: null,
  favourites: [],
  recent: [],
  nightVision: false,
  windUnit: 'ms',
  cloudGapRadiusKm: 120,
  onboarded: false,
  notifications: {
    enabled: false,
    triggers: { 'outlook-improves': true, 'activity-surge': true, 'clouds-clearing': true, 'window-start': true, 'data-outage': false },
    quietStart: null,
    quietEnd: null,
    maxPerNight: 3,
  },
  shareReports: false,
};

const LEGACY_COORD_NEAR_RE = /^(\d+(?:\.\d+)?°[NS]\s+\d+(?:\.\d+)?°[EW])\s+\(near (.+)\)$/;
const LEGACY_COORD_ONLY_RE = /^(\d+(?:\.\d+)?°[NS]\s+\d+(?:\.\d+)?°[EW])$/;

function normalizePlace(p: Place): Place {
  const mNear = LEGACY_COORD_NEAR_RE.exec(p.name);
  if (mNear) return { ...p, name: `Near ${mNear[2]}`, coordsLabel: p.coordsLabel ?? mNear[1] };
  const mOnly = LEGACY_COORD_ONLY_RE.exec(p.name);
  if (mOnly) return { ...p, name: 'Picked point', coordsLabel: p.coordsLabel ?? mOnly[1] };
  return p;
}

export const preferences = createStore<Preferences>('kajo.preferences.v1', DEFAULT_PREFERENCES, (raw) => {
  const r = (raw ?? {}) as Partial<Preferences>;
  return {
    ...DEFAULT_PREFERENCES,
    ...r,
    activePlace: r.activePlace ? normalizePlace(r.activePlace) : null,
    favourites: (r.favourites ?? []).map(normalizePlace),
    recent: (r.recent ?? []).map(normalizePlace),
    notifications: { ...DEFAULT_PREFERENCES.notifications, ...(r.notifications ?? {}), triggers: { ...DEFAULT_PREFERENCES.notifications.triggers, ...(r.notifications?.triggers ?? {}) } },
  };
});

export function usePreferences(): Preferences {
  return useSyncExternalStore(preferences.subscribe, preferences.get, preferences.get);
}

export function setActivePlace(p: Place): void {
  preferences.set((s) => ({
    ...s,
    activePlace: p,
    onboarded: true,
    recent: [p, ...s.recent.filter((x) => x.id !== p.id)].slice(0, 6),
  }));
}

export const MAX_FAVOURITES = 12;
export type FavouriteResult = 'added' | 'removed' | 'limit';

export function toggleFavourite(p: Place): FavouriteResult {
  const s = preferences.get();
  if (s.favourites.some((x) => x.id === p.id)) {
    preferences.set({ favourites: s.favourites.filter((x) => x.id !== p.id) });
    return 'removed';
  }
  if (s.favourites.length >= MAX_FAVOURITES) return 'limit';
  preferences.set({ favourites: [...s.favourites, p] });
  return 'added';
}

/* ------------------------------------------------------------------ sightings */

export interface Sighting {
  id: string;
  observedAt: string;
  saw: boolean;
  visibility: 'naked-eye' | 'camera-only' | 'none';
  intensity?: number;
  placeName?: string;
  /** IANA zone where it was logged, so the time is shown as it was experienced. */
  timezone?: string;
  /** Coarse (0.1°) coordinates, only if the user chose to attach a location. */
  lat?: number;
  lon?: number;
  shared: boolean;
  note?: string;
}

export const sightings = createStore<{ items: Sighting[] }>('kajo.sightings.v1', { items: [] });

export function useSightings(): Sighting[] {
  return useSyncExternalStore(sightings.subscribe, () => sightings.get().items, () => sightings.get().items);
}

/* ------------------------------------------------------------------ forecast history */

export interface ForecastSnapshot {
  placeId: string;
  /** Local date key of the night (start of window), e.g. "2026-12-10". */
  nightKey: string;
  /** ISO timestamps of the night window this snapshot refers to. */
  windowStart?: string;
  windowEnd?: string;
  issuedAt: string;
  recommendation: string;
  category: string;
  confidence: string;
  activityLevel: string;
  cloud: number | null;
  darkness: string;
  bestWindow: string | null;
  missing: string[];
}

export const history = createStore<{ items: ForecastSnapshot[] }>('kajo.history.v1', { items: [] });

export function useHistory(): ForecastSnapshot[] {
  return useSyncExternalStore(history.subscribe, () => history.get().items, () => history.get().items);
}

/** Record a snapshot at most every 20 minutes per place/night; keep ~10 nights. */
export function recordSnapshot(s: ForecastSnapshot): void {
  const items = history.get().items;
  const last = [...items].reverse().find((x) => x.placeId === s.placeId && x.nightKey === s.nightKey);
  if (last && Date.parse(s.issuedAt) - Date.parse(last.issuedAt) < 20 * 60_000) {
    const changed = last.recommendation !== s.recommendation || last.category !== s.category || last.activityLevel !== s.activityLevel;
    if (!changed) return;
  }
  const nights = [...new Set(items.map((x) => x.nightKey))].sort().slice(-10);
  history.replace({ items: [...items.filter((x) => nights.includes(x.nightKey)), s].slice(-400) });
}

export function clearAllLocalData(): void {
  preferences.clear();
  sightings.clear();
  history.clear();
  try {
    localStorage.removeItem('kajo.notify.log.v1');
  } catch {
    /* ignore */
  }
}
