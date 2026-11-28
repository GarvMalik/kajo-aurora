import { useEffect, useState } from 'react';
import { useApp } from '../../context.ts';
import { Card, Notice, Pill, Section, Segmented } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Link } from '../../lib/router.tsx';
import { formatCoords } from '../../lib/format.ts';
import { selectPlace, setNightVision, toggleFavouriteWithFeedback } from '../../lib/actions.ts';
import { toast } from '../../state/toast.ts';
import { formatDay, formatDayHM } from '../../../engine/time.ts';
import { SightingSheet } from '../reports/SightingSheet.tsx';
import { clearAllLocalData, history, preferences, sightings, usePreferences, useSightings, type NotificationTrigger } from '../../state/store.ts';
import { showNotification } from './notifications.ts';

const TRIGGERS: { key: NotificationTrigger; label: string; hint: string }[] = [
  { key: 'outlook-improves', label: 'Outlook becomes promising', hint: 'When the recommendation rises to “Go out” or “Improving”.' },
  { key: 'activity-surge', label: 'Aurora activity rises sharply', hint: 'Activity at your location jumps to high.' },
  { key: 'clouds-clearing', label: 'Clouds clear while activity is up', hint: 'Cloud cover drops by 40+ points.' },
  { key: 'window-start', label: 'Best window about to start', hint: 'About 30 minutes before the most promising period.' },
  { key: 'data-outage', label: 'Important data outage', hint: 'When key data sources become unavailable.' },
];

