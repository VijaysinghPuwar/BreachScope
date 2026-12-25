import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Map,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
  type PointLike,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { FeatureCollection } from 'geojson';
import { eventTime, sensor, severityLabels, type Observation } from '../data/events';
import { subject } from '../lib/describe';
import { relativeTime } from '../lib/live';
import {
  arcFeatures,
  clipToHemisphere,
  focusFeatures,
  placeFeatures,
  pointFeatures,
} from '../lib/geometry';
import { useSample } from '../lib/api';
import { countryCodes, countryOnly, locationLabel } from '../lib/location';
import type { Place } from '../earth/renderer';
import { ArcFlow } from './arcFlow';
import { Arrivals } from './arrivals';
import { homeView, type View } from './camera';
import { EarthLayer } from './earthLayer';
import { Exit } from './exit';
import { placesOf } from './places';
import { newestFirst, recordsAt } from './pick';
import { mapStyle } from './style';
import type { Layers, MapActions, Pick, Projection } from './types';

setWorkerUrl(workerUrl);

interface Props {
  projection: Projection;
  events: Observation[];
  newIds: ReadonlySet<string>;
  selection: Observation | null;
  layers: Layers;
  /** True while the space view is on top. */
  covered: boolean;
  /** Pixels at the bottom that a resting sheet hides. */
  restingSheet: number;
  /** Share of the height that a sheet with an open record hides. */
  recordSheet: number;
  reducedMotion: boolean;
  onPick(pick: Pick): void;
  onReady(actions: MapActions | null): void;
  onSpace(): void;
  fallback: ReactNode;
  summary: string;
  now: number;
  /** The replayed moment, or null while live. The Sun stands where it stood then. */
  moment: number | null;
}

const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
/** Pixels around the pointer that still count as touching a dot. */
const REACH = { mouse: 8, touch: 22 };
/** If the coastlines are this slow, show the dots without them. */
const REVEAL_MS = 4000;
/** "Show on map" goes at least this close: a region, not a street. */
const SHOW_ZOOM = 4;

// The camera outlives the component, so visiting Reports and coming back does
// not lose the visitor's place. null means they never moved it.
let savedView: View | null = null;

const none: Observation[] = [];

