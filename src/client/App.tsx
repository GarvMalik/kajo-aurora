import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { AppContext, type AppCtx } from './context.ts';
import { placeById } from '../shared/regions.ts';
import { formatHM, utcOffsetLabel } from '../engine/time.ts';
import { Icon, Logo } from './components/Icon.tsx';
import { Link, RouterProvider, useRouter } from './lib/router.tsx';
import { preferences, usePreferences } from './state/store.ts';
import { useNow, useOnline } from './hooks/useNow.ts';
import { useOutlook } from './hooks/useOutlook.ts';
import { LocationSheet } from './features/location/LocationSheet.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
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
import { ago } from './lib/format.ts';

const MapPage = lazy(() => import('./features/map/MapPage.tsx'));

const DEFAULT_PLACE = placeById('fi-helsinki')!;

const NAV: { to: string; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { to: '/', label: 'Tonight', icon: 'aurora' },
  { to: '/forecast', label: 'Forecast', icon: 'timeline' },
  { to: '/map', label: 'Map', icon: 'map' },
  { to: '/weather', label: 'Weather', icon: 'cloud' },
  { to: '/science', label: 'Science', icon: 'book' },
];

function Shell() {
  const prefs = usePreferences();
  const place = prefs.activePlace ?? DEFAULT_PLACE;
  const now = useNow(30_000);
  const online = useOnline();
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

  useForecastHistoryRecorder(state.outlook);
  useNotificationEngine(state.outlook, state.sources, now);

  const ctx: AppCtx = { ...state, place, now, openLocation: () => setLocOpen(true) };

  let page: ReactNode;
  switch (path) {
    case '/forecast':
      page = <ForecastPage />;
      break;
    case '/map':
      page = (
        <ErrorBoundary
          fallback={(retry) => (
            <div className="page">
              <Notice tone="warning">
                The map could not be loaded{online ? '' : ' while you are offline'}. Tonight’s outlook and forecast still work.{' '}
                <button type="button" className="link-btn" onClick={retry}>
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
          <button type="button" className="loc-button" onClick={() => setLocOpen(true)} aria-label={`Location: ${place.name}. Change location`}>
            <Icon name={place.kind === 'device' ? 'locate' : 'pin'} size={16} />
            <span className="loc-button__name">{place.name}</span>
            <span className="loc-button__time tabular" aria-label={`Local time ${formatHM(now, place.timezone)}`}>
              {formatHM(now, place.timezone)}
              <span className="subtle"> {utcOffsetLabel(now, place.timezone)}</span>
            </span>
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
              className="btn btn--ghost btn--icon"
              aria-pressed={prefs.nightVision}
              aria-label="Night-vision mode (red screen)"
              title={prefs.nightVision ? 'Night-vision mode on' : 'Night-vision mode off'}
              onClick={() => preferences.set({ nightVision: !prefs.nightVision })}
            >
              <Icon name="eye" size={18} />
            </button>
            <button
              type="button"
              className={`btn btn--ghost btn--icon refresh ${state.isFetching ? 'is-spinning' : ''}`}
              onClick={state.refetch}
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
              {state.receivedAt ? formatHM(state.receivedAt, place.timezone) : 'earlier'} — this is not a live forecast.
            </span>
          </div>
        ) : state.errors.length && !state.isFetching ? (
          <div className="offline-banner offline-banner--soft" role="status">
            <Icon name="alert" size={16} />
            <span>
              Some data could not be loaded ({state.errors[0]}). The outlook uses what is available — see “Data behind this forecast”.{' '}
              <button type="button" className="link-btn" onClick={state.refetch}>
                Retry
              </button>
            </span>
          </div>
        ) : null}
      </header>

      <main id="main" tabIndex={-1}>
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
          <span>
            Kajo · Space weather: NOAA SWPC, FMI · Weather: MET Norway, Open-Meteo (CC BY 4.0) · Map © OpenStreetMap contributors, OpenFreeMap
          </span>
          <span className="row wrap" style={{ gap: 'var(--s-4)' }}>
            <Link to="/compare">Compare places</Link>
            <Link to="/science">Methodology & sources</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/guide">Viewing guide</Link>
          </span>
        </div>
      </footer>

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
