// The map's side of leaving Earth. The space view takes over from the map's own
// camera and gives one back later, so both are one long zoom to the visitor.

import type { Map } from 'maplibre-gl';
import type { Place } from '../earth/renderer';
import { radiusAt, zoomAt } from '../earth/view';
import { handover, LEVELS_PER_DECADE, wheelDecades, type Landing } from '../lib/handover';
import type { View } from './camera';
import { viewOf as cameraOf } from './earthLayer';

/** How many levels below the opening view the globe still shrinks on the map. */
const BELOW_HOME = 0.55;
/** MapLibre goes no further out than this. */
const LOWEST = -2;
/** Wheel events further apart than this belong to different gestures. */
const GESTURE_MS = 250;
/** After landing, the wheel that brought the visitor here still moves the map. */
const CARRY_MS = 300;
const RESTORE_MS = 700;

const shrink = (lat: number) => Math.log2(Math.cos((lat * Math.PI) / 180));

export interface ExitOptions {
  flat(): boolean;
  reducedMotion(): boolean;
  places(): readonly Place[];
  /** The opening view of the globe or of the flat map, for the current size. */
  home(projection: 'Globe' | 'Flat'): View;
  /** The view to come back to, or null while the visitor has not moved the map. */
  saved(): View | null;
  save(view: View | null): void;
  onSpace(): void;
}

interface Before {
  view: View;
  saved: View | null;
}

export class Exit {
  /** True from leaving until the map has its camera back. */
  gone = false;
  /** What the visitor looked at when the gesture that left Earth began. */
  private before: Before | null = null;
  private camera: View | null = null;
  private following = false;
  private lastWheel = -Infinity;
  private fromFloor = false;
  private spread = 0;
  private pinched = 0;
  private goal = 0;
  private landedAt = -Infinity;
  private frame = 0;
  private readonly surface: HTMLElement;

  constructor(
    private readonly map: Map,
    private readonly options: ExitOptions,
  ) {
    this.surface = map.getCanvasContainer();
    // Before MapLibre's own listeners, which sit on the same element.
    this.surface.addEventListener('wheel', this.onWheel, { passive: false, capture: true });
    this.surface.addEventListener('touchstart', this.onTouch, { passive: true });
    this.surface.addEventListener('touchmove', this.onTouch, { passive: true });
    handover.receive({ land: this.land, scroll: this.scroll });
    this.limit();
  }

  /** Sets how far out the map goes. Call after the window or the projection changed. */
  limit() {
    if (this.following) return;
    this.map.setMinZoom(this.options.flat() ? this.options.home('Flat').zoom : this.globeFloor());
  }

  /** Lowest zoom of the globe, as MapLibre counts it: at the equator. */
  private globeFloor() {
    const { zoom, center } = this.options.home('Globe');
    return Math.max(LOWEST, zoom - shrink(center[1]) - BELOW_HOME);
  }

  private atFloor() {
    const { map } = this;
    const floor = this.options.flat()
      ? // The flat map never gets smaller than its frame, whatever the limit says.
        Math.max(map.getMinZoom(), Math.log2(map.getCanvas().clientHeight / 512))
      : map.getMinZoom() + shrink(map.getCenter().lat);
    return map.getZoom() <= floor + 0.02;
  }

  private view(): View {
    const { lng, lat } = this.map.getCenter();
    return { center: [lng, lat], zoom: this.map.getZoom() };
  }

  private begin() {
    this.before = { view: this.view(), saved: this.options.saved() };
    this.fromFloor = this.atFloor();
  }

  /** The globe flows into space. The flat map is another picture, so it asks for a new gesture. */
  private get open() {
    return !this.options.flat() || this.fromFloor;
  }

  private onWheel = (event: WheelEvent) => {
    if (this.gone) return;
    const now = performance.now();
    if (this.frame) {
      if (now - this.landedAt < CARRY_MS) {
        event.preventDefault();
        event.stopPropagation();
        this.lastWheel = now;
        this.scroll(wheelDecades(event, 1));
        return;
      }
      this.settle();
    }
    if (now - this.lastWheel > GESTURE_MS) this.begin();
    this.lastWheel = now;
    const decades = wheelDecades(event, 1);
    if (decades > 0 && this.atFloor() && this.open) this.leave(decades);
  };

  private onTouch = (event: TouchEvent) => {
    const [a, b] = event.touches;
    if (this.gone || !a || !b || event.touches.length !== 2) {
      this.spread = this.pinched = 0;
      return;
    }
    const spread = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    if (!this.spread) this.begin();
    else if (this.atFloor()) this.pinched += 2 * Math.log10(this.spread / spread);
    else this.pinched = 0;
    this.spread = spread;
    if (this.pinched > 0.03 && this.open) this.leave(this.pinched);
  };

