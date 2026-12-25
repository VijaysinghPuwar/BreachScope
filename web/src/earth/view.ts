// The camera, described the same way for the map and for the space view, so both
// draw the same Earth in the same place. Everything is in Earth radii, in the
// frame that turns with the Earth (see toUnit in sun.ts).

import type { Vec3 } from './sun';

export interface EarthView {
  /** Where the camera is. */
  eye: Vec3;
  /** Unit vectors: where it looks, and its right and up. */
  axis: Vec3;
  right: Vec3;
  up: Vec3;
  /** Focal length in CSS pixels. */
  focal: number;
  /** The picture's size, and where in it the camera points, in CSS pixels. */
  width: number;
  height: number;
  x: number;
  y: number;
  /** Set for the flat map: the Mercator position (0 to 1) of the picture's centre. */
  flat?: { x: number; y: number; world: number };
}

/** What MapLibre says about its camera. The map never tilts or turns. */
export interface MapCamera {
  lng: number;
  lat: number;
  zoom: number;
  /** Vertical field of view in degrees. */
  fov: number;
  width: number;
  height: number;
  padding: { top?: number; bottom?: number; left?: number; right?: number };
}

const RAD = Math.PI / 180;
/** MapLibre's tile size: the world is this many pixels round at zoom 0. */
const TILE = 512;

/** The globe's radius in pixels if it were drawn without perspective. */
export const radiusAt = (zoom: number, lat: number) =>
  (TILE * 2 ** zoom) / (2 * Math.PI * Math.cos(lat * RAD));
export const zoomAt = (radius: number, lat: number) =>
  Math.log2((radius * 2 * Math.PI * Math.cos(lat * RAD)) / TILE);

export function mapView(camera: MapCamera, flat = false): EarthView {
  const { lng, lat, zoom, width, height, padding } = camera;
  const [sinLng, cosLng] = [Math.sin(lng * RAD), Math.cos(lng * RAD)];
  const [sinLat, cosLat] = [Math.sin(lat * RAD), Math.cos(lat * RAD)];
  const focal = (0.5 * height) / Math.tan((camera.fov / 2) * RAD);
  const out: Vec3 = [sinLng * cosLat, sinLat, cosLng * cosLat];
  const away = 1 + focal / radiusAt(zoom, lat);
  const { top = 0, bottom = 0, left = 0, right = 0 } = padding;
  return {
    eye: out.map((v) => v * away) as Vec3,
    axis: out.map((v) => -v) as Vec3,
    right: [cosLng, 0, -sinLng],
    up: [-sinLat * sinLng, cosLat, -sinLat * cosLng],
    focal,
    width,
    height,
    x: (width + left - right) / 2,
    y: (height + top - bottom) / 2,
    ...(flat && {
      flat: {
        x: 0.5 + lng / 360 + (right - left) / 2 / (TILE * 2 ** zoom),
        y:
          0.5 -
          Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / (2 * Math.PI) +
          (bottom - top) / 2 / (TILE * 2 ** zoom),
        world: TILE * 2 ** zoom,
      },
    }),
  };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a point lands in the picture, in CSS pixels, or null behind the camera. */
export function project(view: EarthView, point: Vec3): { x: number; y: number } | null {
  const to: Vec3 = [point[0] - view.eye[0], point[1] - view.eye[1], point[2] - view.eye[2]];
  const depth = dot(to, view.axis);
  if (depth <= 0) return null;
  return {
    x: view.x + (view.focal * dot(to, view.right)) / depth,
    y: view.y - (view.focal * dot(to, view.up)) / depth,
  };
}

/** Radius of the globe's outline in pixels when the camera looks at its centre. */
export const outlineRadius = (view: EarthView) =>
  view.focal / Math.sqrt(Math.max(1e-9, dot(view.eye, view.eye) - 1));
