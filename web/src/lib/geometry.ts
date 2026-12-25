import { countryOnly, locationLabel, notGeographic } from './location';
import type { Feature, FeatureCollection, LineString, MultiLineString, Polygon } from 'geojson';
import { sensor, type Observation, type Position } from '../data/events';
const rad = Math.PI / 180;
export const earthRadiusKm = 6371.0088;
const wrap = (value: number) => ((value + 540) % 360) - 180;

export function circlePolygon(center: Position, radiusKm: number, steps = 96): Polygon {
  const [lon, lat] = center.map((value) => value * rad) as Position;
  const distance = radiusKm / earthRadiusKm;
  const coordinates: Position[] = [];
  for (let i = 0; i < steps; i++) {
    const bearing = (i / steps) * Math.PI * 2;
    const latitude = Math.asin(
      Math.sin(lat) * Math.cos(distance) + Math.cos(lat) * Math.sin(distance) * Math.cos(bearing),
    );
    const longitude =
      lon +
      Math.atan2(
        Math.sin(bearing) * Math.sin(distance) * Math.cos(lat),
        Math.cos(distance) - Math.sin(lat) * Math.sin(latitude),
      );
    coordinates.push([wrap(longitude / rad), latitude / rad]);
  }
  coordinates.push([...coordinates[0]!]);
  return { type: 'Polygon', coordinates: [coordinates] };
}

export function greatCircle(start: Position, end: Position, steps = 96): MultiLineString {
  const unit = ([lon, lat]: Position) => [
    Math.cos(lat * rad) * Math.cos(lon * rad),
    Math.cos(lat * rad) * Math.sin(lon * rad),
    Math.sin(lat * rad),
  ];
  const a = unit(start),
    b = unit(end);
  const angle = Math.acos(
    Math.max(
      -1,
      Math.min(
        1,
        a.reduce((sum, value, i) => sum + value * b[i]!, 0),
      ),
    ),
  );
  if (angle < 1e-8) return { type: 'MultiLineString', coordinates: [[start, end]] };
  const points: Position[] = [];
  // Choose an orthogonal tangent for antipodes, where the shortest path is not unique.
  const rawTangent = b.map((value, i) => value - a[i]! * Math.cos(angle));
  const length = Math.hypot(...rawTangent);
  const fallback = Math.abs(a[2]!) < 0.9 ? [-a[1]!, a[0]!, 0] : [0, -a[2]!, a[1]!];
  const tangent =
    length < 1e-8
      ? fallback.map((value) => value / Math.hypot(...fallback))
      : rawTangent.map((value) => value / length);
  for (let i = 0; i <= steps; i++) {
    const t = (angle * i) / steps;
    const [x, y, z] = a.map((value, j) => value * Math.cos(t) + tangent[j]! * Math.sin(t));
    points.push([Math.atan2(y!, x!) / rad, Math.atan2(z!, Math.hypot(x!, y!)) / rad]);
  }
  points[0] = start;
  points[steps] = end;
  return splitAntimeridian(points);
}

export function splitAntimeridian(points: Position[]): MultiLineString {
  const lines: Position[][] = [[]];
  for (const point of points) {
    const line = lines[lines.length - 1]!;
    const previous = line.at(-1);
    if (previous && Math.abs(point[0] - previous[0]) > 180) {
      const adjusted = point[0] + (point[0] < previous[0] ? 360 : -360);
      const boundary = previous[0] > 0 ? 180 : -180;
      const fraction = (boundary - previous[0]) / (adjusted - previous[0]);
      const latitude = previous[1] + fraction * (point[1] - previous[1]);
      line.push([boundary, latitude]);
      lines.push([[-boundary, latitude], point]);
    } else line.push(point);
  }
  return { type: 'MultiLineString', coordinates: lines };
}

/** Whether a record has a place that may be drawn as a dot. */
function drawable(event: Observation) {
  // A country pair names two countries, not places, so it has no exact ends to
  // draw. It is listed in the feed and never put on the map.
  return (
    !event.pair &&
    event.coordinates !== null &&
    !countryOnly(event) &&
    !notGeographic(event) &&
    event.geo_method !== 'none'
  );
}
const collection = (features: Feature[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});

export function pointFeatures(events: Observation[]): FeatureCollection {
  return collection(
    events.filter(drawable).map((event) => ({
      type: 'Feature',
      properties: { uid: event.event_uid, severity: event.severity },
      geometry: { type: 'Point', coordinates: event.coordinates! },
    })),
  );
}