export default function MapCanvas(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Map | null>(null);
  const current = useRef(props);
  useEffect(() => {
    current.current = props;
  });
  // Counts style loads. A restored graphics context loads the style again, and
  // every effect below then puts its data back.
  const [style, setStyle] = useState(0);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The records under the pointer, newest first. */
  const [hover, setHover] = useState<Observation[]>(none);
  const byId = useMemo(
    () => new globalThis.Map(props.events.map((event) => [event.event_uid, event])),
    [props.events],
  );
  const lookup = useRef(byId);
  useEffect(() => {
    lookup.current = byId;
  });
  const arcs = useRef<FeatureCollection>(empty);
  const flow = useRef<ArcFlow | null>(null);
  const earth = useRef<EarthLayer | null>(null);
  const places = useRef<Place[]>([]);
  const arrivals = useRef<Arrivals | null>(null);
  const exit = useRef<Exit | null>(null);
  /** Back to the home view, unless the visitor has moved the map. */
  const goHome = useRef<(() => void) | null>(null);

  // Pushes the arcs to the map, cut to the visible half of the globe.
  const drawArcs = (instance: Map) => {
    const center = instance.getCenter();
    const visible =
      current.current.projection === 'Globe'
        ? clipToHemisphere(arcs.current, [center.lng, center.lat])
        : arcs.current;
    (instance.getSource('arc-lines') as GeoJSONSource | undefined)?.setData(visible);
    flow.current?.update(visible);
  };

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const quiet = () => current.current.reducedMotion || current.current.covered;
    const home = (projection = current.current.projection) =>
      homeView(projection, element.clientWidth, element.clientHeight, current.current.restingSheet);
    /** The home view, centred above the closed sheet on a phone. */
    const resting = () => ({ ...home(), padding: above(current.current.restingSheet) });
    let instance: Map;
    try {
      instance = new Map({
        container: element,
        ...(savedView ?? home()),
        maxZoom: 12,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        canvasContextAttributes: { antialias: true },
        style: mapStyle(current.current.projection),
      });
    } catch (error) {
      console.warn('The map could not start', error);
      // Deferred so the fallback renders after this effect, not during it.
      let live = true;
      queueMicrotask(() => live && setFailed(true));
      return () => {
        live = false;
      };
    }
    map.current = instance;
    instance.setPadding(above(current.current.restingSheet));
    instance.touchZoomRotate.disableRotation();
    flow.current = new ArcFlow(instance, quiet);
    arrivals.current = new Arrivals(instance, quiet, current.current.newIds);
    // About what the space view does with one notch, so the wheel keeps its pace.
    instance.scrollZoom.setWheelZoomRate(1 / 200);
    const leaving = (exit.current = new Exit(instance, {
      flat: () => current.current.projection === 'Flat',
      reducedMotion: () => current.current.reducedMotion,
      places: () => (current.current.layers.points ? places.current : []),
      home,
      saved: () => savedView,
      save(view) {
        savedView = view;
      },
      onSpace: () => current.current.onSpace(),
    }));

    const actions: MapActions = {
      zoom(delta) {
        savedView = viewOf(instance);
        instance.zoomTo(instance.getZoom() + delta, {
          duration: current.current.reducedMotion ? 0 : 200,
        });
      },
      reset() {
        savedView = null;
        instance.easeTo({
          ...resting(),
          bearing: 0,
          pitch: 0,
          duration: current.current.reducedMotion ? 0 : 600,
        });
      },
      show(position) {
        savedView = viewOf(instance);
        instance.easeTo({
          center: position,
          zoom: Math.max(instance.getZoom(), SHOW_ZOOM),
          // Centre it in the part of the map the record's own sheet leaves free.
          padding: above(element.clientHeight * current.current.recordSheet),
          duration: current.current.reducedMotion ? 0 : 800,
        });
      },
      space: () => leaving.leave(),
    };

    // Failed tiles and glyphs are transient and the map works without them.
    instance.on('error', (event) => {
      console.warn('Map resource error', event.error?.message ?? event);
    });
    instance.on('webglcontextlost', () => setFailed(true));
    instance.on('webglcontextrestored', () => setFailed(false));
    // The style is ready long before every tile is, and waiting for a slow tile
    // server would hold back records that are already here.
    instance.on('style.load', () => setStyle((count) => count + 1));
    instance.once('style.load', () => {
      instance.addControl(new ScaleControl({ unit: 'metric', maxWidth: 100 }), 'bottom-left');
      current.current.onReady(actions);
    });
    const reveal = () => {
      clearTimeout(revealTimer);
      setShown(true);
    };
    const revealTimer = setTimeout(reveal, REVEAL_MS);
    instance.on('sourcedata', (event) => {
      if (event.sourceId === 'countries' && event.isSourceLoaded) reveal();
    });

    // Remember the view once the visitor has moved it. Our own moves carry no
    // originalEvent, except those they asked for, which set savedView above.
    instance.on('moveend', (event) => {
      if (leaving.gone) return;
      if (savedView || (event as { originalEvent?: Event }).originalEvent)
        savedView = viewOf(instance);
    });
    // Until they move it, the map refits when the window or its own height
    // changes. A panel opening beside it changes only the width, and a camera
    // that jumps when a record opens loses the place that was clicked.
    const refit = () => {
      leaving.limit();
      if (!savedView && !leaving.gone) instance.jumpTo(resting());
    };
    goHome.current = refit;
    let { clientHeight } = element;
    const observer = new ResizeObserver(() => {
      instance.resize();
      if (element.clientHeight !== clientHeight) refit();
      ({ clientHeight } = element);
    });
    observer.observe(element);
    window.addEventListener('resize', refit);

    // Re-clip the arcs as the globe turns, at most once a frame.
    let arcFrame = 0;
    instance.on('move', () => {
      if (arcFrame || !arcs.current.features.length || current.current.projection === 'Flat')
        return;
      arcFrame = requestAnimationFrame(() => {
        arcFrame = 0;
        drawArcs(instance);
      });
    });

    const recordsUnder = (event: MapMouseEvent, touch: boolean): Observation[] => {
      const reach = touch ? REACH.touch : REACH.mouse;
      const { x, y } = event.point;
      const box: [PointLike, PointLike] = [
        [x - reach, y - reach],
        [x + reach, y + reach],
      ];
      const dots = instance.queryRenderedFeatures(box, { layers: ['points'] }).flatMap((dot) => {
        const record = lookup.current.get(String(dot.properties.uid));
        if (!record?.coordinates) return [];
        const at = instance.project(record.coordinates);
        return [{ event: record, x: at.x, y: at.y, distance: Math.hypot(at.x - x, at.y - y) }];
      });
      const records = recordsAt(dots, touch);
      if (records.length) return records;
      const country = instance.queryRenderedFeatures(event.point, {
        layers: ['country-shading'],
      })[0]?.properties.iso_a2 as string | undefined;
      if (!country) return [];
      return newestFirst(
        current.current.events.filter(
          (item) => countryOnly(item) && item.country_code?.toUpperCase() === country,
        ),
      );
    };
    // Not every browser says on the click itself what made it.
    let touch = false;
    const onPointerDown = (event: PointerEvent) => {
      touch = event.pointerType === 'touch';
    };
    element.addEventListener('pointerdown', onPointerDown, { capture: true });
    instance.on('click', (event) => {
      const events = recordsUnder(event, touch);
      if (!events.length) return;
      const { left, top } = element.getBoundingClientRect();
      current.current.onPick({ events, x: left + event.point.x, y: top + event.point.y });
    });
    // Pointer events arrive faster than frames; one lookup per frame is enough.
    let hoverFrame = 0;
    let pointer: MapMouseEvent | null = null;
    instance.on('mousemove', (event) => {
      pointer = event;
      hoverFrame ||= requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!pointer || instance.isMoving()) return;
        const records = recordsUnder(pointer, false);
        // The same dot under a moving pointer is not a change.
        setHover((last) =>
          last.length === records.length && last[0]?.event_uid === records[0]?.event_uid
            ? last
            : records,
        );
        instance.getCanvas().style.cursor = records.length ? 'pointer' : '';
      });
    });
    const leave = () => {
      pointer = null;
      setHover(none);
    };
    instance.on('mouseout', leave);
    instance.on('movestart', leave);

    return () => {
      clearTimeout(revealTimer);
      cancelAnimationFrame(arcFrame);
      cancelAnimationFrame(hoverFrame);
      goHome.current = null;
      window.removeEventListener('resize', refit);
      element.removeEventListener('pointerdown', onPointerDown, { capture: true });
      leaving.destroy();
      exit.current = null;
      observer.disconnect();
      arrivals.current?.destroy();
      flow.current?.stop();
      arrivals.current = null;
      flow.current = null;
      map.current = null;
      instance.remove();
      current.current.onReady(null);
    };
  }, []);

  // The pictures are drawn by our own layers, which a lost graphics context
  // takes with it, so they are added again with every new style.
  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    const layer = new EarthLayer(instance, {
      flat: () => current.current.projection === 'Flat',
      time: () => current.current.moment ?? Date.now(),
      reducedMotion: () => current.current.reducedMotion,
      beams: () => current.current.layers.points,
    });
    earth.current = layer;
    whenStyled(() => {
      instance.addLayer(layer.ground, 'country-shading');
      instance.addLayer(layer.beams, 'glow');
    });
    return () => {
      earth.current = null;
      layer.destroy();
    };
  }, [style]);
  useEffect(() => {
    if (shown) earth.current?.begin();
  }, [shown, style]);

  // Each effect below owns one part of the map, so a poll does not touch the
  // layers and moving the pointer does not touch the records.
  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    whenStyled(() => {
      const type = props.projection === 'Flat' ? 'mercator' : 'globe';
      if (instance.getProjection()?.type === type) return;
      instance.setProjection({ type });
      goHome.current?.();
      drawArcs(instance);
    });
  }, [props.projection, style]);
  // Turning a phone, or narrowing a window, adds or removes the sheet.
  useEffect(() => goHome.current?.(), [props.restingSheet]);

  const countries = useMemo(() => countryCodes(props.events).sort().join(), [props.events]);
  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    whenStyled(() => {
      arcs.current = arcFeatures(props.events);
      (instance.getSource('observations') as GeoJSONSource | undefined)?.setData(
        pointFeatures(props.events),
      );
      const grouped = placeFeatures(props.events);
      (instance.getSource('places') as GeoJSONSource | undefined)?.setData(grouped);
      places.current = placesOf(grouped);
      earth.current?.setPlaces(places.current);
      drawArcs(instance);
      // The sensor appears once it has reported something.
      const reporting = useSample || props.events.some((event) => event.dst === sensor.name);
      (instance.getSource('sensor') as GeoJSONSource | undefined)?.setData(
        reporting
          ? {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: sensor.coordinates },
            }
          : empty,
      );
      // For tests, and for anyone inspecting the page.
      container.current?.setAttribute('data-arcs', String(arcs.current.features.length));
    });
  }, [props.events, style]);
  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    whenStyled(() => {
      for (const layer of ['country-shading', 'country-approximation'])
        instance.setFilter(layer, ['in', ['get', 'iso_a2'], ['literal', countries.split(',')]]);
    });
  }, [countries, style]);

  const events = useRef(props.events);
  useEffect(() => {
    events.current = props.events;
  });
  useEffect(() => {
    if (style) arrivals.current?.update(events.current, props.newIds);
  }, [props.newIds, props.events, style]);

  const graticule = props.layers.graticule && props.projection === 'Globe';
  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    const { points, arcs: lines, accuracy, sensors, borders } = props.layers;
    const visibility = {
      arcs: lines,
      'arc-heads': lines,
      'arc-tips': lines,
      points,
      glow: points,
      selected: points,
      'location-labels': points,
      'country-shading': points,
      'country-selected': points,
      'country-approximation': points,
      'arrival-ripple': points,
      accuracy,
      sensor: sensors,
      'sensor-label': sensors,
      borders,
      graticule,
    };
    whenStyled(() => {
      for (const [id, visible] of Object.entries(visibility))
        instance.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    });
  }, [props.layers, graticule, style]);

  useEffect(() => {
    const instance = map.current;
    if (!style || !instance) return;
    whenStyled(() => {
      const { selection } = props;
      (instance.getSource('focus') as GeoJSONSource | undefined)?.setData(
        focusFeatures(selection, hover[0] ?? null),
      );
      const country = selection && countryOnly(selection) ? selection.country_code : null;
      instance.setFilter('country-selected', [
        '==',
        ['get', 'iso_a2'],
        country?.toUpperCase() ?? '',
      ]);
    });
    // Only these two decide what is highlighted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selection, hover, style]);

  useEffect(() => {
    if (style) map.current?.getCanvas().setAttribute('aria-label', props.summary);
  }, [props.summary, style]);
  useEffect(() => map.current?.triggerRepaint(), [props.moment]);
  useEffect(() => {
    if (!props.covered) exit.current?.back();
  }, [props.covered]);
  // Trails stop while the map is covered, or when motion is reduced, and resume after.
  useEffect(() => {
    const instance = map.current;
    if (style && instance) whenStyled(() => drawArcs(instance));
  }, [props.covered, props.reducedMotion, style]);

  const hovered = hover[0] && byId.get(hover[0].event_uid);
  return (
    <>
      <div
        ref={container}
        className="map-canvas"
        data-testid="map-canvas"
        data-ready={shown && style > 0}
        data-projection={props.projection}
      />
      {failed && props.fallback}
      {hovered && !failed && <HoverCard event={hovered} more={hover.length - 1} now={props.now} />}
    </>
  );
}

function HoverCard({ event, more, now }: { event: Observation; more: number; now: number }) {
  const { title, detail } = subject(event);
  return (
    <div className="map-hover" aria-hidden="true">
      <strong className="mono">{title}</strong>
      <span>{detail}</span>
      <span className="text-tertiary">
        {severityLabels[event.severity]} · {event.source} · {relativeTime(eventTime(event), now)}
      </span>
      <span className="text-tertiary">{locationLabel(event)}</span>
      {more > 0 && <span>{more.toLocaleString('en-US')} more here</span>}
    </div>
  );
}

/** Keeps the bottom of the map, under a sheet, out of what counts as its centre. */
const above = (bottom: number) => ({ top: 0, left: 0, right: 0, bottom });

const viewOf = (instance: Map): View => {
  const { lng, lat } = instance.getCenter();
  return { center: [lng, lat], zoom: instance.getZoom() };
};

/**
 * Runs a style change. MapLibre throws while a lost graphics context is being
 * rebuilt; that is safe to skip, because the style.load that follows runs every
 * effect again.
 */
function whenStyled(apply: () => void) {
  try {
    apply();
  } catch (error) {
    console.warn('Map update waits for the style', error);
  }
}
