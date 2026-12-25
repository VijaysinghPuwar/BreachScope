import type { Projection } from './types';

/**
 * Where the map opens. Reported addresses cluster in Europe, the Middle East and
 * Asia, so the first view faces them instead of the Atlantic.
 */
const HOME: Record<Projection, [number, number]> = { Globe: [25, 28], Flat: [25, 28] };
/** Smaller than this the globe is a speck; going further out is the space view's job. */
export const MIN_ZOOM = 0.6;
/** MapLibre's tile size: the world is this many pixels wide at zoom 0. */
const TILE = 512;
/** Share of the shorter usable side that the globe's diameter fills. */
const FILL = 0.92;

export interface View {
  center: [number, number];
  zoom: number;
}

/**
 * The opening view for a map area of `width` by `height` pixels, of which the
 * bottom `covered` pixels sit under a sheet.
 */
export function homeView(projection: Projection, width: number, height: number, covered = 0): View {
  const center = HOME[projection];
  const usable = Math.max(1, height - covered);
  // Flat: one world across. Wider views would repeat it, and with it every record.
  if (projection === 'Flat') return { center, zoom: Math.max(MIN_ZOOM, Math.log2(width / TILE)) };
  // Globe: MapLibre looks at the sphere from 1.5 screen heights away, so it
  // looks smaller than its radius r. Solve for the r whose outline is R pixels.
  const R = (Math.min(width, usable) * FILL) / 2;
  const away = 1.5 * height;
  const r = (R * R) / away + Math.sqrt((R * R * R * R) / (away * away) + R * R);
  const latitude = Math.cos((center[1] * Math.PI) / 180);
  return {
    center,
    zoom: Math.max(MIN_ZOOM, Math.log2((r * 2 * Math.PI * latitude) / TILE)),
  };
}
