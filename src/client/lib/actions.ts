import type { Place } from '../../engine/types.ts';
import { preferences, setActivePlace, toggleFavourite, type FavouriteResult } from '../state/store.ts';
import { toast } from '../state/toast.ts';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Client-side navigation from outside React (uses the router's popstate listener). */
export function goTo(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * User-initiated place change with feedback: a toast (with a shortcut to Tonight when
 * elsewhere) and, when asked, a scroll back to the top so the new outlook is visible.
 */
export function selectPlace(p: Place, opts: { gps?: boolean; scrollTop?: boolean; openTonight?: boolean } = {}): void {
  setActivePlace(p);
  if (opts.openTonight && window.location.pathname !== '/') {
    goTo('/');
    window.scrollTo({ top: 0 });
  }
  const onTonight = window.location.pathname === '/';
  toast.show({
    message: opts.gps ? `Using your location · ${p.name}` : `Location set to ${p.name}`,
    tone: 'positive',
    action: onTonight ? undefined : { label: 'View Tonight', onClick: () => goTo('/') },
    durationMs: onTonight ? 2500 : 4500,
  });
  if (opts.scrollTop) window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/** Save / unsave with feedback, including Undo and the 12-place limit. */
export function toggleFavouriteWithFeedback(p: Place): FavouriteResult {
  const r = toggleFavourite(p);
  if (r === 'added') toast.show({ message: `Saved ${p.name}`, tone: 'positive' });
  else if (r === 'removed') toast.show({ message: `Removed ${p.name} from saved places`, action: { label: 'Undo', onClick: () => toggleFavourite(p) } });
  else toast.show({ message: 'You can save up to 12 places. Remove one to add another.', tone: 'warning' });
  return r;
}

/** Turn night-vision mode on/off with a short explanation (used by header and Settings). */
export function setNightVision(on: boolean): void {
  preferences.set({ nightVision: on });
  toast.show({ message: on ? 'Night-vision mode on — red screen protects your dark-adapted eyes' : 'Night-vision mode off', durationMs: 3000 });
}

/**
 * One-tap "alert me" from the Tonight hero: asks for browser permission, then turns on the
 * outlook-improves and window-start triggers. Returns whether alerts are now active.
 */
export async function enableOutlookAlerts(): Promise<boolean> {
  if (!('Notification' in window)) {
    toast.show({ message: 'This browser does not support notifications.', tone: 'warning' });
    return false;
  }
  const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (p !== 'granted') {
    toast.show({
      message: p === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Permission was not granted — alerts stay off.',
      tone: 'warning',
    });
    return false;
  }
  preferences.set((s) => ({
    ...s,
    notifications: { ...s.notifications, enabled: true, triggers: { ...s.notifications.triggers, 'outlook-improves': true, 'window-start': true } },
  }));
  toast.show({ message: 'Alerts on — we’ll tell you if the outlook improves or a good window is about to start.', tone: 'positive', action: { label: 'Settings', onClick: () => goTo('/settings#notifications') }, durationMs: 5000 });
  return true;
}
