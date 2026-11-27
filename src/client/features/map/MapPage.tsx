import { useEffect, useMemo, useRef, useState } from 'react';
import { AttributionControl, Map as MLMap, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useApp } from '../../context.ts';
import type { OvationGrid } from '../../../engine/types.ts';
import { effectiveCloud } from '../../../engine/weather/sky.ts';
import { formatHM } from '../../../engine/time.ts';
import { useCloudGrid, useOvation, useReports } from '../../hooks/useData.ts';
import { usePreferences } from '../../state/store.ts';
import { selectPlace } from '../../lib/actions.ts';
import { Icon } from '../../components/Icon.tsx';
import { Notice } from '../../components/ui.tsx';
import { coordinatePlace } from '../location/LocationSheet.tsx';
import { useCloudGap } from '../cloudgap/useCloudGap.ts';
import { CloudGapCard } from '../cloudgap/CloudGapCard.tsx';
import { basemapStyle, NIGHT, RED } from './style.ts';
import { ago, formatCoords } from '../../lib/format.ts';
import { inSupportedArea } from '../../../shared/regions.ts';

// MapLibre v6 loads its worker relative to its own module URL. In development Vite serves
// the package unbundled (optimizeDeps.exclude), so that works as is; in production the
// worker is bundled separately by Vite and we point MapLibre at it explicitly.
if (import.meta.env.PROD) setWorkerUrl(maplibreWorkerUrl);

// Extent of the rendered aurora image (Nordic sector).
const AURORA_BOUNDS = { west: -45, east: 65, south: 48, north: 82 };

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const invMercY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(y)) - 90;

function gridValue(g: OvationGrid, lat: number, lon: number): number {
  // Bilinear interpolation on the 1° grid (display only).
  const L = ((lon % 360) + 360) % 360;
  const r = lat - g.latStart;
  const r0 = Math.floor(r);
  const c0 = Math.floor(L);
  const fr = r - r0;
  const fc = L - c0;
  const at = (rr: number, cc: number) => (rr < 0 || rr >= g.nLat ? 0 : (g.values[rr * g.nLon + (((cc % 360) + 360) % 360)] ?? 0));
  return (
    at(r0, c0) * (1 - fr) * (1 - fc) + at(r0 + 1, c0) * fr * (1 - fc) + at(r0, c0 + 1) * (1 - fr) * fc + at(r0 + 1, c0 + 1) * fr * fc
  );
}

