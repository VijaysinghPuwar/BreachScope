import { eventMs, type Observation } from '../data/events';

export interface Candidate {
  event: Observation;
  /** Screen distance from the click to the dot's centre, in pixels. */
  distance: number;
  /** Screen position of the dot. */
  x: number;
  y: number;
}

/** Dots this close together cannot be told apart, so a click means all of them. */
const TOGETHER = { mouse: 5, touch: 14 };

/**
 * The records a click meant: the nearest dot, plus every dot stacked on it or
 * too close to separate. Newest first, one entry per record.
 */
export function recordsAt(candidates: Candidate[], touch: boolean): Observation[] {
  const nearest = candidates.reduce<Candidate | null>(
    (best, candidate) => (!best || candidate.distance < best.distance ? candidate : best),
    null,
  );
  if (!nearest) return [];
  const limit = touch ? TOGETHER.touch : TOGETHER.mouse;
  const together = new Map<string, Observation>();
  for (const { event, x, y } of candidates)
    if (Math.hypot(x - nearest.x, y - nearest.y) <= limit) together.set(event.event_uid, event);
  return newestFirst([...together.values()]);
}

export function newestFirst(events: Observation[]): Observation[] {
  return events.sort((a, b) => eventMs(b) - eventMs(a));
}
