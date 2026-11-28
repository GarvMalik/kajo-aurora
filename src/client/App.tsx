import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppContext, type AppCtx } from './context.ts';
import { placeById } from '../shared/regions.ts';
import { formatDayHM, formatHM, utcOffsetLabel } from '../engine/time.ts';
import { Icon, Logo } from './components/Icon.tsx';
import { Link, RouterProvider, useRouter } from './lib/router.tsx';
import { preferences, usePreferences } from './state/store.ts';
import { useNow, useOnline } from './hooks/useNow.ts';
import { useOutlook } from './hooks/useOutlook.ts';
import { LocationSheet } from './features/location/LocationSheet.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Toaster } from './components/Toast.tsx';
import { toast } from './state/toast.ts';
import { setNightVision } from './lib/actions.ts';
import { Notice } from './components/ui.tsx';
import { TonightPage } from './features/tonight/TonightPage.tsx';
import { ForecastPage } from './features/forecast/ForecastPage.tsx';
import { WeatherPage } from './features/weather/WeatherPage.tsx';
import { SciencePage } from './features/science/SciencePage.tsx';
import { SettingsPage } from './features/settings/SettingsPage.tsx';
import { ComparePage } from './features/compare/ComparePage.tsx';
import { GuidePage } from './features/guide/GuidePage.tsx';
import { PrivacyPage } from './features/settings/PrivacyPage.tsx';
import { useForecastHistoryRecorder } from './features/forecast/history.ts';
import { useNotificationEngine } from './features/settings/notifications.ts';
import { ago, formatCoords } from './lib/format.ts';

// Retryable lazy loader: React caches a rejected lazy() forever, so a failed (e.g. offline)
// map chunk could never load again. Each retry creates a fresh lazy component.
const loadMap = () => lazy(() => import('./features/map/MapPage.tsx'));
let MapPage = loadMap();

const DEFAULT_PLACE = placeById('fi-helsinki')!;
// The place's clock is only shown in the header when it differs from the device's own clock.
const deviceTz = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return '';
  }
})();

const NAV: { to: string; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { to: '/', label: 'Tonight', icon: 'aurora' },
  { to: '/forecast', label: 'Forecast', icon: 'timeline' },
  { to: '/map', label: 'Map', icon: 'map' },
  { to: '/weather', label: 'Weather', icon: 'cloud' },
  { to: '/science', label: 'Science', icon: 'book' },
];

/** Pages reached from the footer, header or Settings — no bottom-nav tab, so they get a Back bar. */
const SECONDARY = new Set(['/settings', '/compare', '/guide', '/privacy']);

function BackBar() {
  const { navigate } = useRouter();
  // In an installed app opened straight onto a secondary page there is nothing to go back to.
  const canGoBack = typeof window !== 'undefined' && window.history.length > 1 && document.referrer.startsWith(window.location.origin);
  return (
    <div className="back-bar">
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => (canGoBack ? window.history.back() : navigate('/'))}>
        <Icon name="chevronLeft" size={16} /> {canGoBack ? 'Back' : 'Tonight'}
      </button>
    </div>
  );
}