/** One entry a place: how many records share it, and the most severe of them. */
export function placeFeatures(events: Observation[]): FeatureCollection {
  const places = new Map<string, { at: Position; count: number; severity: number }>();
  for (const event of events) {
    if (!drawable(event)) continue;
    const at = event.coordinates!;
    // About a kilometre: finer than any city location a source can give.
    const key = `${at[0].toFixed(2)},${at[1].toFixed(2)}`;
    const place = places.get(key);
    if (place) {
      place.count += 1;
      place.severity = Math.max(place.severity, event.severity);
    } else places.set(key, { at, count: 1, severity: event.severity });
  }
  return collection(
    [...places.values()].map(({ at, count, severity }) => ({
      type: 'Feature',
      properties: { count, severity },
      geometry: { type: 'Point', coordinates: at },
    })),
  );
}

/** Telemetry from our own sensor: both ends are known, so an arc is honest. */
export function arcFeatures(events: Observation[]): FeatureCollection {
  return collection(
    events
      .filter((event) => event.data_class === 'TEL' && event.dst === sensor.name && drawable(event))
      .map((event) => ({
        type: 'Feature',
        properties: { uid: event.event_uid, severity: event.severity },
        geometry: greatCircle(event.coordinates!, sensor.coordinates),
      })),
  );
}

/** What surrounds the open record and the one under the pointer: ring, label, published radius. */
export function focusFeatures(
  selected: Observation | null,
  hovered: Observation | null,
): FeatureCollection {
  const features: Feature[] = [];
  for (const event of new Set([selected, hovered])) {
    if (!event || !drawable(event)) continue;
    const point = { type: 'Point' as const, coordinates: event.coordinates! };
    if (event === selected)
      features.push({ type: 'Feature', properties: { kind: 'ring' }, geometry: point });
    features.push({
      type: 'Feature',
      properties: { kind: 'label', label: locationLabel(event) ?? '' },
      geometry: point,
    });
    if (event.geo_accuracy_km) {
      const circle = circlePolygon(event.coordinates!, event.geo_accuracy_km);
      features.push({
        type: 'Feature',
        properties: { kind: 'accuracy' },
        geometry: splitAntimeridian(circle.coordinates[0] as Position[]),
      });
    }
  }
  return collection(features);
}
export function graticule(): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = [];
  for (let latitude = -75; latitude <= 75; latitude += 15)
    features.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: Array.from({ length: 361 }, (_, i) => [i - 180, latitude]),
      },
    });
  for (let longitude = -180; longitude < 180; longitude += 15)
    features.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: Array.from({ length: 171 }, (_, i) => [longitude, i - 85]),
      },
    });
  return { type: 'FeatureCollection', features };
}

/** Great-circle angle between two lon/lat points, in degrees. */
function angleBetween([lon1, lat1]: Position, [lon2, lat2]: Position) {
  const r = Math.PI / 180;
  const cos =
    Math.sin(lat1 * r) * Math.sin(lat2 * r) +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return Math.acos(Math.max(-1, Math.min(1, cos))) / r;
}

/**
 * Keeps only the parts of lines and points on the visible half of the globe.
 * MapLibre hides circles behind the globe but draws lines straight through,
 * so far-side stretches of long arcs would float past the edge.
 */
export function clipToHemisphere(
  collection: FeatureCollection,
  center: Position,
  limitDeg = 88,
): FeatureCollection {
  const visible = (p: Position) => angleBetween(p, center) <= limitDeg;
  const features: Feature[] = [];
  for (const feature of collection.features) {
    const g = feature.geometry;
    if (g.type === 'Point') {
      if (visible(g.coordinates as Position)) features.push(feature);
    } else if (g.type === 'MultiLineString' || g.type === 'LineString') {
      const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
      const kept: Position[][] = [];
      for (const line of lines) {
        let run: Position[] = [];
        for (const p of line as Position[]) {
          if (visible(p)) run.push(p);
          else if (run.length) {
            if (run.length > 1) kept.push(run);
            run = [];
          }
        }
        if (run.length > 1) kept.push(run);
      }
      if (kept.length)
        features.push({ ...feature, geometry: { type: 'MultiLineString', coordinates: kept } });
    } else {
      features.push(feature);
    }
  }
  return { type: 'FeatureCollection', features };
}
