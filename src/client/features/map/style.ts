import type { StyleSpecification } from 'maplibre-gl';

/**
 * A custom, deliberately quiet basemap built on OpenFreeMap's OpenMapTiles vector tiles
 * (© OpenStreetMap contributors, ODbL; OpenFreeMap, free and keyless). Land and water are
 * nearly the same midnight tone so the aurora and cloud layers carry the meaning.
 */
export interface MapPalette {
  land: string;
  water: string;
  boundary: string;
  road: string;
  label: string;
  labelHalo: string;
  labelMinor: string;
}

export const NIGHT: MapPalette = {
  land: '#0d1626',
  water: '#070c17',
  boundary: '#4a5d80',
  road: '#1c2a44',
  label: '#c9d4e6',
  labelHalo: '#070b14',
  labelMinor: '#8392ab',
};

export const RED: MapPalette = {
  land: '#160303',
  water: '#0a0101',
  boundary: '#6e2722',
  road: '#2a0605',
  label: '#e0544a',
  labelHalo: '#0a0000',
  labelMinor: '#a8443c',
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
