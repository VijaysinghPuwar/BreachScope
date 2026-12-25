import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/live.json';
import type { Observation } from '../data/events';
import { toObservation, type LiveResponse } from '../data/live';
import { beamHeight } from '../earth/renderer';
import { placeFeatures, pointFeatures } from '../lib/geometry';
import { placesOf } from './places';
import { pointRadius } from './types';

const base = toObservation((fixture as LiveResponse).events[0]!);
const record = (extra: Partial<Observation>) => ({ ...base, ...extra }) as Observation;
const places = (events: Observation[]) => placesOf(placeFeatures(events));

describe('records grouped by place', () => {
  it('counts the records of a city and takes the most severe', () => {
    const [here, there] = [
      [4.9, 52.37],
      [139.69, 35.69],
    ] as [number, number][];
    const found = places([
      record({ event_uid: 'a', coordinates: here!, severity: 1 }),
      record({ event_uid: 'b', coordinates: here!, severity: 4 }),
      record({ event_uid: 'c', coordinates: here!, severity: 2 }),
      record({ event_uid: 'd', coordinates: there!, severity: 0 }),
    ]);
    expect(found.map(({ lng, lat, count }) => [lng, lat, count])).toEqual([
      [4.9, 52.37, 3],
      [139.69, 35.69, 1],
    ]);
    expect(found.map(({ radius }) => radius)).toEqual([pointRadius[4], pointRadius[0]]);
  });
  // A beam over a record without a real place would claim one.
  it('lights only what has a dot, and every dot', () => {
    const events = (fixture as LiveResponse).events.map(toObservation);
    const dots = pointFeatures(events).features.length;
    expect(dots).toBeLessThan(events.length);
    expect(places(events).reduce((sum, { count }) => sum + count, 0)).toBe(dots);
  });
  it('adds the same height for every ten times the records', () => {
    expect(beamHeight(100) - beamHeight(10)).toBeCloseTo(beamHeight(10) - beamHeight(1), 9);
    expect(beamHeight(1)).toBeGreaterThan(0);
  });
});
