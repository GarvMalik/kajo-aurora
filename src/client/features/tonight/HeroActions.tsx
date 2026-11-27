import { useState, type ReactElement } from 'react';
import type { NightOutlook } from '../../../engine/types.ts';
import { Icon } from '../../components/Icon.tsx';
import { usePreferences } from '../../state/store.ts';
import { enableOutlookAlerts, selectPlace, setNightVision } from '../../lib/actions.ts';
import { useCloudGap } from '../cloudgap/useCloudGap.ts';

/**
 * At most two context-aware next steps under the hero, so the answer is followed by
 * something to *do*: turn on alerts when it isn’t worth going out yet, jump to clearer skies
 * when it is cloudy here, or switch to night vision / log a sighting when it is worth going.
 */
export function HeroActions({ outlook, onLogSighting }: { outlook: NightOutlook; onLogSighting: () => void }) {
  const prefs = usePreferences();
  const gap = useCloudGap();
  const [busy, setBusy] = useState(false);
  const notifSupported = typeof window !== 'undefined' && 'Notification' in window;
  const alertsOn = prefs.notifications.enabled && notifSupported && Notification.permission === 'granted';
  const rec = outlook.recommendation;
  const cloudy = outlook.dimensions.sky.level === 'mostly-cloudy' || outlook.dimensions.sky.level === 'overcast';
  const bestGap = gap.result?.status === 'suggestions' ? gap.result.candidates[0] : undefined;

  const actions: ReactElement[] = [];
  if (rec === 'go-out' || rec === 'keep-watching') {
    if (!prefs.nightVision) {
      actions.push(
        <button key="nv" type="button" className="btn btn--sm" onClick={() => setNightVision(true)}>
          <Icon name="nightVision" size={16} /> Red night-vision
        </button>,
      );
    }
    actions.push(
      <button key="log" type="button" className="btn btn--sm" onClick={onLogSighting}>
        <Icon name="eye" size={16} /> Log a sighting
      </button>,
    );
  }
  if (cloudy && bestGap) {
    actions.unshift(
      <button key="gap" type="button" className="btn btn--sm" onClick={() => selectPlace(bestGap.place, { scrollTop: true })} aria-label={`Clearer skies at ${bestGap.place.name}, ${bestGap.distanceKm} km ${bestGap.direction} — show its outlook`}>
        <Icon name="route" size={16} /> Clearer skies {bestGap.distanceKm} km {bestGap.direction} <Icon name="chevronRight" size={14} />
      </button>,
    );
  }
  if (!alertsOn && notifSupported && rec !== 'go-out' && rec !== 'no-data') {
    actions.push(
      <button
        key="alert"
        type="button"
        className="btn btn--sm"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void enableOutlookAlerts().finally(() => setBusy(false));
        }}
      >
        <Icon name="bell" size={16} /> Alert me if it improves
      </button>,
    );
  }

  if (actions.length === 0) return null;
  return (
    <div className="hero__actions" role="group" aria-label="Suggested next steps">
      {actions.slice(0, 2)}
    </div>
  );
}
