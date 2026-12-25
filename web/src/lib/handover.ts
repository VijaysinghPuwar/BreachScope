// The meeting point of the map and the space view. The two never import each
// other: each leaves its camera here for the other to pick up, so zooming out of
// one and into the other is a single movement.

import type { Place } from '../earth/renderer';
import type { EarthView } from '../earth/view';

export interface Departure {
  /** The map's camera, with x, y, width and height measured on the whole window. */
  view: EarthView;
  lng: number;
  lat: number;
  /** Closest the space view may come before the map takes over, in Earth radii. */
  nearest: number;
  places: readonly Place[];
  /** What the visitor's gesture still asks for, in decades. 0 for the button. */
  push: number;
  /**
   * Keeps the covered map in step while the two pictures blend. `null` puts it
   * back to the camera it had.
   */
  follow(away: number | null): void;
}

export interface Landing {
  lng: number;
  lat: number;
  /** Distance of the camera from the Earth's centre, in Earth radii. */
  away: number;
  /** What the visitor's gesture still asks for, in decades. */
  push: number;
  /** Move on to the view the visitor left, instead of staying here. */
  restore: boolean;
}

/** What the map does when the space view lets go of the camera. */
export interface Receiver {
  /** Null when there is nothing to match: just show the view the visitor left. */
  land(landing: Landing | null): void;
  /** A wheel that began over the space view and is still turning, in decades. */
  scroll(decades: number): void;
}

let waiting: Departure | null = null;
let receiver: Receiver | null = null;

export const handover = {
  /** The map says where it is, just before the space view opens. */
  depart(departure: Departure) {
    waiting = departure;
  },
  /** The space view picks that up. Null when it was opened by its address. */
  take(): Departure | null {
    const departure = waiting;
    waiting = null;
    return departure;
  },
  receive(map: Receiver | null) {
    receiver = map;
  },
  /** The space view gives its camera back to the map, if there is one. */
  land(landing: Landing | null) {
    waiting = null;
    receiver?.land(landing);
  },
  scroll(decades: number) {
    receiver?.scroll(decades);
  },
};

/** Zoom levels of the map in one decade of distance. */
export const LEVELS_PER_DECADE = Math.log2(10);

/** Decades per pixel of wheel movement, out where there are twenty decades to cross. */
const FAR_RATE = 0.0032;

/**
 * How far one wheel event zooms, in decades of distance. Trackpads send many
 * small steps and wheels a few large ones, about 100 pixels each. `near` is 1
 * beside the Earth, where both move as gently as they do on the map, and 0 out
 * in space.
 */
export function wheelDecades(event: WheelEvent, near: number): number {
  const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
  // One fast flick may not throw the Earth out of sight, nor skip a whole scale.
  const most = 1 - 0.5 * near;
  // Browsers report a trackpad pinch as a wheel with the control key held.
  if (event.ctrlKey) return Math.max(-most, Math.min(most, pixels * 0.006));
  const gentle = Math.abs(pixels) >= 50 ? 0.0011 : 0.002;
  const rate = FAR_RATE + (gentle - FAR_RATE) * near;
  return Math.max(-most, Math.min(most, pixels * rate));
}