  /** Opens the space view. `push` is what the gesture still asks for, 0 for the button. */
  leave = (push = 0) => {
    if (this.gone) return;
    const { map, options } = this;
    this.settle();
    if (!push || !this.before) this.begin();
    this.gone = true;
    map.stop();
    this.camera = this.view();
    // A pinch that began here goes on sending its events here.
    for (const handler of [map.scrollZoom, map.dragPan, map.touchZoomRotate]) handler.disable();
    const { left, top } = map.getCanvas().getBoundingClientRect();
    const view = cameraOf(map, options.flat());
    const [lng, lat] = this.camera.center;
    handover.depart({
      view: {
        ...view,
        x: view.x + left,
        y: view.y + top,
        width: window.innerWidth,
        height: window.innerHeight,
      },
      lng,
      lat,
      nearest: 1 + view.focal / radiusAt(this.globeFloor(), 0),
      places: options.places(),
      push,
      follow: this.follow,
    });
    options.onSpace();
  };

  private follow = (away: number | null) => {
    if (away === null) {
      if (!this.following) return;
      this.following = false;
      if (this.camera) this.map.jumpTo(this.camera);
      this.limit();
      return;
    }
    if (this.options.flat()) return;
    if (!this.following) {
      this.following = true;
      this.map.setMinZoom(LOWEST);
    }
    this.map.setZoom(this.zoomFor(away, this.map.getCenter().lat));
  };

  private zoomFor(away: number, lat: number) {
    const { focal } = cameraOf(this.map, false);
    return zoomAt(focal / Math.max(0.001, away - 1), lat);
  }

  private land = (landing: Landing | null) => {
    const { map, options, before } = this;
    this.follow(null);
    this.gone = false;
    this.before = null;
    for (const handler of [map.scrollZoom, map.dragPan, map.touchZoomRotate]) handler.enable();
    map.touchZoomRotate.disableRotation();
    const rest = before && this.resting(before);
    if (!landing) {
      if (rest) map.jumpTo(rest);
      options.save(before?.saved ?? options.saved());
      return;
    }
    const { lng, lat, away, push, restore } = landing;
    map.jumpTo({
      center: [lng, lat],
      zoom: options.flat() ? map.getMinZoom() : this.zoomFor(away, lat),
    });
    if (restore && rest) {
      map.easeTo({ ...rest, duration: options.reducedMotion() ? 0 : RESTORE_MS });
      options.save(before.saved);
      return;
    }
    options.save(this.view());
    this.landedAt = performance.now();
    this.scroll(-push);
  };

  /** The space view closed without handing a camera back: the Back button, or a failed download. */
  back() {
    if (this.gone) handover.land(null);
  }

  /** The view to come back to: never smaller than the opening view. */
  private resting({ view, saved }: Before): View {
    if (!saved) return this.options.home(this.options.flat() ? 'Flat' : 'Globe');
    if (this.options.flat()) return view;
    const { zoom, center } = this.options.home('Globe');
    return {
      ...view,
      zoom: Math.max(view.zoom, zoom - shrink(center[1]) + shrink(view.center[1])),
    };
  }

  /** Zooms by decades of distance, as the space view does. Positive goes out. */
  private scroll = (decades: number) => {
    const { map } = this;
    if (!this.frame) this.goal = map.getZoom();
    // The same step in distance is more levels close to the ground.
    const { focal } = cameraOf(map, false);
    const height = focal / radiusAt(map.getZoom(), map.getCenter().lat);
    this.goal -= decades * LEVELS_PER_DECADE * Math.min(1.5, 1 + 1 / height);
    this.goal = Math.max(LOWEST, Math.min(map.getMaxZoom(), this.goal));
    if (this.options.reducedMotion()) {
      map.setZoom(this.goal);
      return;
    }
    if (this.frame) return;
    let last = performance.now();
    const step = (now: number) => {
      const gap = this.goal - map.getZoom();
      const zoom = map.getZoom() + gap * (1 - Math.exp(-Math.min(100, now - last) / 110));
      last = now;
      const before = map.getZoom();
      map.setZoom(Math.abs(gap) < 0.003 ? this.goal : zoom);
      // Done, or held at one of the map's own limits.
      if (Math.abs(gap) < 0.003 || map.getZoom() === before) this.frame = 0;
      else this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  };

  private settle() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  destroy() {
    this.settle();
    handover.receive(null);
    this.surface.removeEventListener('wheel', this.onWheel, { capture: true });
    this.surface.removeEventListener('touchstart', this.onTouch);
    this.surface.removeEventListener('touchmove', this.onTouch);
  }
}
