import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import interFont from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { graticule } from '../lib/geometry';
import { sensor } from '../data/events';
import { useSample } from '../lib/api';
import { pointRadius, severityColours, type Projection } from './types';
import { DETAIL_FROM, DETAIL_GLYPHS, DETAIL_URL, detailBase, detailLabels } from './detail';
const severityColor: ExpressionSpecification = [
  'match',
  ['get', 'severity'],
  0,
  severityColours[0],
  1,
  severityColours[1],
  2,
  severityColours[2],
  3,
  severityColours[3],
  severityColours[4],
];
const severityRadius: ExpressionSpecification = [
  'match',
  ['get', 'severity'],
  0,
  pointRadius[0],
  1,
  pointRadius[1],
  2,
  pointRadius[2],
  3,
  pointRadius[3],
  pointRadius[4],
];
const empty = { type: 'FeatureCollection' as const, features: [] };
export function mapStyle(projection: Projection): StyleSpecification {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  // A dark edge keeps names readable over bright deserts and ice.
  const labelPaint = {
    'text-color': token('--text-secondary'),
    'text-halo-color': token('--bg-base'),
    'text-halo-width': 1.25,
  };
  return {
    version: 8,
    projection: { type: projection === 'Flat' ? 'mercator' : 'globe' },
    'font-faces': { Inter: [{ url: interFont }] },
    glyphs: DETAIL_GLYPHS,
    sources: {
      detail: {
        type: 'vector',
        url: DETAIL_URL,
        attribution: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap',
      },
      // Also draws the land: the countries cover all of it, so a second file
      // with the same coastlines would only slow the first load.
      countries: { type: 'geojson', data: '/geo/countries.geojson' },
      'country-labels': { type: 'geojson', data: '/geo/country-labels.geojson' },
      graticule: { type: 'geojson', data: graticule() },
      observations: { type: 'geojson', data: empty },
      // The same records, one entry a place, for the glow under the dots.
      places: { type: 'geojson', data: empty },
      // The open and hovered records, kept apart from the thousands of others so
      // moving the pointer never re-processes them.
      focus: { type: 'geojson', data: empty },
      arrivals: { type: 'geojson', data: empty },
      // Arcs live in their own source so they can be re-clipped to the
      // visible hemisphere cheaply as the globe turns.
      'arc-lines': { type: 'geojson', data: empty },
      'arc-heads': { type: 'geojson', data: empty },
      sensor: {
        type: 'geojson',
        data: useSample
          ? {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: sensor.coordinates },
            }
          : empty,
      },
    },
    layers: [
      {
        // Zoomed out the background is ocean and Natural Earth draws the land.
        // Zoomed in it turns to land and OpenStreetMap water is drawn on top,
        // because OSM coastlines are far more precise.
        id: 'ocean',
        type: 'background',
        paint: {
          // See cover() in earthLayer.ts: nobody can see this change, so it never fades.
          'background-opacity-transition': { duration: 0 },
          'background-color': [
            'interpolate',
            ['linear'],
            ['zoom'],
            DETAIL_FROM,
            token('--bg-base'),
            DETAIL_FROM + 1,
            token('--map-land'),
          ],
        },
      },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: { 'line-color': token('--border-subtle'), 'line-width': 0.5, 'line-opacity': 0.5 },
      },
      {
        id: 'land',
        type: 'fill',
        source: 'countries',
        maxzoom: DETAIL_FROM + 1,
        paint: { 'fill-color': token('--map-land'), 'fill-opacity-transition': { duration: 0 } },
      },
      ...detailBase(token),
      {
        id: 'country-shading',
        type: 'fill',
        source: 'countries',
        filter: ['==', 'iso_a2', ''],
        paint: { 'fill-color': token('--hex-2'), 'fill-outline-color': token('--border-strong') },
      },
      {
        // The country of an open record that has no exact place.
        id: 'country-selected',
        type: 'line',
        source: 'countries',
        filter: ['==', 'iso_a2', ''],
        paint: { 'line-color': token('--accent'), 'line-width': 1.5 },
      },
      {
        id: 'borders',
        type: 'line',
        source: 'countries',
        // Simplified to about 1:50m, these lines would sit visibly off the
        // streets at street level, so they fade out there.
        maxzoom: 10,
        paint: {
          // Light and thin, so they read over the pictures without covering them.
          'line-color': '#c3d3e8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 0.9],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.3, 5, 0.42, 8, 0.42, 10, 0],
        },
      },
      ...detailLabels(token),
      {
        id: 'country-names',
        type: 'symbol',
        source: 'country-labels',
        maxzoom: 7,
        // Fewer names when zoomed out, so the dots stand out from them.
        filter: ['>=', ['get', 'area'], ['step', ['zoom'], 260, 1.9, 120, 2.4, 60, 3, 15, 4, 0]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Inter'],
          'text-size': 11,
          'symbol-sort-key': ['*', -1, ['get', 'area']],
        },
        paint: labelPaint,
      },
      {
        id: 'country-approximation',
        type: 'symbol',
        source: 'country-labels',
        filter: ['==', 'iso_a2', ''],
        layout: {
          'text-field': 'approx · country',
          'text-font': ['Inter'],
          'text-size': 11,
          'text-offset': [0, 1.5],
        },
        paint: labelPaint,
      },
      {
        id: 'arcs',
        type: 'line',
        source: 'arc-lines',
        paint: {
          'line-color': severityColor,
          // A faint path; the moving trail on top shows direction.
          'line-opacity': 0.45,
          'line-width': 1.25,
        },
      },
      {
        // The moving head that shows each arc's direction (see arcFlow.ts).
        id: 'arc-heads',
        type: 'line',
        source: 'arc-heads',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': severityColor,
          'line-width': 2.5,
          'line-opacity': ['coalesce', ['get', 'fade'], 1],
        },
      },
      {
        // The tip of each moving trail.
        id: 'arc-tips',
        type: 'circle',
        source: 'arc-heads',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 3,
          'circle-color': severityColor,
          'circle-stroke-width': 1,
          'circle-stroke-color': token('--bg-base'),
          'circle-pitch-alignment': 'map',
        },
      },
      {
        id: 'accuracy',
        type: 'line',
        source: 'focus',
        filter: ['==', ['get', 'kind'], 'accuracy'],
        paint: {
          'line-color': token('--text-tertiary'),
          'line-width': 1,
          'line-dasharray': [3, 3],
        },
      },
      {
        // A ripple spreading from where a record that just arrived is located.
        id: 'arrival-ripple',
        type: 'line',
        source: 'arrivals',
        paint: {
          'line-color': severityColor,
          'line-width': ['interpolate', ['linear'], ['get', 'progress'], 0, 2.5, 1, 1],
          'line-opacity': ['interpolate', ['linear'], ['get', 'progress'], 0, 1, 0.6, 0.6, 1, 0],
        },
      },
      {
        // A soft light under each place, wider where more records share it.
        id: 'glow',
        type: 'circle',
        source: 'places',
        paint: {
          'circle-color': severityColor,
          'circle-radius': ['interpolate', ['linear'], ['log10', ['get', 'count']], 0, 9, 3, 34],
          'circle-blur': 1,
          'circle-opacity': 0.42,
        },
      },
      {
        id: 'points',
        type: 'circle',
        source: 'observations',
        // The most severe on top where dots overlap.
        layout: { 'circle-sort-key': ['get', 'severity'] },
        paint: {
          'circle-color': severityColor,
          'circle-radius': severityRadius,
          'circle-stroke-color': token('--bg-base'),
          'circle-stroke-width': 1,
        },
      },
      {
        id: 'location-labels',
        type: 'symbol',
        source: 'focus',
        filter: ['==', ['get', 'kind'], 'label'],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Inter'],
          'text-size': 11,
          'text-anchor': 'top',
          'text-offset': [0, 1.2],
        },
        paint: { ...labelPaint, 'text-color': token('--text-secondary') },
      },
      {
        id: 'selected',
        type: 'circle',
        source: 'focus',
        filter: ['==', ['get', 'kind'], 'ring'],
        paint: {
          'circle-radius': 11,
          'circle-opacity': 0,
          'circle-stroke-width': 2,
          'circle-stroke-color': token('--accent'),
        },
      },
      {
        id: 'sensor',
        type: 'circle',
        source: 'sensor',
        paint: {
          'circle-radius': 5,
          'circle-color': token('--bg-base'),
          'circle-stroke-width': 1.5,
          'circle-stroke-color': token('--text-primary'),
        },
      },
      {
        // The sensor sits at its region's published centre, and says so.
        id: 'sensor-label',
        type: 'symbol',
        source: 'sensor',
        layout: {
          'text-field': 'sensor-eus1\nconfigured · Azure East US',
          'text-font': ['Inter'],
          'text-size': 11,
          'text-anchor': 'top',
          'text-offset': [0, 0.9],
        },
        paint: labelPaint,
      },
    ],
  };
}
