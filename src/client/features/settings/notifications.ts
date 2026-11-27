import { useEffect, useRef } from 'react';
import type { NightOutlook, SourceStatus } from '../../../engine/types.ts';
import { formatHM } from '../../../engine/time.ts';
import { preferences, type NotificationTrigger } from '../../state/store.ts';
import { nightKey } from '../forecast/history.ts';

/**
 * Opt-in browser notifications, evaluated on the device whenever new data arrives while
 * Kajo is open (including a background tab or an installed app window).
 *
 * Rate limits: each trigger at most once every 2 hours, at most `maxPerNight` in total per
 * night, and nothing during the user's quiet hours.
 */
const LOG_KEY = 'kajo.notify.log.v1';
const PER_TRIGGER_MIN_INTERVAL = 2 * 3600_000;

interface Log {
  sent: { trigger: NotificationTrigger; at: number; night: string }[];
}

function readLog(): Log {
  try {
    return JSON.parse(localStorage.getItem(LOG_KEY) ?? '{"sent":[]}') as Log;
  } catch {
    return { sent: [] };
  }
}

function writeLog(l: Log): void {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify({ sent: l.sent.slice(-50) }));
  } catch {
    /* ignore */
  }
}

function inQuietHours(now: Date, tz: string, start: string | null, end: string | null): boolean {
  if (!start || !end) return false;
  const hm = formatHM(now, tz);
  return start <= end ? hm >= start && hm < end : hm >= start || hm < end;
}

export interface Candidate {
  trigger: NotificationTrigger;
  title: string;
  body: string;
}

const REC_RANK: Record<string, number> = { 'not-favourable': 0, 'too-bright': 0, 'no-data': 0, 'low-chance': 1, 'keep-watching': 2, improving: 3, 'go-out': 4 };
const ACT_RANK: Record<string, number> = { unknown: -1, quiet: 0, low: 1, moderate: 2, high: 3, 'very-high': 4 };

/** Pure: decide which notifications the change from `prev` to `next` warrants. */
export function evaluateTriggers(prev: NightOutlook | null, next: NightOutlook, sources: SourceStatus[], now: Date): Candidate[] {
  const out: Candidate[] = [];
  const place = next.place.name;
  if (prev && prev.place.id === next.place.id) {
    if ((REC_RANK[next.recommendation] ?? 0) >= 3 && (REC_RANK[next.recommendation] ?? 0) > (REC_RANK[prev.recommendation] ?? 0)) {
      out.push({ trigger: 'outlook-improves', title: `${next.headline} — ${place}`, body: next.summary });
    }
    const pa = ACT_RANK[prev.dimensions.activity.level] ?? -1;
    const na = ACT_RANK[next.dimensions.activity.level] ?? -1;
    if (na >= 3 && na - pa >= 2) {
      out.push({ trigger: 'activity-surge', title: `Aurora activity rising near ${place}`, body: `Activity is now ${next.dimensions.activity.label.toLowerCase()}. ${next.dimensions.sky.label} skies.` });
    }
    const pc = prev.current?.sky.effectiveCloud;
    const nc = next.current?.sky.effectiveCloud;
    if (pc != null && nc != null && pc - nc >= 40 && na >= 2 && next.current?.category !== 'too-bright') {
      out.push({ trigger: 'clouds-clearing', title: `Skies clearing over ${place}`, body: `Cloud cover has dropped to about ${nc} % and aurora activity is ${next.dimensions.activity.label.toLowerCase()}.` });
    }
  }
  if (next.bestWindow && (REC_RANK[next.recommendation] ?? 0) >= 3) {
    const startsIn = (Date.parse(next.bestWindow.start) - now.getTime()) / 60_000;
    if (startsIn > 0 && startsIn <= 30) {
      out.push({ trigger: 'window-start', title: `Best window starts soon — ${place}`, body: `Most promising from ${formatHM(next.bestWindow.start, next.place.timezone)}.` });
    }
  }
  const critical = sources.filter((s) => (s.id === 'noaa-rtsw' || s.id === 'noaa-ovation' || s.id === 'metno-locationforecast') && s.state === 'unavailable');
  if (critical.length >= 2) {
    out.push({ trigger: 'data-outage', title: 'Forecast data partly unavailable', body: `${critical.map((s) => s.label).join(', ')} cannot be reached. Kajo’s outlook is less reliable right now.` });
  }
  return out;
}

/** Show a system notification; resolves false if it could not be displayed. */
export async function showNotification(title: string, body: string): Promise<boolean> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts: NotificationOptions = { body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: title, data: { url: '/' } };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
    return true;
  } catch {
    return false;
  }
}

export function useNotificationEngine(outlook: NightOutlook | null, sources: SourceStatus[], now: Date): void {
  const prev = useRef<NightOutlook | null>(null);
  useEffect(() => {
    if (!outlook) return;
    const p = preferences.get();
    const last = prev.current;
    prev.current = outlook;
    if (!p.notifications.enabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (inQuietHours(now, outlook.place.timezone, p.notifications.quietStart, p.notifications.quietEnd)) return;
    const night = nightKey(outlook);
    const log = readLog();
    const tonight = log.sent.filter((s) => s.night === night);
    for (const c of evaluateTriggers(last, outlook, sources, now)) {
      if (!p.notifications.triggers[c.trigger]) continue;
      if (tonight.length >= p.notifications.maxPerNight) break;
      const recent = log.sent.find((s) => s.trigger === c.trigger && now.getTime() - s.at < PER_TRIGGER_MIN_INTERVAL);
      if (recent) continue;
      void showNotification(c.title, c.body);
      const entry = { trigger: c.trigger, at: now.getTime(), night };
      log.sent.push(entry);
      tonight.push(entry);
    }
    writeLog(log);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlook?.generatedAt, outlook?.place.id]);
}
