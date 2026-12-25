import type { FeatureCollection, Point } from 'geojson';
import type { Place } from '../earth/renderer';
import type { Vec3 } from '../earth/sun';
import { pointRadius, severityColours } from './types';

const rgb = (hex: string): Vec3 =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Vec3;
const colours = severityColours.map(rgb);

/** The map's places in the form the Earth renderer draws. */
export function placesOf(collection: FeatureCollection): Place[] {
  return collection.features.map(({ geometry, properties }) => {
    const [lng, lat] = (geometry as Point).coordinates as [number, number];
    const { count, severity } = properties as { count: number; severity: 0 | 1 | 2 | 3 | 4 };
    return { lng, lat, count, colour: colours[severity]!, radius: pointRadius[severity] };
  });
}
