import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import fixture from '../test/fixtures/live.json';
import type { Observation } from '../data/events';
import { toObservation, type LiveResponse } from '../data/live';
import { Arrivals } from './arrivals';

const base = toObservation((fixture as LiveResponse).events[0]!);
const records = (count: number, extra: Partial<Observation> = {}) =>
  Array.from({ length: count }, (_, i) => ({ ...base, event_uid: `r${i}`, ...extra }));
const ids = (events: Observation[]) => new Set(events.map((event) => event.event_uid));

describe('Arrivals', () => {
  const setData = vi.fn<(data: FeatureCollection) => void>();
  const drawing = { setData: (_source: string, data: FeatureCollection) => setData(data) };
  const none: ReadonlySet<string> = new Set();
  const drawn = () => setData.mock.calls.at(-1)?.[0].features.length ?? 0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    setData.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('stays still on first load and when a poll brings nothing', () => {
    const arrivals = new Arrivals(drawing, () => false, none);
    arrivals.update(records(50), none);
    arrivals.update(records(50), new Set());
    vi.advanceTimersByTime(5000);
    expect(setData).not.toHaveBeenCalled();
  });
  it('ripples at most eight records of a burst, then clears itself', () => {
    const burst = records(250);
    new Arrivals(drawing, () => false, none).update(burst, ids(burst));
    let most = 0;
    for (let t = 0; t < 6000; t += 50) {
      vi.advanceTimersByTime(50);
      most = Math.max(most, drawn());
    }
    expect(most).toBe(8);
    expect(drawn()).toBe(0);
    const calls = setData.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(setData).toHaveBeenCalledTimes(calls);
  });
  it('drops a ripple when its record is filtered out, and does not repeat a poll', () => {
    const burst = records(3);
    const newIds = ids(burst);
    const arrivals = new Arrivals(drawing, () => false, none);
    arrivals.update(burst, newIds);
    vi.advanceTimersByTime(700);
    expect(drawn()).toBe(3);
    arrivals.update(burst.slice(0, 1), newIds);
    vi.advanceTimersByTime(50);
    expect(drawn()).toBe(1);
    // Showing them again is a filter change, not an arrival.
    arrivals.update(burst, newIds);
    vi.advanceTimersByTime(50);
    expect(drawn()).toBe(1);
  });
  it('ignores records without a place, and everything under reduced motion', () => {
    const nowhere = records(3, { coordinates: null });
    new Arrivals(drawing, () => false, none).update(nowhere, ids(nowhere));
    const burst = records(3);
    new Arrivals(drawing, () => true, none).update(burst, ids(burst));
    vi.advanceTimersByTime(1000);
    expect(drawn()).toBe(0);
  });
});
