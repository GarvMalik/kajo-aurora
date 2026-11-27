import { fetchKp, fetchSolarWind } from '../providers/noaa/swpc.ts';
import { fetchMagnetometers, fetchNearestObservation } from '../providers/fmi/fmi.ts';
import { fetchLocationforecast } from '../providers/metno/locationforecast.ts';
import { placeById } from '../shared/regions.ts';
import { summariseSolarWind } from '../engine/aurora/spaceweather.ts';
import { flag, type Env } from './support.ts';

/**
 * Forecast-input archive for leakage-free validation (FORECAST_METHODOLOGY.md §9).
 *
 * Every 10 minutes the cron handler archives ONE task, rotating through the list, so each
 * invocation stays inside the Workers free-plan CPU budget (10 ms). Each row records data
 * exactly as it was available at `issued_at`; backtests re-run the engine on these inputs.
 */
const REFERENCE_PLACES = ['fi-helsinki', 'fi-tampere', 'fi-oulu', 'fi-rovaniemi', 'fi-sodankylä', 'fi-inari'];

type Task = { kind: 'space-weather' } | { kind: 'weather'; placeId: string } | { kind: 'observation'; placeId: string };

export const ARCHIVE_TASKS: Task[] = [
  { kind: 'space-weather' },
  ...REFERENCE_PLACES.map((placeId) => ({ kind: 'weather' as const, placeId })),
  ...REFERENCE_PLACES.map((placeId) => ({ kind: 'observation' as const, placeId })),
];

export function taskFor(date: Date): Task {
  const slot = Math.floor(date.getTime() / (10 * 60_000));
  return ARCHIVE_TASKS[slot % ARCHIVE_TASKS.length]!;
}

export async function runArchive(env: Env, scheduledTime: Date): Promise<string> {
  if (!flag(env.ARCHIVE_ENABLED) || !env.DB) return 'archive disabled';
  const task = taskFor(scheduledTime);
  const issued = new Date().toISOString();
  let payload: unknown;
  let locationId: string | null = null;
  if (task.kind === 'space-weather') {
    const [sw, kp, mag] = await Promise.allSettled([fetchSolarWind(), fetchKp(), fetchMagnetometers(new Date())]);
    if (sw.status === 'rejected' && kp.status === 'rejected' && mag.status === 'rejected') return 'skipped: all space-weather sources failed';
    payload = {
      solarWind: sw.status === 'fulfilled' ? summariseSolarWind(sw.value, new Date()) : null,
      kp: kp.status === 'fulfilled' ? { estimatedNow: kp.value.estimatedNow, blocks: kp.value.blocks.filter((b) => Date.parse(b.time) > Date.now() - 6 * 3600_000) } : null,
      magnetometers: mag.status === 'fulfilled' ? mag.value.stations.map((s) => ({ code: s.code, rx: s.rx, threshold: s.threshold, t: s.latestTime })) : null,
    };
  } else {
    const place = placeById(task.placeId);
    if (!place) return 'unknown place';
    locationId = place.id;
    if (task.kind === 'weather') {
      // MET Norway's terms require a contact; the archive only runs with a configured one.
      if (!env.MET_USER_AGENT) return 'skipped: set MET_USER_AGENT to archive MET Norway forecasts';
      const f = await fetchLocationforecast(place, env.MET_USER_AGENT);
      const n = Math.min(36, f.series.time.length);
      payload = {
        issuedAt: f.series.issuedAt,
        time: f.series.time.slice(0, n),
        cloudTotal: f.series.cloudTotal.slice(0, n),
        cloudLow: f.series.cloudLow?.slice(0, n),
        cloudMid: f.series.cloudMid?.slice(0, n),
        cloudHigh: f.series.cloudHigh?.slice(0, n),
        fog: f.series.fog?.slice(0, n),
        precipitation: f.series.precipitation?.slice(0, n),
      };
    } else {
      payload = await fetchNearestObservation(place, new Date());
      if (!payload) return 'skipped: no observation';
    }
  }
  await env.DB.prepare('INSERT INTO forecast_archive (issued_at, kind, location_id, payload) VALUES (?, ?, ?, ?)')
    .bind(issued, task.kind, locationId, JSON.stringify(payload))
    .run();
  return `archived ${task.kind}${locationId ? `:${locationId}` : ''}`;
}
