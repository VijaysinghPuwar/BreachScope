// The real Earth under the map: NASA's pictures by day and by night, the air
// around the globe and the stars behind it. MapLibre calls these layers in the
// middle of its own frame; what is drawn is in src/earth.

import type { CustomLayerInterface, ExpressionSpecification, Map } from 'maplibre-gl';
import { detailFor, finest, loadImagery, loadSky, type Detail } from '../earth/imagery';
import { EarthRenderer, type Place } from '../earth/renderer';
import { loadStars } from '../earth/stars';
import { mapView, radiusAt, type EarthView } from '../earth/view';

/** Between these zooms the pictures give way to the street map. */
const PICTURES_END: [number, number] = [4.6, 6.2];
const FADE_MS = 500;
/** The terminator moves a quarter of a degree a minute. */
const SUN_MS = 60_000;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export interface EarthOptions {
  flat(): boolean;
  /** The moment to light the Earth for. */
  time(): number;
  reducedMotion(): boolean;
  /** 0 to 1: beams rise when records first arrive. */
  beams(): boolean;
}

export class EarthLayer {
  readonly ground: CustomLayerInterface;
  readonly beams: CustomLayerInterface;
  private renderer: EarthRenderer | null = null;
  private since = 0;
  private wanted: Detail | 0 = 0;
  private readonly timer: number;
  private places: readonly Place[] = [];
  private removed = false;
  private begun = false;

  constructor(
    private readonly map: Map,
    private readonly options: EarthOptions,
  ) {
    this.ground = {
      id: 'earth',
      type: 'custom',
      onAdd: (_map, gl) => this.start(gl as WebGL2RenderingContext),
      render: () => this.safely(() => this.drawGround()),
      onRemove: () => this.stop(),
    };
    this.beams = { id: 'beams', type: 'custom', render: () => this.safely(() => this.drawBeams()) };
    this.timer = window.setInterval(() => {
      if (!document.hidden && this.renderer?.ready) map.triggerRepaint();
    }, SUN_MS);
  }

  view(): EarthView {
    return viewOf(this.map, this.options.flat());
  }

  setPlaces(places: readonly Place[]) {
    this.places = places;
    this.renderer?.setPlaces(places);
    this.map.triggerRepaint();
  }

  /**
   * Fetches the pictures. Not before the drawn map is up: on a slow line they
   * would hold back what the map itself still needs.
   */
  begin() {
    if (this.begun) return;
    this.begun = true;
    this.load();
  }

  private start(gl: WebGL2RenderingContext) {
    const renderer = (this.renderer = new EarthRenderer(gl));
    renderer.prepare(this.options.flat() ? 'flat' : 'globe');
    renderer.setPlaces(this.places);
    this.since = this.wanted = 0;
    this.limit = finest(gl);
    // A restored style may still leave out the land, with no pictures yet.
    this.covered = true;
    this.cover(false);
    if (this.begun) this.load();
  }
  private limit: Detail = 2048;

  private load() {
    const { renderer, limit } = this;
    if (!renderer) return;
    const give = <T>(promise: Promise<T>, use: (value: T) => void) =>
      promise
        .then((value) => {
          if (this.renderer !== renderer || this.removed) return;
          use(value);
          this.map.triggerRepaint();
        })
        // The drawn map underneath still works without its pictures.
        .catch((error: unknown) => console.warn('The Earth pictures are unavailable', error));
    give(loadImagery(2048), (imagery) => {
      this.wanted = 2048;
      renderer.setImagery(imagery);
    });
    give(loadStars(), (stars) => renderer.setStars(stars));
    give(loadSky(), (sky) => renderer.setSky(sky));
    this.sharpen = () => {
      if (!this.wanted || this.map.getZoom() > PICTURES_END[1]) return;
      const around =
        2 *
        Math.PI *
        radiusAt(this.map.getZoom(), this.options.flat() ? 0 : this.map.getCenter().lat);
      const detail = detailFor(around * Math.min(2, devicePixelRatio), limit);
      if (detail <= this.wanted) return;
      this.wanted = detail;
      give(loadImagery(detail), (imagery) => renderer.setImagery(imagery));
    };
    this.map.on('idle', this.sharpen);
  }
  /** Asks for finer pictures once the view rests somewhere that would show them. */
  private sharpen: () => void = () => {};

  private get ratio() {
    return this.map.getPixelRatio();
  }

  /**
   * A graphics driver that refuses a shader must not take the map down with it:
   * MapLibre would stop in the middle of its frame, every frame.
   */
  private safely(draw: () => void) {
    try {
      draw();
    } catch (error) {
      console.warn('The Earth could not be drawn, only the map', error);
      this.stop();
    }
  }

  private drawGround() {
    const { renderer, map } = this;
    if (!renderer) return;
    const more = renderer.feed();
    const view = this.view();
    const time = this.options.time();
    if (!view.flat) renderer.drawSky(view, { time, ratio: this.ratio, hollow: true });
    if (renderer.ready) {
      const now = performance.now();
      this.since ||= now;
      const shown = this.options.reducedMotion() ? 1 : clamp01((now - this.since) / FADE_MS);
      const zoom = map.getZoom();
      const near = clamp01((PICTURES_END[1] - zoom) / (PICTURES_END[1] - PICTURES_END[0]));
      renderer.drawEarth(view, { time, ratio: this.ratio, opacity: shown * near });
      if (shown < 1) map.triggerRepaint();
      else this.cover(true);
    }
    if (more) map.triggerRepaint();
  }

  /**
   * Leaves out the drawn sea and land while the pictures hide them anyway. They
   * are the most work of anything on the map.
   */
  private cover(on: boolean) {
    if (this.covered === on) return;
    this.covered = on;
    const opacity: ExpressionSpecification | number = on
      ? ['step', ['zoom'], 0, PICTURES_END[0], 1]
      : 1;
    // Not in the middle of the map's own frame.
    queueMicrotask(() => {
      if (this.removed || this.covered !== on || !this.map.style) return;
      if (this.map.getLayer('ocean'))
        this.map.setPaintProperty('ocean', 'background-opacity', opacity);
      if (this.map.getLayer('land')) this.map.setPaintProperty('land', 'fill-opacity', opacity);
    });
  }
  private covered = false;

  private drawBeams() {
    if (!this.renderer || this.options.flat() || !this.options.beams()) return;
    // Beams tell places apart from far away. Close up the dots do that better.
    const opacity = clamp01((5.2 - this.map.getZoom()) / 1.4);
    this.renderer.drawBeams(this.view(), { ratio: this.ratio, opacity });
  }

  private stop() {
    this.map.off('idle', this.sharpen);
    this.renderer?.dispose();
    this.renderer = null;
    this.cover(false);
  }

  destroy() {
    this.removed = true;
    clearInterval(this.timer);
  }
}

export function viewOf(map: Map, flat: boolean): EarthView {
  const { lng, lat } = map.getCenter();
  const canvas = map.getCanvas();
  return mapView(
    {
      lng,
      lat,
      zoom: map.getZoom(),
      fov: map.getVerticalFieldOfView(),
      width: canvas.clientWidth,
      height: canvas.clientHeight,
      padding: map.getPadding(),
    },
    flat,
  );
}
