import type { StyleSpecification } from 'maplibre-gl';

/**
 * A custom, deliberately quiet basemap built on OpenFreeMap's OpenMapTiles vector tiles
 * (© OpenStreetMap contributors, ODbL; OpenFreeMap, free and keyless). Land and water are
 * nearly the same midnight tone so the aurora and cloud layers carry the meaning.
 */
export interface MapPalette {
  /** Overlay colours used by MapPage layers. */
  cloudRamp: [string, string, string];
  stroke: string;
  cloudLabel: string;
  halo: string;
  report: string;
  gap: string;
  gapFill: string;
  active: string;
  favourite: string;
  land: string;
  water: string;
  boundary: string;
  road: string;
  label: string;
  labelHalo: string;
  labelMinor: string;
}

export const NIGHT: MapPalette = {
  cloudRamp: ['#0f2a3d', '#5c6a87', '#c5cfe0'],
  stroke: '#0d1626',
  cloudLabel: '#b9c5d8',
  halo: '#070b14',
  report: '#72e3b4',
  gap: '#92c9ef',
  gapFill: 'rgba(146, 201, 239, 0.15)',
  active: '#eaf0f8',
  favourite: '#eebd6c',
  land: '#0d1626',
  water: '#070c17',
  boundary: '#4a5d80',
  road: '#1c2a44',
  label: '#c9d4e6',
  labelHalo: '#070b14',
  labelMinor: '#8392ab',
};

export const RED: MapPalette = {
  cloudRamp: ['#3a0a08', '#8a2a23', '#df5a4e'],
  stroke: '#160303',
  cloudLabel: '#dc5449',
  halo: '#0a0000',
  report: '#ff8a7d',
  gap: '#f06d60',
  gapFill: 'rgba(240, 109, 96, 0.15)',
  active: '#ff8a7d',
  favourite: '#dc5449',
  land: '#160303',
  water: '#0a0101',
  boundary: '#8a2a23',
  road: '#2a0605',
  label: '#f26b60',
  labelHalo: '#0a0000',
  labelMinor: '#dc5449',
};

export function basemapStyle(p: MapPalette): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': p.land } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': p.water } },
      {
        id: 'roads',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]],
        paint: { 'line-color': p.road, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.5, 10, 1.6] },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'omt',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': p.boundary, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 8, 1.4], 'line-dasharray': [3, 2] },
      },
      {
        id: 'place-city',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        minzoom: 4,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 13],
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': p.label, 'text-halo-color': p.labelHalo, 'text-halo-width': 1.4 },
      },
      {
        id: 'place-village',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['village']]],
        minzoom: 8,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
        paint: { 'text-color': p.labelMinor, 'text-halo-color': p.labelHalo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-country',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        filter: ['==', ['get', 'class'], 'country'],
        maxzoom: 6,
        layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-transform': 'uppercase', 'text-letter-spacing': 0.2 },
        paint: { 'text-color': p.labelMinor, 'text-halo-color': p.labelHalo, 'text-halo-width': 1 },
      },
    ],
  };
}
