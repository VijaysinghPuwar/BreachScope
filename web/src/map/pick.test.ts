import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveResponse } from '../data/live';
import { recordsAt, type Candidate } from './pick';

const [first, ...rest] = (fixture as LiveResponse).events.map(toObservation);
const events = [first!, ...rest];
const click = { x: 100, y: 100 };
const dot = (i: number, x: number, y: number): Candidate => ({
  event: events[i]!,
  x,
  y,
  distance: Math.hypot(x - click.x, y - click.y),
});
const ids = (candidates: Candidate[], touch: boolean) =>
  recordsAt(candidates, touch).map((event) => event.event_uid);

describe('what a click on the map means', () => {
  it('takes the nearest dot, whatever order the map returns them in', () => {
    const near = dot(0, 101, 100);
    const far = dot(1, 108, 100);
    expect(ids([far, near], false)).toEqual([events[0]!.event_uid]);
    expect(ids([near, far], false)).toEqual([events[0]!.event_uid]);
  });
  it('offers every record stacked on one city, newest first and once each', () => {
    // Index 0 and 1 are at 19:19, 6 at 19:11. The map can return a dot twice at a tile edge.
    const stacked = [dot(6, 100, 100), dot(0, 100, 100), dot(1, 100, 100), dot(0, 100, 100)];
    expect(ids(stacked, false)).toEqual([0, 1, 6].map((i) => events[i]!.event_uid));
  });
  it('offers close neighbours to a finger but not to a mouse', () => {
    const neighbours = [dot(0, 100, 100), dot(1, 110, 100)];
    expect(ids(neighbours, false)).toHaveLength(1);
    expect(ids(neighbours, true)).toHaveLength(2);
  });
  it('is nothing when nothing is there', () => {
    expect(recordsAt([], true)).toEqual([]);
  });
});
