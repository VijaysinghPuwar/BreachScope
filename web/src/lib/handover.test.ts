import { afterEach, describe, expect, it, vi } from 'vitest';
import { handover, wheelDecades, type Departure, type Landing } from './handover';

const wheel = (deltaY: number, extra: WheelEventInit = {}) =>
  wheelDecades(new WheelEvent('wheel', { deltaY, ...extra }), 1);

describe('the wheel', () => {
  it('zooms out for a push away and in for a pull', () => {
    expect(wheel(100)).toBeGreaterThan(0);
    expect(wheel(-100)).toBe(-wheel(100));
  });
  it('is gentle beside the Earth and quick among the galaxies', () => {
    const far = wheelDecades(new WheelEvent('wheel', { deltaY: 100 }), 0);
    expect(far / wheel(100)).toBeGreaterThan(2);
  });
  it('counts lines as well as pixels', () => {
    expect(wheel(3, { deltaMode: 1 })).toBeCloseTo(wheel(48), 9);
  });
  it('never throws the Earth out of sight at once', () => {
    expect(wheel(100_000)).toBe(0.5);
    expect(wheel(-100_000, { ctrlKey: true })).toBe(-0.5);
    // Out in space one hard spin goes a decade, so no scale is ever skipped.
    expect(wheelDecades(new WheelEvent('wheel', { deltaY: 500 }), 0)).toBe(1);
  });
});

describe('the hand-over', () => {
  afterEach(() => handover.receive(null));
  const departure = { lng: 12 } as Departure;

  it('gives one camera to one visit', () => {
    handover.depart(departure);
    expect(handover.take()).toBe(departure);
    expect(handover.take()).toBeNull();
  });
  it('forgets a departure that never arrived', () => {
    handover.depart(departure);
    handover.land(null);
    expect(handover.take()).toBeNull();
  });
  it('returns the camera to the map, or to nobody without one', () => {
    const landing = { lng: 3 } as Landing;
    expect(() => handover.land(landing)).not.toThrow();
    const map = { land: vi.fn<(landing: Landing | null) => void>(), scroll: vi.fn() };
    handover.receive(map);
    handover.land(landing);
    expect(map.land).toHaveBeenCalledWith(landing);
  });
});
