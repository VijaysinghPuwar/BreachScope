import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map } from 'maplibre-gl';
import { handover } from '../lib/handover';
import type { View } from './camera';
import { Exit } from './exit';

const shrink = (lat: number) => Math.log2(Math.cos((lat * Math.PI) / 180));

/** As much of MapLibre's camera as leaving and landing use, with its own limits. */
class FakeMap {
  readonly surface = document.createElement('div');
  readonly canvas = Object.defineProperties(document.createElement('canvas'), {
    clientWidth: { value: 1440 },
    clientHeight: { value: 800 },
  });
  center = { lng: 25, lat: 28 };
  zoom = 2.2;
  minZoom = 0;
  flat = false;
  eased: View | null = null;
  handler = () => ({ enable: vi.fn(), disable: vi.fn() });
  scrollZoom = this.handler();
  dragPan = this.handler();
  touchZoomRotate = { ...this.handler(), disableRotation: vi.fn() };
  getCanvasContainer = () => this.surface;
  getCanvas = () => this.canvas;
  getCenter = () => this.center;
  getZoom = () => this.zoom;
  getMinZoom = () => this.minZoom;
  getMaxZoom = () => 12;
  getPadding = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
  getVerticalFieldOfView = () => 36.87;
  stop = vi.fn();
  setMinZoom = (zoom: number) => {
    this.minZoom = zoom;
    this.setZoom(this.zoom);
  };
  setZoom = (zoom: number) => {
    const low = this.minZoom + (this.flat ? 0 : shrink(this.center.lat));
    this.zoom = Math.max(low, Math.min(12, zoom));
  };
  jumpTo = ({ center, zoom }: Partial<View>) => {
    if (center) this.center = { lng: center[0], lat: center[1] };
    if (zoom !== undefined) this.setZoom(zoom);
  };
  easeTo = (view: View) => {
    this.eased = view;
    this.jumpTo(view);
  };
}

describe('leaving Earth', () => {
  let map: FakeMap;
  let exit: Exit;
  let saved: View | null;
  const onSpace = vi.fn<() => void>();
  const home = (): View => ({ center: [25, 28], zoom: 2.2 });
  const wheel = (deltaY: number) => {
    vi.advanceTimersByTime(20);
    map.surface.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true }));
  };
  const pinch = (spread: number) => {
    const touches = [-spread / 2, spread / 2].map((clientX) => ({ clientX, clientY: 0 }));
    map.surface.dispatchEvent(Object.assign(new Event('touchmove'), { touches }));
  };
  const floor = () => map.minZoom + (map.flat ? 0 : shrink(map.center.lat));
  const rest = () => vi.advanceTimersByTime(1_000);

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout'],
    });
    onSpace.mockClear();
    map = new FakeMap();
    saved = null;
    exit = new Exit(map as unknown as Map, {
      flat: () => map.flat,
      reducedMotion: () => false,
      places: () => [],
      home,
      saved: () => saved,
      save: (view) => {
        saved = view;
      },
      onSpace,
    });
    rest();
  });
  afterEach(() => {
    exit.destroy();
    handover.take();
    vi.useRealTimers();
  });

  it('lets the globe shrink a little below the opening view, whatever the latitude', () => {
    expect(map.minZoom).toBeCloseTo(2.2 - shrink(28) - 0.55, 9);
    map.jumpTo({ center: [0, 70], zoom: -5 });
    expect(floor()).toBeCloseTo(map.zoom, 9);
  });
  it('stays while the globe can still shrink, then leaves on the very next notch', () => {
    wheel(100);
    expect(onSpace).not.toHaveBeenCalled();
    map.setZoom(-5);
    wheel(100);
    expect(onSpace).toHaveBeenCalledTimes(1);
    const departure = handover.take()!;
    expect(departure.push).toBeCloseTo(0.11, 9);
    // The space view may come exactly as close as the map ends.
    expect(departure.nearest).toBeCloseTo(Math.hypot(...departure.view.eye), 9);
  });
  it('does not leave for a pull, however long', () => {
    map.setZoom(-5);
    for (let i = 0; i < 20; i++) wheel(-100);
    expect(onSpace).not.toHaveBeenCalled();
  });
  it('leaves once, and stops the map from moving under the space view', () => {
    map.setZoom(-5);
    for (let i = 0; i < 5; i++) wheel(100);
    expect(onSpace).toHaveBeenCalledTimes(1);
    expect(map.scrollZoom.disable).toHaveBeenCalled();
    expect(map.touchZoomRotate.disable).toHaveBeenCalled();
  });
  it('leaves for two fingers closing at the smallest globe, not for a tremble', () => {
    map.setZoom(-5);
    pinch(200);
    pinch(199);
    expect(onSpace).not.toHaveBeenCalled();
    pinch(180);
    expect(onSpace).toHaveBeenCalledTimes(1);
  });
  it('asks for a new gesture on the flat map, which is another picture', () => {
    map.flat = true;
    exit.limit();
    map.setZoom(4);
    wheel(100);
    map.setZoom(0);
    for (let i = 0; i < 10; i++) wheel(100);
    expect(onSpace).not.toHaveBeenCalled();
    rest();
    wheel(100);
    expect(onSpace).toHaveBeenCalledTimes(1);
  });

  it('follows the space view under the cover and gets its own camera back', () => {
    map.setZoom(-5);
    const before = map.zoom;
    wheel(100);
    const { follow, nearest } = handover.take()!;
    follow(nearest * 1.3);
    expect(map.zoom).toBeLessThan(before - 0.2);
    follow(null);
    expect(map.zoom).toBeCloseTo(before, 9);
    expect(floor()).toBeCloseTo(before, 9);
  });
  it('lands where the space view was and goes on zooming in', () => {
    map.setZoom(-5);
    wheel(100);
    const { nearest } = handover.take()!;
    handover.land({ lng: -60, lat: 10, away: nearest, push: 0.1, restore: false });
    expect(map.center).toEqual({ lng: -60, lat: 10 });
    expect(map.zoom).toBeCloseTo(floor(), 6);
    rest();
    expect(map.zoom).toBeGreaterThan(floor() + 0.3);
    expect(saved?.center).toEqual([-60, 10]);
    expect(map.scrollZoom.enable).toHaveBeenCalled();
  });
  it('goes back to the view the visitor left, not to the smallest globe', () => {
    saved = { center: [100, 30], zoom: 5 };
    map.jumpTo(saved);
    wheel(100);
    map.setZoom(-5);
    wheel(100);
    const { nearest } = handover.take()!;
    handover.land({ lng: 100, lat: 30, away: nearest, push: 0, restore: true });
    expect(map.eased).toMatchObject({ center: [100, 30], zoom: 5 });
    expect(saved).toEqual({ center: [100, 30], zoom: 5 });
  });
  it('goes back to the opening view when the visitor had not moved the map', () => {
    map.setZoom(-5);
    wheel(100);
    handover.land(null);
    expect(map.zoom).toBeCloseTo(2.2, 9);
    expect(saved).toBeNull();
  });
  it('gives the map back when the space view never opened', () => {
    exit.leave();
    expect(exit.gone).toBe(true);
    exit.back();
    expect(exit.gone).toBe(false);
    expect(map.scrollZoom.enable).toHaveBeenCalled();
    expect(handover.take()).toBeNull();
  });
});