function Shell() {
  const prefs = usePreferences();
  const place = prefs.activePlace ?? DEFAULT_PLACE;
  const now = useNow(30_000);
  const online = useOnline();
  const [mapAttempt, setMapAttempt] = useState(0);
  const { path } = useRouter();
  const [locOpen, setLocOpen] = useState(false);
  const state = useOutlook(place, now, { tomorrow: path === '/forecast' });

  useEffect(() => {
    document.documentElement.dataset.nightVision = String(prefs.nightVision);
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', prefs.nightVision ? '#0a0000' : '#070b14');
  }, [prefs.nightVision]);

  // First visit: invite the user to choose a place (Helsinki is shown meanwhile). Only on the
  // Tonight page, so it never pops up over Settings after "Delete all local data".
  useEffect(() => {
    if (!prefs.onboarded && path === '/') setLocOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.onboarded]);

  // Refresh with feedback (works with reduced motion and screen readers).
  const refresh = async () => {
    const r = await state.refetch();
    if (r.offline) {
      toast.show({ message: `Offline — showing saved data${r.cachedAt ? ` from ${receivedLabel(r.cachedAt)}` : ''}`, tone: 'warning', durationMs: 4000 });
    } else if (r.failedCount > 0) {
      toast.show({ message: 'Some data could not be refreshed', tone: 'warning', durationMs: 4000 });
    } else {
      toast.show({ message: 'Forecast updated', tone: 'positive' });
    }
  };

  // Shows "22:31", or "Thu 26 Nov, 22:31" when the data are more than 12 hours old.
  const receivedLabel = (t: number) => (now.getTime() - t > 12 * 3600_000 ? formatDayHM(t, place.timezone) : formatHM(t, place.timezone));

  // Coming back online: cached data look fresh to the query cache, so refresh explicitly.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && (state.offline || state.errors.length)) {
      toast.show({ message: 'Back online — updating forecast' });
      void state.refetch();
    }
    wasOnline.current = online;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  useForecastHistoryRecorder(state.outlook);
  useNotificationEngine(state.outlook, state.sources, now);

  const ctx: AppCtx = { ...state, place, now, openLocation: () => setLocOpen(true), refreshData: refresh };

  let page: ReactNode;
  switch (path) {
    case '/forecast':
      page = <ForecastPage />;
      break;
    case '/map':
      page = (
        <ErrorBoundary
          key={mapAttempt}
          fallback={(retry) => (
            <div className="page">
              <Notice tone="warning">
                The map could not be loaded{online ? '' : ' while you are offline'}. Tonight’s outlook and forecast still work.{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    MapPage = loadMap();
                    setMapAttempt((n) => n + 1);
                    retry();
                  }}
                >
                  Try again
                </button>
              </Notice>
            </div>
          )}
        >
          <Suspense fallback={<div className="page"><p className="subtle" role="status">Loading map…</p></div>}>
            <MapPage />
          </Suspense>
        </ErrorBoundary>
      );
      break;
    case '/weather':
      page = <WeatherPage />;
      break;
    case '/science':
      page = <SciencePage />;
      break;
    case '/settings':
      page = <SettingsPage />;
      break;
    case '/compare':
      page = <ComparePage />;
      break;
    case '/guide':
      page = <GuidePage />;
      break;
    case '/privacy':
      page = <PrivacyPage />;
      break;
    default:
      page = <TonightPage />;
  }

  const titles: Record<string, string> = {
    '/': 'Tonight',
    '/forecast': 'Forecast',
    '/map': 'Map',
    '/weather': 'Weather',
    '/science': 'Science',
    '/settings': 'Settings',
    '/compare': 'Compare places',
    '/guide': 'Viewing & photography guide',
    '/privacy': 'Privacy',
  };
  const pageTitle = `${titles[path] ?? 'Kajo'} · ${place.name} — Kajo`;
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);

  return (
    <AppContext.Provider value={ctx}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="app-header__inner">
          <Link to="/" className="app-header__brand" aria-label="Kajo — Tonight">
            <Logo />
          </Link>
          <button
            type="button"
            className="loc-button"
            onClick={() => setLocOpen(true)}
            aria-label={`Location: ${place.name}. Change location`}
            title={`${place.name} (${place.coordsLabel ?? formatCoords(place.lat, place.lon)})`}
          >
            <Icon name={place.kind === 'device' ? 'locate' : 'pin'} size={16} />
            <span className="loc-button__name">{place.name}</span>
            {place.timezone !== deviceTz ? (
              <span className="loc-button__time tabular" aria-label={`Local time ${formatHM(now, place.timezone)}`}>
                {formatHM(now, place.timezone)}
                <span className="subtle"> {utcOffsetLabel(now, place.timezone)}</span>
              </span>
            ) : null}
            <Icon name="chevronDown" size={14} />
          </button>
          <nav className="top-nav" aria-label="Primary">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} className="top-nav__link">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="app-header__actions">
            <button
              type="button"
              className="btn btn--ghost nv-toggle"
              aria-pressed={prefs.nightVision}
              aria-label={prefs.nightVision ? 'Night-vision mode (red screen): on' : 'Night-vision mode (red screen): off'}
              title={prefs.nightVision ? 'Night-vision mode on — turn off' : 'Night-vision mode (red screen for dark-adapted eyes)'}
              onClick={() => setNightVision(!prefs.nightVision)}
            >
              <Icon name="nightVision" size={17} />
              <span className="nv-toggle__label">{prefs.nightVision ? 'Red mode' : 'Night mode'}</span>
            </button>
            <button
              type="button"
              className={`btn btn--ghost btn--icon refresh app-header__refresh ${state.isFetching ? 'is-spinning' : ''}`}
              onClick={() => void refresh()}
              aria-label={state.receivedAt ? `Refresh data (updated ${ago(state.receivedAt, now)})` : 'Refresh data'}
              title={state.receivedAt ? `Updated ${ago(state.receivedAt, now)}` : 'Refresh'}
            >
              <Icon name="refresh" size={18} />
            </button>
            <Link to="/settings" className="btn btn--ghost btn--icon" aria-label="Settings">
              <Icon name="sliders" size={18} />
            </Link>
          </div>
        </div>
        {!online || state.offline ? (
          <div className="offline-banner" role="status">
            <Icon name="offline" size={16} />
            <span>
              {online ? 'Some data could not be refreshed.' : 'You are offline.'} Showing saved data from{' '}
              {state.receivedAt ? receivedLabel(state.receivedAt) : 'earlier'} — this is not a live forecast.
            </span>
          </div>
        ) : state.errors.length && !state.isFetching ? (
          <div className="offline-banner offline-banner--soft" role="status">
            <Icon name="alert" size={16} />
            <span>
              Some data could not be loaded ({state.errors[0]}). The outlook uses what is available — see “Data behind this forecast”.{' '}
              <button type="button" className="link-btn" onClick={() => void refresh()}>
                Retry
              </button>
            </span>
          </div>
        ) : null}
      </header>

      <main id="main" tabIndex={-1}>
        {SECONDARY.has(path) ? <BackBar /> : null}
        {page}
      </main>

      <nav className="bottom-nav" aria-label="Primary">
        {NAV.map((n) => (
          <Link key={n.to} to={n.to} className="bottom-nav__link">
            <Icon name={n.icon} size={22} />
            <span>{n.label}</span>
          </Link>
        ))}
      </nav>

      <footer className="app-footer">
        <div className="app-footer__inner">
          <dl className="app-footer__credits">
            <dt>Space weather</dt>
            <dd>NOAA SWPC, FMI</dd>
            <dt>Weather</dt>
            <dd>MET Norway, Open-Meteo (CC BY 4.0)</dd>
            <dt>Map</dt>
            <dd>© OpenStreetMap contributors, OpenFreeMap</dd>
          </dl>
          <span className="row wrap app-footer__links">
            <Link to="/compare">Compare places</Link>
            <Link to="/science">Methodology & sources</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/guide">Viewing guide</Link>
          </span>
        </div>
      </footer>

      <Toaster />
      <LocationSheet
        open={locOpen}
        onClose={() => {
          setLocOpen(false);
          // Dismissing the first-run picker counts as onboarding (Helsinki stays the default).
          if (!preferences.get().onboarded) preferences.set({ onboarded: true });
        }}
      />
    </AppContext.Provider>
  );
}

export function App() {
  return (
    <RouterProvider>
      <Shell />
    </RouterProvider>
  );
}