export function SettingsPage() {
  const prefs = usePreferences();
  const { place, now, openLocation } = useApp();
  const items = useSightings();
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [confirmClear, setConfirmClear] = useState(false);
  const [sightingOpen, setSightingOpen] = useState(false);
  // Notifications only count as on when the browser still grants permission.
  const notifActive = prefs.notifications.enabled && permission === 'granted';
  const quietPartial = !!prefs.notifications.quietStart !== !!prefs.notifications.quietEnd;
  const [customQuiet, setCustomQuiet] = useState(false);
  const { quietStart, quietEnd } = prefs.notifications;
  const quietMode: 'none' | 'night' | 'custom' =
    customQuiet || (quietStart || quietEnd ? !(quietStart === '02:00' && quietEnd === '08:00') : false) ? 'custom' : quietStart === '02:00' && quietEnd === '08:00' ? 'night' : 'none';
  const setQuiet = (start: string | null, end: string | null, message: string) => {
    setCustomQuiet(false);
    preferences.set((s) => ({ ...s, notifications: { ...s.notifications, quietStart: start, quietEnd: end } }));
    toast.show({ message });
  };

  // Permission can be revoked in browser settings while the page is open.
  useEffect(() => {
    if (!('Notification' in window)) return;
    const id = window.setInterval(() => setPermission(Notification.permission), 5000);
    return () => window.clearInterval(id);
  }, []);

  const enableNotifications = async (on: boolean) => {
    if (!on) {
      preferences.set((s) => ({ ...s, notifications: { ...s.notifications, enabled: false } }));
      toast.show({ message: 'Notifications turned off' });
      return;
    }
    if (!('Notification' in window)) return;
    const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setPermission(p);
    preferences.set((s) => ({ ...s, notifications: { ...s.notifications, enabled: p === 'granted' } }));
    if (p === 'granted') toast.show({ message: 'Notifications turned on', tone: 'positive' });
    else if (p === 'denied') toast.show({ message: 'Notifications are blocked in your browser settings.', tone: 'warning' });
    else toast.show({ message: 'Permission was not granted — notifications stay off.', tone: 'warning' });
  };

  const sendTest = async () => {
    const ok = await showNotification('Kajo test notification', 'Notifications are working.');
    toast.show(
      ok
        ? { message: 'Test notification sent — check Focus / Do Not Disturb if you don’t see it.', durationMs: 4000 }
        : { message: 'Could not display a notification.', tone: 'warning' },
    );
  };

  const deleteSighting = (id: string) => {
    const before = sightings.get().items;
    const index = before.findIndex((i) => i.id === id);
    const removed = before[index];
    if (!removed) return;
    sightings.set((x) => ({ items: x.items.filter((i) => i.id !== id) }));
    toast.show({
      message: 'Sighting deleted',
      action: {
        label: 'Undo',
        onClick: () =>
          sightings.set((x) => {
            const items = [...x.items];
            items.splice(Math.min(index, items.length), 0, removed);
            return { items };
          }),
      },
    });
  };

  const exportData = () => {
    const blob = new Blob(
      [JSON.stringify({ exportedAt: new Date().toISOString(), preferences: preferences.get(), sightings: sightings.get().items, forecastHistory: history.get().items }, null, 2)],
      { type: 'application/json' },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kajo-my-data.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Safari needs the URL to stay valid briefly after the click.
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast.show({ message: 'Your data was exported as kajo-my-data.json', tone: 'positive' });
  };

  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Settings</span>
        <h1 className="page-title">Your Kajo</h1>
        <p className="page-intro">No account needed. Everything here is stored only in this browser.</p>
      </div>

      <Section title="Places" id="places" action={<button type="button" className="btn btn--sm" onClick={openLocation}><Icon name="plus" size={14} /> Add / change</button>}>
        <Card>
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            Current: <strong>{place.name}</strong> ({formatCoords(place.lat, place.lon)} · {place.timezone})
          </p>
          {prefs.favourites.length ? (
            <ul className="loc-list" style={{ marginTop: 'var(--s-4)' }}>
              {prefs.favourites.map((p) => (
                <li key={p.id} className="loc-row">
                  <button type="button" className="loc-row__main" onClick={() => selectPlace(p)}>
                    <Icon name="star" size={16} fill="currentColor" style={{ color: 'var(--c-amber)' }} />
                    <span>{p.name}</span>
                  </button>
                  <button type="button" className="btn btn--ghost btn--icon" onClick={() => toggleFavouriteWithFeedback(p)} aria-label={`Remove ${p.name}`}>
                    <Icon name="trash" size={18} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="subtle" style={{ marginTop: 'var(--s-3)' }}>
              No saved places yet. Use the star in the location picker. Saved places appear in <Link to="/compare">Compare places</Link>.
            </p>
          )}
        </Card>
      </Section>

      <Section title="Display" id="display">
        <Card>
          <label className="switch">
            <span className="switch__text">
              <span>Night-vision mode</span>
              <span className="switch__hint">Turns the whole app deep red to preserve your dark-adapted eyes outdoors.</span>
            </span>
            <input type="checkbox" checked={prefs.nightVision} onChange={(e) => setNightVision(e.target.checked)} />
          </label>
          <div className="field" style={{ paddingTop: 'var(--s-3)' }}>
            <span className="label" id="wind-unit-label">Wind speed unit</span>
            <Segmented
              label="Wind speed unit"
              value={prefs.windUnit}
              onChange={(windUnit) => preferences.set({ windUnit })}
              options={[
                { value: 'ms', label: 'm/s (FMI)' },
                { value: 'kmh', label: 'km/h' },
              ]}
            />
          </div>
          <div className="field" style={{ paddingTop: 'var(--s-3)' }}>
            <label htmlFor="radius">Cloud-gap search radius: {prefs.cloudGapRadiusKm} km</label>
            <input id="radius" type="range" min={40} max={200} step={10} value={prefs.cloudGapRadiusKm} onChange={(e) => preferences.set({ cloudGapRadiusKm: Number(e.target.value) })} />
            <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>Straight-line distance. Kajo never suggests places beyond 200 km.</span>
          </div>
        </Card>
      </Section>

      <Section title="Notifications" id="notifications" intro="Optional. Alerts are checked on this device while Kajo is open (also in a background tab or installed app window) and are rate-limited.">
        <Card>
          {permission === 'unsupported' ? (
            <Notice tone="warning">This browser does not support notifications.</Notice>
          ) : (
            <>
              <label className="switch">
                <span className="switch__text">
                  <span>Enable notifications</span>
                  <span className="switch__hint">{permission === 'denied' ? 'Blocked in your browser settings.' : 'Your browser will ask for permission.'}</span>
                </span>
                <input type="checkbox" checked={notifActive} disabled={permission === 'denied'} onChange={(e) => void enableNotifications(e.target.checked)} />
              </label>
              {notifActive ? (
                <>
                  {TRIGGERS.map((t) => (
                    <label key={t.key} className="switch">
                      <span className="switch__text">
                        <span>{t.label}</span>
                        <span className="switch__hint">{t.hint}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={prefs.notifications.triggers[t.key]}
                        onChange={(e) => preferences.set((s) => ({ ...s, notifications: { ...s.notifications, triggers: { ...s.notifications.triggers, [t.key]: e.target.checked } } }))}
                      />
                    </label>
                  ))}
                  <div className="field" style={{ marginTop: 'var(--s-4)' }}>
                    <span className="label" id="quiet-label">Quiet hours</span>
                    <div className="segmented" role="group" aria-labelledby="quiet-label">
                      <button type="button" aria-pressed={quietMode === 'none'} onClick={() => setQuiet(null, null, 'Quiet hours off')}>
                        None
                      </button>
                      <button type="button" aria-pressed={quietMode === 'night'} onClick={() => setQuiet('02:00', '08:00', 'Quiet 02:00–08:00')}>
                        02:00–08:00
                      </button>
                      <button type="button" aria-pressed={quietMode === 'custom'} onClick={() => setCustomQuiet(true)}>
                        Custom
                      </button>
                    </div>
                  </div>
                  {quietMode === 'custom' ? (
                    <div className="grid-2" style={{ marginTop: 'var(--s-3)' }}>
                      <div className="field">
                        <label htmlFor="quiet-start">Quiet hours from</label>
                        <input id="quiet-start" className="input" type="time" value={prefs.notifications.quietStart ?? ''} onChange={(e) => preferences.set((s) => ({ ...s, notifications: { ...s.notifications, quietStart: e.target.value || null } }))} />
                      </div>
                      <div className="field">
                        <label htmlFor="quiet-end">until</label>
                        <input id="quiet-end" className="input" type="time" value={prefs.notifications.quietEnd ?? ''} onChange={(e) => preferences.set((s) => ({ ...s, notifications: { ...s.notifications, quietEnd: e.target.value || null } }))} />
                      </div>
                    </div>
                  ) : null}
                  {quietPartial ? (
                    <p role="status" style={{ color: 'var(--c-amber)', fontSize: 'var(--fs-sm)', marginTop: 'var(--s-2)' }}>
                      Set both a start and an end time — quiet hours are not active yet.
                    </p>
                  ) : null}
                  <div className="row wrap" style={{ marginTop: 'var(--s-4)' }}>
                    <span className="subtle" style={{ fontSize: 'var(--fs-sm)' }}>At most {prefs.notifications.maxPerNight} per night, each type at most every 2 h.</span>
                    <span className="spacer" />
                    <button type="button" className="btn btn--sm" onClick={() => void sendTest()}>
                      Send test
                    </button>
                  </div>
                </>
              ) : null}
              <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
                Kajo cannot alert you when it is completely closed: that would need server push and storing a subscription for your location. It is on the roadmap as an opt-in feature.
              </p>
            </>
          )}
        </Card>
      </Section>

      <Section
        title="Your sightings"
        id="sightings"
        intro="Your private observation log. Shared reports are marked."
        action={
          <button type="button" className="btn btn--sm" onClick={() => setSightingOpen(true)}>
            <Icon name="eye" size={14} /> Log a sighting
          </button>
        }
      >
        {items.length === 0 ? (
          <div className="empty">No sightings logged yet.</div>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Result</th>
                  <th scope="col">Where</th>
                  <th scope="col">Shared</th>
                  <th scope="col"><span className="visually-hidden">Delete</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id}>
                    <td>{formatDayHM(s.observedAt, s.timezone ?? place.timezone)}</td>
                    <td>{s.saw ? `Seen (${s.visibility === 'naked-eye' ? 'naked eye' : 'camera only'}, ${s.intensity}/5)` : 'Looked — none seen'}</td>
                    <td>{s.placeName ?? '—'}</td>
                    <td>{s.shared ? <Pill tone="info">shared</Pill> : 'private'}</td>
                    <td className="table__action">
                      <button type="button" className="btn btn--ghost btn--icon" aria-label="Delete sighting" onClick={() => deleteSighting(s.id)}>
                        <Icon name="trash" size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Card style={{ marginTop: 'var(--s-4)' }}>
          <label className="switch">
            <span className="switch__text">
              <span>Offer anonymous sharing by default</span>
              <span className="switch__hint">Only applies if this deployment has community reports enabled.</span>
            </span>
            <input type="checkbox" checked={prefs.shareReports} onChange={(e) => preferences.set({ shareReports: e.target.checked })} />
          </label>
        </Card>
      </Section>

      <Section title="Privacy & data" id="privacy">
        <Card>
          <ul className="reason-list">
            <li className="reason" data-tone="positive"><Icon name="shield" className="reason__icon" /><span>No account, cookies, analytics or ads.</span></li>
            <li className="reason" data-tone="positive"><Icon name="shield" className="reason__icon" /><span>Your location is rounded on this device (~1 km) and again on our server (~5 km) before weather providers see it.</span></li>
            <li className="reason" data-tone="positive"><Icon name="shield" className="reason__icon" /><span>Place search runs on your device; online search sends only the typed text.</span></li>
          </ul>
          <div className="row wrap" style={{ marginTop: 'var(--s-4)' }}>
            <button type="button" className="btn btn--sm" onClick={exportData}>
              <Icon name="download" size={14} /> Export my data
            </button>
            {!confirmClear ? (
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmClear(true)}>
                <Icon name="trash" size={14} /> Delete all local data
              </button>
            ) : null}
            <span className="spacer" />
            <Link to="/privacy">Privacy policy</Link>
          </div>
          {confirmClear ? (
            <div style={{ marginTop: 'var(--s-3)' }}>
              <Notice tone="warning">
                <div className="stack-sm">
                  <span>Delete all saved places, settings, sightings and history from this browser?</span>
                  <div className="row wrap" style={{ gap: 'var(--s-2)' }}>
                    <button
                      type="button"
                      className="btn btn--sm btn--danger"
                      onClick={() => {
                        clearAllLocalData();
                        setConfirmClear(false);
                        toast.show({ message: 'All local data deleted from this browser' });
                      }}
                    >
                      Yes, delete
                    </button>
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmClear(false)}>Cancel</button>
                  </div>
                </div>
              </Notice>
            </div>
          ) : null}
        </Card>
      </Section>

      <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-8)' }}>
        Kajo {__APP_VERSION__} · {formatDay(now, place.timezone)}
      </p>
      <SightingSheet open={sightingOpen} onClose={() => setSightingOpen(false)} />
    </div>
  );
}
