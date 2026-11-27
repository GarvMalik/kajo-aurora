import { useMemo } from 'react';
import { findCloudGaps, type CloudGapResult } from '../../../engine/cloudgap.ts';
import { useApp } from '../../context.ts';
import { useCloudGrid } from '../../hooks/useData.ts';
import { usePreferences } from '../../state/store.ts';
import { regionFor } from '../../../shared/regions.ts';

/** Runs the cloud-gap finder for the active place over tonight's most relevant dark hours. */
export function useCloudGap(): { result: CloudGapResult | null; loading: boolean; unavailable: string | null } {
  const { outlook, place, spaceWeather, now } = useApp();
  const prefs = usePreferences();
  const inRegion = regionFor(place)?.id === 'fi';
  const grid = useCloudGrid(inRegion);
  const result = useMemo(() => {
    if (!outlook || !grid.data?.data.grid) return null;
    const dark = outlook.hours.filter((h) => h.category !== 'too-bright');
    let target = outlook.bestWindow ? dark.filter((h) => h.time >= outlook.bestWindow!.start && h.time < outlook.bestWindow!.end) : [];
    if (target.length === 0) target = dark.slice(0, 6);
    return findCloudGaps({
      home: place,
      grid: grid.data.data.grid,
      spaceWeather,
      now,
      targetHours: target.map((h) => h.time),
      maxDistanceKm: prefs.cloudGapRadiusKm,
    });
    // Recomputed when inputs change or the hour turns, not on every minute tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlook?.bestWindow?.start, outlook?.night.windowStart, Math.floor(now.getTime() / 3600_000), grid.data, place.id, prefs.cloudGapRadiusKm, spaceWeather]);
  const unavailable = !inRegion
    ? 'The cloud-gap finder currently covers Finland only.'
    : grid.data && !grid.data.data.grid
      ? `Regional cloud data unavailable (${grid.data.data.status.notes?.[0] ?? 'provider error'}).`
      : grid.error
        ? 'Regional cloud data could not be loaded.'
        : null;
  return { result, loading: grid.isLoading, unavailable };
}
