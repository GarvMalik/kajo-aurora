import { useMemo } from 'react';
import { buildNightOutlook } from '../../engine/outlook.ts';
import type { NightOutlook, Place, SourceStatus, SpaceWeatherInputs, WeatherInputs } from '../../engine/types.ts';
import { useOvation, useSpaceWeather, useWeather } from './useData.ts';

export interface RefreshResult {
  ok: boolean;
  offline: boolean;
  failedCount: number;
  /** Oldest receipt time of offline (cached) data, if any. */
  cachedAt: number | null;
}

export interface OutlookState {
  outlook: NightOutlook | null;
  tomorrow: NightOutlook | null;
  spaceWeather: SpaceWeatherInputs | null;
  weather: WeatherInputs | null;
  sources: SourceStatus[];
  loading: boolean;
  /** Some data came from the offline cache (never presented as live). */
  offline: boolean;
  /** Oldest time at which any displayed dataset was received by the device. */
  receivedAt: number | null;
  /** Refetch all sources; resolves with what happened (for user feedback). */
  refetch: () => Promise<RefreshResult>;
  isFetching: boolean;
  errors: string[];
}

/**
 * Combines the three data streams and runs the forecasting engine on the device.
 * Keeping the engine client-side means switching places is instant and the outlook is
 * recomputed every minute as the clock advances (darkness, horizons, freshness).
 */
export function useOutlook(place: Place | null, now: Date, opts: { tomorrow?: boolean } = {}): OutlookState {
  const sw = useSpaceWeather();
  const ov = useOvation();
  const wx = useWeather(place);

  const spaceWeather = useMemo<SpaceWeatherInputs | null>(() => {
    if (!sw.data && !ov.data) return null;
    return {
      solarWind: sw.data?.data.solarWind ?? null,
      kp: sw.data?.data.kp ?? null,
      magnetometers: sw.data?.data.magnetometers ?? null,
      ovation: ov.data?.data.ovation ?? null,
    };
  }, [sw.data, ov.data]);

  // Defence in depth: only use a weather response that belongs to this place (the server
  // rounds to 0.05°, the client to 0.01°), and never placeholder data from another key.
  const wxForPlace =
    !!place &&
    !!wx.data &&
    !wx.isPlaceholderData &&
    Math.abs(wx.data.data.location.lat - place.lat) <= 0.06 &&
    Math.abs(wx.data.data.location.lon - place.lon) <= 0.06;
  const weather = wxForPlace ? (wx.data?.data.weather ?? null) : null;

  const sources = useMemo<SourceStatus[]>(() => {
    const list: SourceStatus[] = [];
    if (sw.data) list.push(...sw.data.data.statuses);
    if (ov.data) list.push(ov.data.data.status);
    if (weather) list.push(...weather.statuses);
    return list;
  }, [sw.data, ov.data, weather]);

  // A source counts as "still loading" only until its first attempt settles: if it fails,
  // we show the outlook without it (clearly labelled) while retries continue in the background.
  const waiting = (q: { isPending: boolean; failureCount: number }) => q.isPending && q.failureCount === 0;
  const stillLoading = waiting(sw) || waiting(ov) || (!!place && (waiting(wx) || (wx.isFetching && !wxForPlace && wx.failureCount === 0)));

  // Recompute once per minute (now is minute-granular) or when data changes.
  const minute = Math.floor(now.getTime() / 60_000);
  const outlook = useMemo(() => {
    if (!place || stillLoading) return null;
    return buildNightOutlook({ place, now: new Date(minute * 60_000), spaceWeather, weather, sources });
  }, [place, spaceWeather, weather, sources, minute, stillLoading]);

  const tomorrow = useMemo(() => {
    if (!opts.tomorrow || !outlook || !place) return null;
    const from = new Date(Date.parse(outlook.night.windowEnd) + 2 * 3600_000);
    return buildNightOutlook({ place, now: new Date(minute * 60_000), spaceWeather, weather, sources, nightFrom: from });
  }, [opts.tomorrow, outlook, place, spaceWeather, weather, sources, minute]);

  // 0 = offline copy without a known receipt time; it must not hide real timestamps.
  const received = [sw.data?.receivedAt, ov.data?.receivedAt, wxForPlace ? wx.data?.receivedAt : undefined].filter((x): x is number => typeof x === 'number' && x > 0);
  const errors = [sw.error, ov.error, wx.error].filter(Boolean).map((e) => (e instanceof Error ? e.message : String(e)));

  return {
    outlook,
    tomorrow,
    spaceWeather,
    weather,
    sources,
    loading: stillLoading && !outlook,
    offline: !!(sw.data?.offline || ov.data?.offline || (wxForPlace && wx.data?.offline)),
    receivedAt: received.length ? Math.min(...received) : null,
    refetch: async () => {
      const results = await Promise.allSettled([sw.refetch(), ov.refetch(), ...(place ? [wx.refetch()] : [])]);
      let failedCount = 0;
      let offline = false;
      let cachedAt: number | null = null;
      for (const r of results) {
        if (r.status === 'rejected' || r.value.isError) {
          failedCount++;
          continue;
        }
        const d = r.value.data as { offline?: boolean; receivedAt?: number } | undefined;
        if (d?.offline) {
          offline = true;
          if (d.receivedAt && d.receivedAt > 0) cachedAt = cachedAt === null ? d.receivedAt : Math.min(cachedAt, d.receivedAt);
        }
      }
      return { ok: failedCount === 0 && !offline, offline, failedCount, cachedAt };
    },
    isFetching: sw.isFetching || ov.isFetching || wx.isFetching,
    errors,
  };
}
