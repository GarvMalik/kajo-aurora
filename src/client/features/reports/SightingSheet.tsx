import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context.ts';
import { Sheet, Notice, Segmented } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { roundCoord } from '../../../engine/geo/geo.ts';
import { REPORT_COORD_STEP } from '../../../shared/api.ts';
import { sightings, usePreferences, type Sighting } from '../../state/store.ts';
import { formatHM } from '../../../engine/time.ts';

const INTENSITY = ['faint', 'weak', 'moderate', 'bright', 'very bright'];

export function SightingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { place, now } = useApp();
  const prefs = usePreferences();
  const [saw, setSaw] = useState<'yes' | 'no'>('yes');
  const [visibility, setVisibility] = useState<'naked-eye' | 'camera-only'>('naked-eye');
  const [intensity, setIntensity] = useState(3);
  const [minutesAgo, setMinutesAgo] = useState(0);
  const [attachLocation, setAttachLocation] = useState(true);
  const [share, setShare] = useState(prefs.shareReports);
  const [status, setStatus] = useState<{ text: string; tone: 'info' | 'warning' } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const closeTimer = useRef<number | null>(null);

  const clearTimer = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  // Fresh form every time the sheet opens; cancel any pending auto-close.
  useEffect(() => {
    if (open) {
      clearTimer();
      setSaw('yes');
      setVisibility('naked-eye');
      setIntensity(3);
      setMinutesAgo(0);
      setAttachLocation(true);
      setShare(prefs.shareReports);
      setStatus(null);
      setSubmitting(false);
    }
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    clearTimer();
    onClose();
  };

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true);
    const seen = saw === 'yes';
    const observedAt = new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const lat = attachLocation ? roundCoord(place.lat, REPORT_COORD_STEP) : undefined;
    const lon = attachLocation ? roundCoord(place.lon, REPORT_COORD_STEP) : undefined;
    const item: Sighting = {
      id: crypto.randomUUID(),
      observedAt,
      saw: seen,
      visibility: seen ? visibility : 'none',
      intensity: seen ? intensity : undefined,
      placeName: attachLocation ? place.name : undefined,
      timezone: place.timezone,
      lat,
      lon,
      shared: false,
    };
    let shareFailed: string | null = null;
    if (share) {
      try {
        await api.postReport({ observedAt, saw: seen, visibility: item.visibility, intensity: item.intensity, lat, lon });
        item.shared = true;
      } catch (e) {
        shareFailed = e instanceof Error ? e.message : 'sharing failed';
      }
    }
    sightings.set((s) => ({ items: [item, ...s.items].slice(0, 500) }));
    if (shareFailed) {
      // Keep the sheet open so the user sees why sharing failed.
      setStatus({ text: `Saved on this device only — sharing failed: ${shareFailed}.`, tone: 'warning' });
      setSubmitting(false);
      return;
    }
    setStatus({ text: item.shared ? 'Saved and shared anonymously. Thank you!' : 'Saved on this device.', tone: 'info' });
    closeTimer.current = window.setTimeout(close, 1400);
  };

  return (
    <Sheet open={open} onClose={close} title="Log a sighting">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="stack-sm">
          <span className="eyebrow">
            Did you see aurora?
          </span>
          <Segmented
            label="Did you see aurora?"
            value={saw}
            onChange={setSaw}
            options={[
              { value: 'yes', label: 'Yes, I saw it' },
              { value: 'no', label: 'I looked — nothing' },
            ]}
          />
        </div>
        {saw === 'yes' ? (
          <>
            <div className="stack-sm">
              <span className="eyebrow">How was it visible?</span>
              <Segmented
                label="How was it visible?"
                value={visibility}
                onChange={setVisibility}
                options={[
                  { value: 'naked-eye', label: 'Naked eye' },
                  { value: 'camera-only', label: 'Only on camera' },
                ]}
              />
            </div>
            <div className="field">
              <label htmlFor="intensity">Perceived intensity: {INTENSITY[intensity - 1]}</label>
              <input
                id="intensity"
                type="range"
                min={1}
                max={5}
                value={intensity}
                aria-valuetext={INTENSITY[intensity - 1]}
                onChange={(e) => setIntensity(Number(e.target.value))}
              />
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor="when">When: {formatHM(new Date(now.getTime() - minutesAgo * 60_000), place.timezone)}</label>
          <input
            id="when"
            type="range"
            min={0}
            max={360}
            step={10}
            value={minutesAgo}
            aria-valuetext={minutesAgo === 0 ? 'now' : `${minutesAgo} minutes ago`}
            onChange={(e) => setMinutesAgo(Number(e.target.value))}
          />
        </div>
        <label className="switch">
          <span className="switch__text">
            <span>Attach approximate location</span>
            <span className="switch__hint">{place.name}, rounded to a ~10 km cell.</span>
          </span>
          <input type="checkbox" checked={attachLocation} onChange={(e) => setAttachLocation(e.target.checked)} />
        </label>
        <label className="switch">
          <span className="switch__text">
            <span>Share anonymously with the community map</span>
            <span className="switch__hint">No account, no IP stored. Only time, yes/no, visibility, intensity and the ~10 km cell.</span>
          </span>
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
        </label>
        {status ? (
          <Notice tone={status.tone} live>
            {status.text}
          </Notice>
        ) : null}
        <button type="submit" className="btn btn--primary" disabled={submitting} aria-busy={submitting}>
          {submitting ? 'Saving…' : 'Save'}
        </button>
      </form>
    </Sheet>
  );
}
