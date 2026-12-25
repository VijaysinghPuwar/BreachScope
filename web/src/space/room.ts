// Galaxies are far smaller than the space between them, so the view enlarges them
// to be recognisable. Neighbours then have to share the room there is.

import { smooth } from './rig';

/** Smaller than this a picture is a smudge. */
const LEAST_PX = 16;
/** Closer than this two galaxies are one spot, and only the larger is drawn. */
const TOUCHING_PX: [number, number] = [7, 13];

export interface Room {
  /** Pixels across to draw it, at most. */
  size: number;
  /** 0 to 1: how much of it shows. */
  light: number;
}

/** Where each galaxy is on the page, the most important first. */
export function makeRoom(places: readonly { x: number; y: number }[], most: number): Room[] {
  const gap = (a: number, b: number) =>
    Math.hypot(places[a]!.x - places[b]!.x, places[a]!.y - places[b]!.y);
  const kept: number[] = [];
  const light = places.map((_, i) => {
    const nearest = Math.min(Infinity, ...kept.map((other) => gap(i, other)));
    const shown = nearest === Infinity ? 1 : smooth(...TOUCHING_PX, nearest);
    if (shown > 0.5) kept.push(i);
    return shown;
  });
  return places.map((_, i) => {
    const nearest = Math.min(
      Infinity,
      ...kept.filter((other) => other !== i).map((other) => gap(i, other)),
    );
    return { size: Math.max(LEAST_PX, Math.min(most, nearest * 1.15)), light: light[i]! };
  });
}
