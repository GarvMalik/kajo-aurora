import { useState } from 'react';
import { useApp } from '../../context.ts';
import { Sheet, Notice } from '../../components/ui.tsx';
import { api } from '../../lib/api.ts';
import { roundCoord } from '../../../engine/geo/geo.ts';
import { REPORT_COORD_STEP } from '../../../shared/api.ts';
import { sightings, usePreferences, type Sighting } from '../../state/store.ts';
import { formatHM } from '../../../engine/time.ts';

export function SightingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { place, now } = useApp();
  const prefs = usePreferences();
  const [saw, setSaw] = useState<boolean>(true);
  const [visibility, setVisibility] = useState<'naked-eye' | 'camera-only'>('naked-eye');
  const [intensity, setIntensity] = useState(3);
  const [minutesAgo, setMinutesAgo] = useState(0);
  const [attachLocation, setAttachLocation] = useState(true);
  const [share, setShare] = useState(prefs.shareReports);
  const [status, setStatus] = useState<string | null>(null);

  const submit = async () => {
    const observedAt = new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const lat = attachLocation ? roundCoord(place.lat, REPORT_COORD_STEP) : undefined;
    const lon = attachLocation ? roundCoord(place.lon, REPORT_COORD_STEP) : undefined;
    const item: Sighting = {
      id: crypto.randomUUID(),
      observedAt,
      saw,
      visibility: saw ? visibility : 'none',
      intensity: saw ? intensity : undefined,
      placeName: attachLocation ? place.name : undefined,
      lat,
      lon,
      shared: false,
    };
    if (share) {
      try {
        await api.postReport({ observedAt, saw, visibility: item.visibility, intensity: item.intensity, lat, lon });
        item.shared = true;
      } catch (e) {
        setStatus(`Saved on this device only: ${e instanceof Error ? e.message : 'sharing failed'}.`);
      }
    }
    sightings.set((s) => ({ items: [item, ...s.items].slice(0, 500) }));
    if (!share || item.shared) {
      setStatus(item.shared ? 'Saved and shared anonymously. Thank you!' : 'Saved on this device.');
    }
    window.setTimeout(onClose, 1200);
  };

  return (
    <Sheet open={open} onClose={() => { setStatus(null); onClose(); }} title="Log a sighting">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="eyebrow">Did you see aurora?</legend>
          <div className="segmented" role="radiogroup">
            <button type="button" aria-pressed={saw} onClick={() => setSaw(true)}>Yes, I saw it</button>
            <button type="button" aria-pressed={!saw} onClick={() => setSaw(false)}>I looked — nothing</button>
          </div>
        </fieldset>
        {saw ? (
          <>
            <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="eyebrow">How was it visible?</legend>
              <div className="segmented">
                <button type="button" aria-pressed={visibility === 'naked-eye'} onClick={() => setVisibility('naked-eye')}>Naked eye</button>
                <button type="button" aria-pressed={visibility === 'camera-only'} onClick={() => setVisibility('camera-only')}>Only on camera</button>
              </div>
            </fieldset>
            <div className="field">
              <label htmlFor="intensity">Perceived intensity: {['faint', 'weak', 'moderate', 'bright', 'very bright'][intensity - 1]}</label>
              <input id="intensity" type="range" min={1} max={5} value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} />
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor="when">When: {formatHM(new Date(now.getTime() - minutesAgo * 60_000), place.timezone)}</label>
          <input id="when" type="range" min={0} max={360} step={10} value={minutesAgo} onChange={(e) => setMinutesAgo(Number(e.target.value))} />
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
        {status ? <Notice>{status}</Notice> : null}
        <button type="submit" className="btn btn--primary">Save</button>
      </form>
    </Sheet>
  );
}