/** Render OVATION values into a Web-Mercator-aligned canvas (rows uniform in Mercator y). */
function renderAurora(g: OvationGrid, nightVision: boolean): string {
  const W = 880;
  const H = 520;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const yTop = mercY(AURORA_BOUNDS.north);
  const yBot = mercY(AURORA_BOUNDS.south);
  for (let py = 0; py < H; py++) {
    const lat = invMercY(yTop + ((yBot - yTop) * (py + 0.5)) / H);
    for (let px = 0; px < W; px++) {
      const lon = AURORA_BOUNDS.west + ((AURORA_BOUNDS.east - AURORA_BOUNDS.west) * (px + 0.5)) / W;
      const v = gridValue(g, lat, lon);
      const i = (py * W + px) * 4;
      if (v < 0.5) continue;
      // Restrained ramp: green → (above ~50) towards violet, as intense aurora shows red/purple tops.
      const hi = Math.max(0, (v - 45) / 40);
      const [r, gg, b] = nightVision ? [255, 90, 80] : [Math.round(114 + 70 * hi), Math.round(227 - 90 * hi), Math.round(180 + 60 * hi)];
      img.data[i] = r;
      img.data[i + 1] = gg;
      img.data[i + 2] = b;
      // Smooth alpha ramp (no threshold edge): faint values stay faint, strong values saturate.
      img.data[i + 3] = Math.round(255 * 0.78 * (1 - Math.exp(-v / 14)));
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

type Layer = 'aurora' | 'clouds' | 'reports';

export default function MapPage() {
  const { place, outlook, now } = useApp();
  const prefs = usePreferences();
  const ov = useOvation();
  const grid = useCloudGrid(true);
  const reports = useReports(true);
  const gap = useCloudGap();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ aurora: true, clouds: true, reports: true });
  const [hourIdx, setHourIdx] = useState(0);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const gridData = grid.data?.data.grid ?? null;
  // Keyed by the hour (not the minute clock) so cloud points are not re-uploaded every tick.
  const hourStart = Math.floor(now.getTime() / 3600_000) * 3600_000;
  const windowEnd = outlook?.night.windowEnd;
  const hours = useMemo(() => {
    if (!gridData) return [] as string[];
    const end = windowEnd ? Date.parse(windowEnd) : hourStart + 18 * 3600_000;
    return gridData.time.filter((t) => Date.parse(t) >= hourStart && Date.parse(t) < Math.max(end, hourStart + 6 * 3600_000));
  }, [gridData, hourStart, windowEnd]);

  // Create the map once.
  useEffect(() => {
    if (!container.current || mapRef.current) return;
    const map = new MLMap({
      container: container.current,
      style: basemapStyle(prefs.nightVision ? RED : NIGHT),
      center: [place.lon, Math.max(60, place.lat - 1)],
      zoom: 4.2,
      minZoom: 2.5,
      maxZoom: 11,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      fadeDuration: reduced ? 0 : 300,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(
      new AttributionControl({
        compact: true,
        customAttribution: 'Aurora: NOAA SWPC OVATION · Clouds: Open-Meteo (CC BY 4.0)',
      }),
      'bottom-right',
    );
    const pal = prefs.nightVision ? RED : NIGHT;
    map.on('load', () => {
      const empty = { type: 'FeatureCollection' as const, features: [] };
      map.addSource('clouds', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'clouds',
        type: 'circle',
        source: 'clouds',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 5, 6, 12, 9, 22],
          'circle-color': ['interpolate', ['linear'], ['get', 'cloud'], 0, pal.cloudRamp[0], 50, pal.cloudRamp[1], 100, pal.cloudRamp[2]],
          'circle-opacity': ['interpolate', ['linear'], ['get', 'cloud'], 0, 0.35, 100, 0.75],
          'circle-stroke-color': pal.stroke,
          'circle-stroke-width': 1,
        },
      });
      map.addLayer({
        id: 'clouds-label',
        type: 'symbol',
        source: 'clouds',
        minzoom: 5.5,
        layout: { 'text-field': ['concat', ['to-string', ['get', 'cloud']], '%'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-offset': [0, 1.6] },
        paint: { 'text-color': pal.cloudLabel, 'text-halo-color': pal.halo, 'text-halo-width': 1 },
      });
      map.addSource('reports', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'reports',
        type: 'circle',
        source: 'reports',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'seen'], 1, 5, 10, 12],
          'circle-color': pal.report,
          'circle-opacity': 0.85,
          'circle-stroke-color': pal.halo,
          'circle-stroke-width': 1.5,
        },
      });
      map.addSource('gap', { type: 'geojson', data: empty });
      map.addLayer({ id: 'gap-line', type: 'line', source: 'gap', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': pal.gap, 'line-width': 1.5, 'line-dasharray': [2, 2] } });
      map.addLayer({
        id: 'gap-dest',
        type: 'circle',
        source: 'gap',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 9, 'circle-color': pal.gapFill, 'circle-stroke-color': pal.gap, 'circle-stroke-width': 2 },
      });
      map.addSource('picked', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'picked-ring',
        type: 'circle',
        source: 'picked',
        paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': pal.active, 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.9 },
      });
      map.addLayer({
        id: 'picked-dot',
        type: 'circle',
        source: 'picked',
        paint: { 'circle-radius': 4, 'circle-color': pal.active, 'circle-stroke-color': pal.halo, 'circle-stroke-width': 1.5 },
      });
      map.addSource('places', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'places',
        type: 'circle',
        source: 'places',
        paint: {
          'circle-radius': ['case', ['get', 'active'], 7, 5],
          'circle-color': ['case', ['get', 'active'], pal.active, pal.favourite],
          'circle-stroke-color': pal.halo,
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'places-label',
        type: 'symbol',
        source: 'places',
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, -1.5] },
        paint: { 'text-color': pal.active, 'text-halo-color': pal.halo, 'text-halo-width': 1.5 },
      });
      setReady(true);
    });
    map.on('click', (e: MapMouseEvent) => {
      const { lat, lng } = e.lngLat;
      setPicked({ lat, lon: lng });
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __kajoMap?: MLMap }).__kajoMap = map;
    return () => {
      setReady(false);
      mapRef.current = null;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.nightVision]);

  // Aurora raster.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!map.getSource('clouds')) return;
    const g = ov.data?.data.ovation;
    if (map.getLayer('aurora')) map.removeLayer('aurora');
    if (map.getSource('aurora')) map.removeSource('aurora');
    if (!g || !layers.aurora) return;
    const url = renderAurora(g, prefs.nightVision);
    map.addSource('aurora', {
      type: 'image',
      url,
      coordinates: [
        [AURORA_BOUNDS.west, AURORA_BOUNDS.north],
        [AURORA_BOUNDS.east, AURORA_BOUNDS.north],
        [AURORA_BOUNDS.east, AURORA_BOUNDS.south],
        [AURORA_BOUNDS.west, AURORA_BOUNDS.south],
      ],
    });
    map.addLayer({ id: 'aurora', type: 'raster', source: 'aurora', paint: { 'raster-opacity': 0.9, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, 'clouds');
  }, [ov.data, ready, layers.aurora, prefs.nightVision]);

  // Cloud points for the selected hour.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('clouds') as GeoJSONSource | undefined;
    if (!src) return;
    const t = hours[Math.min(hourIdx, hours.length - 1)];
    if (!gridData || !t || !layers.clouds) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const hi = gridData.time.indexOf(t);
    const features = gridData.places.map((p, pi) => {
      const vals = gridData.models
        .map((m) => effectiveCloud({ total: m.cloudTotal[pi]?.[hi] ?? null, low: null, mid: null, high: m.cloudHigh?.[pi]?.[hi] ?? null }).value)
        .filter((v): v is number => v !== null);
      const cloud = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
      return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] }, properties: { name: p.name, cloud, spread: vals.length > 1 ? Math.max(...vals) - Math.min(...vals) : 0 } };
    });
    src.setData({ type: 'FeatureCollection', features: features.filter((f) => f.properties.cloud !== null) });
  }, [gridData, hours, hourIdx, ready, layers.clouds]);

  // Places, cloud-gap suggestions, reports.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const favs = prefs.favourites.filter((f) => f.id !== place.id);
    const placesSrc = map.getSource('places') as GeoJSONSource | undefined;
    const gapSrc = map.getSource('gap') as GeoJSONSource | undefined;
    const reportsSrc = map.getSource('reports') as GeoJSONSource | undefined;
    if (!placesSrc || !gapSrc || !reportsSrc) return;
    placesSrc.setData({
      type: 'FeatureCollection',
      features: [place, ...favs].map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { name: p.name, active: p.id === place.id } })),
    });
    const cands = gap.result?.status === 'suggestions' ? gap.result.candidates : [];
    gapSrc.setData({
      type: 'FeatureCollection',
      features: cands.flatMap((c) => [
        { type: 'Feature', geometry: { type: 'LineString', coordinates: [[place.lon, place.lat], [c.place.lon, c.place.lat]] }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [c.place.lon, c.place.lat] }, properties: { name: c.place.name } },
      ]),
    });
    const cells = reports.data?.data.cells ?? [];
    reportsSrc.setData({
      type: 'FeatureCollection',
      features: layers.reports ? cells.filter((c) => c.seen > 0).map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.cellLon, c.cellLat] }, properties: { seen: c.seen } })) : [],
    });
  }, [ready, place, prefs.favourites, gap.result, reports.data, layers.reports]);

  // Visible marker at the tapped point, so a tap always gives feedback on the map itself.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('picked') as GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features: picked ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [picked.lon, picked.lat] }, properties: {} }] : [] });
  }, [picked, ready]);

  // Fly to the active place.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.easeTo({ center: [place.lon, place.lat], duration: reduced ? 0 : 800 });
  }, [place.id, ready, reduced, place.lon, place.lat]);

  const ovation = ov.data?.data.ovation ?? null;
  const ovStatus = ov.data?.data.status;
  const reportsEnabled = reports.data?.data.enabled ?? false;

  return (
    <div className="map-page">
      <h1 className="visually-hidden">Aurora and cloud map</h1>
      <div className="map-page__stage">
        <div className="map-page__map" ref={container} role="application" aria-label="Map of aurora activity and cloud cover. Click to inspect a location." />
        {picked ? (
          <div className="map-pick-overlay" role="region" aria-label="Selected point" aria-live="polite">
            <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
              <span className="eyebrow">Selected point</span>
              <span className="tabular">{formatCoords(picked.lat, picked.lon)}</span>
            </div>
            {inSupportedArea(picked) ? (
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={() => {
                  selectPlace(coordinatePlace(picked.lat, picked.lon));
                  setPicked(null);
                }}
              >
                <Icon name="pin" size={14} /> Show forecast here
              </button>
            ) : (
              <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>Outside the supported area</span>
            )}
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Clear selected point" onClick={() => setPicked(null)}>
              <Icon name="close" size={18} />
            </button>
          </div>
        ) : null}
      </div>

      <div className="map-panel">
        <div className="map-panel__section">
          <span className="eyebrow">Layers</span>
          <div className="map-toggles">
            {(['aurora', 'clouds', 'reports'] as Layer[]).map((l) => (
              <label key={l} className="map-toggle">
                <input
                  type="checkbox"
                  checked={l === 'reports' && !reportsEnabled ? false : layers[l]}
                  onChange={(e) => setLayers((s) => ({ ...s, [l]: e.target.checked }))}
                  disabled={l === 'reports' && !reportsEnabled}
                />
                <span>{l === 'aurora' ? 'Aurora oval (now)' : l === 'clouds' ? 'Cloud cover' : 'Sighting reports'}</span>
              </label>
            ))}
          </div>
        </div>

        {layers.clouds && hours.length ? (
          <div className="map-panel__section">
            <label htmlFor="map-hour" className="eyebrow">
              Clouds at {formatHM(hours[Math.min(hourIdx, hours.length - 1)]!, place.timezone)}
            </label>
            <input id="map-hour" type="range" min={0} max={hours.length - 1} value={Math.min(hourIdx, hours.length - 1)} onChange={(e) => setHourIdx(Number(e.target.value))} />
            <div className="segmented map-steps" role="group" aria-label="Step the cloud hour">
              <button type="button" disabled={hourIdx <= 0} onClick={() => setHourIdx((i) => Math.max(0, Math.min(i, hours.length - 1) - 1))}>
                −1 h
              </button>
              <button type="button" aria-pressed={hourIdx === 0} onClick={() => setHourIdx(0)}>
                Now
              </button>
              <button type="button" disabled={hourIdx >= hours.length - 1} onClick={() => setHourIdx((i) => Math.min(hours.length - 1, i + 1))}>
                +1 h
              </button>
            </div>
          </div>
        ) : null}

        <div className="map-panel__section">
          <div className="map-legend">
            <span className="map-legend__ramp map-legend__ramp--aurora" />
            <span className="subtle">Aurora oval · faint → strong</span>
          </div>
          <div className="map-legend">
            <span className="map-legend__ramp map-legend__ramp--cloud" />
            <span className="subtle">Cloud cover · clear → overcast</span>
          </div>
          <p className="subtle" style={{ fontSize: 'var(--fs-2xs)' }}>
            {ovation
              ? `OVATION forecast for ${formatHM(ovation.forecastTime, place.timezone)} (observed ${ago(ovation.observationTime, now)}), 1° grid smoothed for display. Aurora can be seen up to several hundred km south of the coloured area, low on the horizon.`
              : ''}
          </p>
        </div>

        {!ovation && (ov.data || ov.isError) ? (
          <Notice tone="warning">Aurora model data are unavailable ({ovStatus?.notes?.[0] ?? 'could not be loaded'}). No aurora layer is shown.</Notice>
        ) : null}
        {(grid.data && !gridData) || (grid.isError && !gridData) ? <Notice tone="warning">Regional cloud data are unavailable. No cloud layer is shown.</Notice> : null}
        {!reportsEnabled && reports.data ? <p className="subtle" style={{ fontSize: 'var(--fs-2xs)' }}>Community reports are not enabled on this deployment.</p> : null}

        {picked ? null : <p className="subtle" style={{ fontSize: 'var(--fs-2xs)' }}>Tap the map to inspect a location.</p>}

        <CloudGapCard />
      </div>
    </div>
  );
}
