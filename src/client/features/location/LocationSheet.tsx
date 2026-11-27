import { useEffect, useMemo, useRef, useState } from 'react';
import type { Place } from '../../../engine/types.ts';
import { distanceKm, roundCoord } from '../../../engine/geo/geo.ts';
import { FEATURED_PLACE_IDS, guessTimezone, inSupportedArea, placeById, REGIONS, searchPlaces } from '../../../shared/regions.ts';
import { CLIENT_COORD_STEP } from '../../../shared/api.ts';
import { Sheet } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Link } from '../../lib/router.tsx';
import { api } from '../../lib/api.ts';
import { formatCoords } from '../../lib/format.ts';
import { usePreferences } from '../../state/store.ts';
import { selectPlace, toggleFavouriteWithFeedback } from '../../lib/actions.ts';

function nearestPlace(lat: number, lon: number): Place | null {
  let best: Place | null = null;
  let bestD = Infinity;
  for (const p of REGIONS.flatMap((r) => r.places)) {
    const d = distanceKm(p, { lat, lon });
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return bestD < 40 ? best : null;
}

/** A place created from device coordinates, rounded on the device to ≈1 km. */
export function devicePlace(lat: number, lon: number): Place {
  const rl = roundCoord(lat, CLIENT_COORD_STEP);
  const rn = roundCoord(lon, CLIENT_COORD_STEP);
  const near = nearestPlace(rl, rn);
  return {
    id: `device-${rl.toFixed(2)}-${rn.toFixed(2)}`,
    name: near ? `Near ${near.name}` : 'Your location',
    admin1: near?.admin1,
    country: near?.country ?? 'FI',
    lat: rl,
    lon: rn,
    timezone: near?.timezone ?? guessTimezone({ lat: rl, lon: rn }),
    kind: 'device',
  };
}

export function coordinatePlace(lat: number, lon: number): Place {
  const near = nearestPlace(lat, lon);
  return {
    id: `pt-${lat.toFixed(3)}-${lon.toFixed(3)}`,
    name: near ? `${formatCoords(lat, lon)} (near ${near.name})` : formatCoords(lat, lon),
    country: near?.country ?? 'FI',
    lat: roundCoord(lat, 0.001),
    lon: roundCoord(lon, 0.001),
    timezone: near?.timezone ?? guessTimezone({ lat, lon }),
    kind: 'custom',
  };
}

const COORD_RE = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

export function LocationSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePreferences();
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<Place[]>([]);
  const [remoteState, setRemoteState] = useState<'idle' | 'loading' | 'error' | 'done'>('idle');
  const [geoState, setGeoState] = useState<'idle' | 'asking' | 'denied' | 'error' | 'outside'>('idle');

  const local = useMemo(() => searchPlaces(query, 8), [query]);
  const coordMatch = COORD_RE.exec(query);
  const coords = coordMatch ? { lat: Number(coordMatch[1]), lon: Number(coordMatch[2]) } : null;
  const coordsValid = !!coords && Math.abs(coords.lat) <= 90 && Math.abs(coords.lon) <= 180;
  const coordsSupported = coordsValid && inSupportedArea(coords!);
  const coordPlace = coordsSupported ? coordinatePlace(coords!.lat, coords!.lon) : null;
  const remoteCtl = useRef<AbortController | null>(null);

  useEffect(() => {
    // A new query cancels any slower online search still in flight.
    remoteCtl.current?.abort();
    remoteCtl.current = null;
    setRemote([]);
    setRemoteState('idle');
  }, [query]);
  useEffect(() => () => remoteCtl.current?.abort(), []);

  const choose = (p: Place, gps = false) => {
    selectPlace(p, { gps });
    setQuery('');
    onClose();
  };

  const searchOnline = async () => {
    remoteCtl.current?.abort();
    const ctl = new AbortController();
    remoteCtl.current = ctl;
    setRemoteState('loading');
    try {
      const r = await api.geocode(query.trim(), ctl.signal);
      if (ctl.signal.aborted) return;
      setRemote(
        r.data.results.map((x) => ({
          id: x.id,
          name: x.name,
          admin1: x.admin1,
          country: x.country,
          lat: x.lat,
          lon: x.lon,
          timezone: x.timezone,
          population: x.population,
          kind: 'town' as const,
        })),
      );
      setRemoteState('done');
    } catch {
      if (!ctl.signal.aborted) setRemoteState('error');
    }
  };

  const useDevice = () => {
    if (!('geolocation' in navigator)) {
      setGeoState('error');
      return;
    }
    setGeoState('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!inSupportedArea({ lat: latitude, lon: longitude })) {
          setGeoState('outside');
          return;
        }
        setGeoState('idle');
        choose(devicePlace(latitude, longitude), true);
      },
      (err) => setGeoState(err.code === err.PERMISSION_DENIED ? 'denied' : 'error'),
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 15_000 },
    );
  };

  const featured = FEATURED_PLACE_IDS.map((id) => placeById(id)).filter((p): p is Place => !!p);
  const isFav = (p: Place) => prefs.favourites.some((f) => f.id === p.id);

  const row = (p: Place, sub?: string) => (
    <li key={p.id} className="loc-row">
      <button type="button" className="loc-row__main" onClick={() => choose(p)}>
        <Icon name={p.kind === 'device' ? 'locate' : 'pin'} size={18} />
        <span className="stack-sm" style={{ gap: 0 }}>
          <span>{p.name}</span>
          <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
            {sub ?? [p.admin1, formatCoords(p.lat, p.lon)].filter(Boolean).join(' · ')}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="btn btn--ghost btn--icon"
        aria-pressed={isFav(p)}
        aria-label={isFav(p) ? `Remove ${p.name} from saved places` : `Save ${p.name}`}
        onClick={() => toggleFavouriteWithFeedback(p)}
      >
        <Icon name="star" fill={isFav(p) ? 'currentColor' : 'none'} style={{ color: isFav(p) ? 'var(--c-amber)' : undefined }} />
      </button>
    </li>
  );

  return (
    <Sheet open={open} onClose={onClose} title="Choose a location" initialFocus="#loc-search">
      <div className="stack">
        <form
          className="field"
          role="search"
          onSubmit={(e) => {
            // Enter: take an exact coordinate or the top offline match, otherwise search online.
            e.preventDefault();
            if (coordPlace) choose(coordPlace);
            else if (local[0]) choose(local[0]);
            else if (query.trim().length >= 2 && !coords) void searchOnline();
          }}
        >
          <label htmlFor="loc-search">Search places in Finland, or enter coordinates anywhere in the Nordic area</label>
          <div className="search-input">
            <Icon name="search" size={18} />
            <input
              id="loc-search"
              className="input"
              type="search"
              autoComplete="off"
              placeholder="e.g. Inari, Levi, or 68.9, 27.0"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <p className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
            Press Enter to pick the top match. Searching happens on your device; online search sends only the text you type.
          </p>
        </form>

        {query.trim().length >= 2 ? (
          <div className="stack-sm">
            {coordPlace || local.length > 0 ? (
              <ul className="loc-list">
                {coordPlace ? row(coordPlace, 'Coordinates') : null}
                {local.map((p) => row(p))}
              </ul>
            ) : null}
            {coords && !coordsSupported ? (
              <p role="status" style={{ color: 'var(--c-amber)' }}>
                {coordsValid
                  ? `${formatCoords(coords.lat, coords.lon)} is outside the supported area (the Nordic countries, Baltics and Iceland).`
                  : 'Those coordinates are not valid. Use latitude, longitude — e.g. 68.9, 27.0.'}
              </p>
            ) : local.length === 0 && !coordPlace ? (
              <p className="subtle">No match in the offline list.</p>
            ) : null}
            {remoteState === 'idle' && !coords ? (
              <button type="button" className="btn btn--sm" onClick={searchOnline}>
                <Icon name="search" size={16} /> Search online for “{query.trim()}”
              </button>
            ) : null}
            {remoteState === 'loading' ? <p className="subtle">Searching…</p> : null}
            {remoteState === 'error' ? <p className="subtle">Online search is unavailable right now.</p> : null}
            {remoteState === 'done' ? (
              remote.length ? <ul className="loc-list">{remote.map((p) => row(p))}</ul> : <p className="subtle">No places found in the supported Nordic area.</p>
            ) : null}
          </div>
        ) : (
          <>
            <div className="card card--flat stack-sm" style={{ padding: 'var(--s-4)' }}>
              <button type="button" className="btn" onClick={useDevice} disabled={geoState === 'asking'}>
                <Icon name="locate" size={18} />
                {geoState === 'asking' ? 'Waiting for permission…' : 'Use my current location'}
              </button>
              <p className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
                Rounded to ~1 km on this device; providers see only ~5 km. <Link to="/privacy" onClick={onClose}>Privacy</Link>
              </p>
              {geoState === 'denied' ? <p role="status" style={{ color: 'var(--c-amber)' }}>Location permission was declined. Search for a place instead.</p> : null}
              {geoState === 'error' ? <p role="status" style={{ color: 'var(--c-amber)' }}>Your position could not be determined. Search for a place instead.</p> : null}
              {geoState === 'outside' ? <p role="status" style={{ color: 'var(--c-amber)' }}>You appear to be outside the supported Nordic area.</p> : null}
            </div>

            {prefs.favourites.length ? (
              <div className="stack-sm">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="eyebrow">Saved places</span>
                  {prefs.favourites.length > 1 ? (
                    <Link to="/compare" className="btn btn--ghost btn--sm" onClick={onClose}>
                      Compare saved places <Icon name="chevronRight" size={14} />
                    </Link>
                  ) : null}
                </div>
                <ul className="loc-list">{prefs.favourites.map((p) => row(p))}</ul>
              </div>
            ) : null}
            {prefs.recent.filter((r) => !isFav(r)).length ? (
              <div className="stack-sm">
                <span className="eyebrow">Recent</span>
                <ul className="loc-list">{prefs.recent.filter((r) => !isFav(r)).slice(0, 4).map((p) => row(p))}</ul>
              </div>
            ) : null}
            <div className="stack-sm">
              <span className="eyebrow">Popular aurora places, south to north</span>
              <ul className="loc-list">{featured.map((p) => row(p))}</ul>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
