import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { ArrowLeft, List, Minus, Pause, Play, Plus, X } from 'lucide-react';
import { objectById, isFocusable, type SpaceObject } from './data';
import type { FrameInfo, Palette, SpaceEngine } from './engine';
import { stage, strike } from './stage';
import {
  MAX_OUTER,
  SCALES,
  describeView,
  formatDistance,
  formatLightTime,
  homeOuterFor,
  localScaleName,
  minOuterFor,
  naturalUnit,
  scaleFor,
  scaleIndex,
  type ScaleId,
} from './scale';
import { SpaceFallback } from '../components/SpaceFallback';
import { handover, wheelDecades, type Departure } from '../lib/handover';
import styles from './SpaceView.module.css';

export interface SpaceViewProps {
  onReturnToEarth(): void;
  reducedMotion: boolean;
  /** The map is already back; this view is only fading out over it. */
  leaving: boolean;
}

/** Decades per key press. */
const KEY_STEP = 0.2;
/** Lists that scroll by themselves keep the wheel. */
const SCROLLS = 'ul, select, section';

const PLANET_BAR = [
  'sun',
  'mercury',
  'venus',
  'earth',
  'moon',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
];

const SPEEDS: { label: string; days: number }[] = [
  { label: 'Paused', days: 0 },
  { label: '1 hour per second', days: 1 / 24 },
  { label: '1 day per second', days: 1 },
  { label: '1 week per second', days: 7 },
  { label: '1 month per second', days: 30.44 },
  { label: '1 year per second', days: 365.25 },
];

const MEASURE_TEXT: Record<SpaceObject['measure'], string> = {
  proper: 'Straight-line distance.',
  'light-travel': 'Light travel distance: how far the light has travelled to reach us.',
  comoving: 'Comoving distance: where the object is today, after cosmic expansion.',
};

/** What is measured and what is a drawing, at each scale. */
const CAPTIONS: Record<ScaleId, string> = {
  'earth-moon':
    'Real positions, sunlight and stars for this date. Surfaces are maps made from spacecraft pictures; Europa, Titan and the moons of Mars are drawn.',
  'solar-system': 'Real positions for this date. Belts show where small bodies are, not each one.',
  'nearby-stars':
    'The 8,920 stars the eye can see from Earth, at their measured distances where known.',
  'milky-way':
    'The shape is an artist\u2019s impression by NASA and ESO, made from surveys. Nobody has photographed it from outside.',
  galaxies:
    'Real directions, distances and photographs. Small galaxies are enlarged to be visible.',
  universe:
    '27,000 galaxies and quasars measured by the Sloan survey, redder with distance. Empty wedges are sky it has not covered.',
};

const dateFormat = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  timeZoneName: 'short',
});

function readPalette(element: Element): Palette {
  const style = getComputedStyle(element);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    bg: token('--bg-base', '#070a0f'),
    primary: token('--text-primary', '#e9edf3'),
    secondary: token('--text-secondary', '#a9b3c0'),
    tertiary: token('--text-tertiary', '#8895a5'),
    accent: token('--accent', '#8cb9f4'),
    borderDefault: token('--border-default', '#293544'),
    borderStrong: token('--border-strong', '#5b6b80'),
    font: token('--font-sans', 'system-ui, sans-serif'),
  };
}

function canUseWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

const EARTH = objectById.get('earth')!;

/** Tells the engine which parts of the view the controls and the open card cover. */
function arrange(engine: SpaceEngine, root: HTMLElement) {
  const box = (element: Element) => element.getBoundingClientRect();
  engine.setPanels([...root.querySelectorAll('[data-panel]')].map(box));
  const card = root.querySelector('[data-card]');
  const header = root.querySelector('[data-header]');
  // On a phone the card spans the width, so the view moves into the room above it.
  const spans = card && box(card).width > root.clientWidth * 0.7;
  const middle = spans && header ? (box(header).bottom + box(card).top) / 2 : root.clientHeight / 2;
  engine.setShift(middle - root.clientHeight / 2);
}

export default function SpaceView({ onReturnToEarth, reducedMotion, leaving }: SpaceViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SpaceEngine | null>(null);

  const [webgl, setWebgl] = useState(canUseWebGL);
  /** Counts restarts after the browser took the graphics context away. */
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [outer, setOuter] = useState(homeOuterFor(EARTH));
  const [focusId, setFocusId] = useState('earth');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inView, setInView] = useState<string[]>([]);
  const [labelled, setLabelled] = useState<string[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [speed, setSpeed] = useState(0);
  const [shownDate, setShownDate] = useState(() => new Date());
  const [sunDistance, setSunDistance] = useState(0);

  const latest = useRef({ reducedMotion, onReturnToEarth, leaving });
  /** Kept, because React runs effects twice in development. */
  const departure = useRef<Departure | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const downAt = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    latest.current = { reducedMotion, onReturnToEarth, leaving };
    engineRef.current?.setReducedMotion(reducedMotion);
  });

  // The engine outlives this component, so coming back is instant. It draws its
  // first frame here, before the page is painted, so there is never an empty one.
  useLayoutEffect(() => {
    const host = stageRef.current;
    const overlay = overlayRef.current;
    const root = rootRef.current;
    if (!host || !overlay || !root) return;
    root.focus({ preventScroll: true }); // so Escape and the arrows work at once
    const onFrame = (info: FrameInfo) => {
      setOuter(info.outer);
      setShownDate(info.date);
      setSelectedId(info.selectedId);
      const ids = [...new Set(info.spots.map((spot) => spot.id))];
      const names = info.spots.filter((spot) => spot.labelled).map((spot) => spot.id);
      setInView((previous) => (previous.join() === ids.join() ? previous : ids));
      setLabelled((previous) => (previous.join() === names.join() ? previous : names));
      const chosen = info.selectedId ? objectById.get(info.selectedId) : undefined;
      const fromSun =
        chosen && (chosen.placement.type === 'kepler' || chosen.id === 'earth')
          ? (engineRef.current?.distanceBetween(chosen.id, 'sun') ?? 0)
          : 0;
      setSunDistance((previous) => (Math.abs(previous - fromSun) > 1e6 ? fromSun : previous));
      setReady(true);
    };
    let engine: SpaceEngine;
    try {
      engine = engineRef.current = stage();
      engine.resize(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      engine.enter({
        host,
        overlay,
        palette: readPalette(root),
        reducedMotion: latest.current.reducedMotion,
        departure: (departure.current ??= handover.take()),
        hooks: {
          onFrame,
          onReturn(landing) {
            handover.land(landing);
            latest.current.onReturnToEarth();
          },
          onLost() {
            strike();
            engineRef.current = departure.current = null;
            setFocusId('earth');
            setSpeed(0);
            // Twice is bad luck. More often than that, this device cannot do it.
            setAttempt((count) => count + 1);
          },
        },
      });
      // The overlay is new each time and takes its size from the engine.
      engine.resize(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      engine.requestRender();
    } catch (error) {
      console.error('Space view could not start WebGL.', error);
      strike();
      // Deferred so the fallback renders after this effect, not during it.
      queueMicrotask(() => setWebgl(false));
      return;
    }
    const observer = new ResizeObserver(() => {
      engine.resize(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      arrange(engine, root);
      engine.requestRender();
    });
    observer.observe(root);

    // On the window, because a wheel or a pinch that began over the map keeps
    // sending its events there after this view has covered it.
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest?.(SCROLLS)) return;
      const near = Math.max(0, Math.min(1, 9.4 - engine.destination));
      const decades = wheelDecades(event, near);
      if (latest.current.leaving) {
        if (!root.contains(event.target as Node)) return;
        event.preventDefault();
        handover.scroll(decades);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      engine.zoomBy(decades);
    };
    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    const spread = () => {
      const [a, b] = [...pointers.current.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const onMove = (event: globalThis.PointerEvent) => {
      const held = pointers.current;
      if (latest.current.leaving) return;
      // A finger that was already down when this view took over from the map.
      if (!held.has(event.pointerId) && event.pointerType !== 'touch') return;
      if (!held.has(event.pointerId)) {
        held.set(event.pointerId, { x: event.clientX, y: event.clientY });
        return;
      }
      const before = spread();
      const last = held.get(event.pointerId)!;
      held.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (held.size === 1) engine.drag(event.clientX - last.x, event.clientY - last.y);
      else if (held.size === 2) {
        const after = spread();
        // Spreading two fingers by 10x zooms in by two decades.
        if (before > 0 && after > 0) engine.zoomBy(-2 * Math.log10(after / before));
      }
    };
    const onEnd = (event: globalThis.PointerEvent) => {
      if (!pointers.current.delete(event.pointerId)) return;
      if (pointers.current.size === 0) engine.release();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      observer.disconnect();
      engine.leave();
      engineRef.current = null;
    };
  }, [attempt]);

  const focus = objectById.get(focusId)!;
  const scale = scaleFor(outer);
  // Labels keep clear of the controls, wherever those are now.
  useEffect(() => {
    if (rootRef.current && engineRef.current) arrange(engineRef.current, rootRef.current);
  }, [scale.id, focusId, listOpen, selectedId]);

  const zoomBy = (decades: number) => engineRef.current?.zoomBy(decades);
  const jumpTo = (value: number) => engineRef.current?.jumpTo(value);
  const goHome = () => {
    if (engineRef.current) engineRef.current.goHome();
    else onReturnToEarth();
  };
  const flyTo = useCallback((id: string) => {
    const object = objectById.get(id);
    if (!object || !isFocusable(object)) return;
    setFocusId(id);
    engineRef.current?.flyTo(id);
  }, []);
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    engineRef.current?.select(id);
  }, []);
  const setTimeSpeed = (days: number) => {
    setSpeed(days);
    engineRef.current?.setSpeed(days);
  };

  // The rest of a drag or pinch is followed on the window, above.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    downAt.current = pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = downAt.current;
    downAt.current = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 6) return;
    const rect = event.currentTarget.getBoundingClientRect();
    select(engineRef.current?.pick(event.clientX - rect.left, event.clientY - rect.top) ?? null);
  };

  const index = scaleIndex(outer);
  const scaleName = index === 0 ? localScaleName(focus) : scale.name;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, select, textarea')) return;
    const engine = engineRef.current;
    if (event.shiftKey && event.key.startsWith('Arrow')) {
      const turn: Record<string, [number, number]> = {
        ArrowLeft: [-10, 0],
        ArrowRight: [10, 0],
        ArrowUp: [0, 6],
        ArrowDown: [0, -6],
      };
      const [dTheta, dPhi] = turn[event.key] ?? [0, 0];
      engine?.turn(dTheta, dPhi);
    } else if (['+', '=', 'ArrowUp'].includes(event.key)) zoomBy(-KEY_STEP);
    else if (['-', '_', 'ArrowDown'].includes(event.key)) zoomBy(KEY_STEP);
    else if (event.key === 'ArrowLeft') engine?.turn(-10, 0);
    else if (event.key === 'ArrowRight') engine?.turn(10, 0);
    // Scale steps read where the zoom is heading, not the last render, so quick repeated
    // presses each move one more scale.
    else if (event.key === 'PageUp') {
      const at = scaleIndex(engine?.destination ?? outer);
      jumpTo(at <= 1 ? homeOuterFor(focus) : SCALES[at - 1]!.home);
    } else if (event.key === 'PageDown') {
      const at = scaleIndex(engine?.destination ?? outer);
      jumpTo(SCALES[Math.min(SCALES.length - 1, at + 1)]!.home);
    } else if (event.key === 'Home') jumpTo(homeOuterFor(focus));
    else if (event.key === 'End') jumpTo(MAX_OUTER - 0.4);
    else if (event.key === 'Escape') {
      if (selectedId) select(null);
      else goHome();
    } else return;
    event.preventDefault();
  };

  const selected = selectedId ? (objectById.get(selectedId) ?? null) : null;
  const labelledNames = labelled.map((id) => objectById.get(id)?.name ?? id).slice(0, 14);
  const ariaLabel = describeView(scaleName, scale.definition, outer, labelledNames);
  const inViewObjects = inView
    .map((id) => objectById.get(id))
    .filter((object): object is SpaceObject => object !== undefined)
    .sort((a, b) => a.distanceM - b.distanceM);

  // Its controls would do nothing, so only the way back is offered.
  if (!webgl || attempt > 2)
    return (
      <SpaceFallback
        onBack={onReturnToEarth}
        message="This device can't draw the 3D space view. WebGL is turned off or not supported in this browser."
      />
    );
  return (
    <div
      ref={rootRef}
      className={styles.root}
      tabIndex={0}
      role="region"
      aria-roledescription="3D space view"
      aria-label="Space view"
      onKeyDown={onKeyDown}
      data-testid="space-view"
      data-scale={scale.id}
      data-outer={outer.toFixed(2)}
      data-focus={focusId}
      data-ready={ready ? 'true' : 'false'}
      data-leaving={leaving || undefined}
      data-reading={selected ? '' : undefined}
    >
      <div
        ref={stageRef}
        className={styles.canvas}
        role="img"
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      />
      <canvas ref={overlayRef} className={styles.overlay} aria-hidden="true" />

      <div className={styles.header} data-panel data-header>
        <h2 className={styles.title}>{scaleName}</h2>
        <p className={styles.definition} aria-live="polite">
          <span className={styles.srOnly}>{scaleName}: </span>
          {scale.definition}
        </p>
        <p className={styles.touchHint}>Drag to turn, pinch to zoom, tap for details.</p>
        <nav aria-label="Scales" className={styles.scales}>
          <ol>
            {SCALES.map((item, position) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.scaleButton}
                  aria-current={item.id === scale.id ? 'true' : undefined}
                  onClick={() => jumpTo(position === 0 ? homeOuterFor(focus) : item.home)}
                >
                  {position === 0 ? localScaleName(focus) : item.name}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </div>

      <div className={styles.toolbar} data-panel>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Zoom in"
          disabled={focusId !== 'earth' && outer <= minOuterFor(focus) + 0.01}
          onClick={() => zoomBy(-KEY_STEP * 2)}
        >
          <Plus aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Zoom out"
          disabled={outer >= MAX_OUTER - 0.01}
          onClick={() => zoomBy(KEY_STEP * 2)}
        >
          <Minus aria-hidden="true" />
        </button>
        <button type="button" className={styles.button} onClick={goHome}>
          <ArrowLeft aria-hidden="true" />
          <span>Back to map</span>
        </button>
      </div>

      <div className={styles.side} data-panel>
        <button
          type="button"
          className={styles.button}
          aria-expanded={listOpen}
          aria-controls="space-object-list"
          onClick={() => setListOpen((open) => !open)}
        >
          <List aria-hidden="true" />
          <span>In view ({inViewObjects.length})</span>
        </button>
        {listOpen && (
          <ul id="space-object-list" className={styles.list} aria-label="Objects in view">
            {inViewObjects.map((object) => (
              <li key={object.id}>
                <button
                  type="button"
                  className={styles.listButton}
                  aria-pressed={object.id === selectedId}
                  onClick={() => {
                    select(object.id);
                    if (window.matchMedia('(max-width: 820px)').matches) setListOpen(false);
                  }}
                >
                  <span>{object.name}</span>
                  <span className={styles.muted}>
                    {formatDistance(object.distanceM, naturalUnit(object.distanceM))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {selected && (
          <DetailCard
            object={selected}
            focused={selected.id === focusId}
            nowFromSun={sunDistance}
            onFly={() => flyTo(selected.id)}
            onClose={() => select(null)}
          />
        )}
      </div>

      <div className={styles.footer}>
        <nav aria-label="Fly to" className={styles.planets} data-panel>
          {PLANET_BAR.map((id) => (
            <button
              key={id}
              type="button"
              className={styles.planetButton}
              aria-pressed={id === focusId}
              onClick={() => flyTo(id)}
            >
              {objectById.get(id)!.name}
            </button>
          ))}
        </nav>
        <div className={styles.timebar} data-panel>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={speed ? 'Pause time' : 'Play time'}
            onClick={() => setTimeSpeed(speed ? 0 : 1)}
          >
            {speed ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
          <label className={styles.speed}>
            <span className={styles.srOnly}>Time speed</span>
            <select value={speed} onChange={(event) => setTimeSpeed(Number(event.target.value))}>
              {SPEEDS.map((option) => (
                <option key={option.label} value={option.days}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <time className={styles.date} dateTime={shownDate.toISOString()}>
            {dateFormat.format(shownDate)}
          </time>
          <button
            type="button"
            className={styles.button}
            onClick={() => engineRef.current?.resetTime()}
          >
            Now
          </button>
        </div>
        <p className={styles.caption} data-panel>
          {CAPTIONS[scale.id]}
        </p>
        <p className={styles.hint}>
          Drag to turn, scroll or pinch to zoom. Click anything for details.
        </p>
      </div>
    </div>
  );
}

function DetailCard({
  object,
  focused,
  nowFromSun,
  onFly,
  onClose,
}: {
  object: SpaceObject;
  focused: boolean;
  nowFromSun: number;
  onFly(): void;
  onClose(): void;
}) {
  const unit = naturalUnit(object.distanceM);
  // Only units that give a readable number for this distance.
  const alsoIn = (['km', 'AU', 'ly'] as const).filter(
    (other) =>
      other !== unit &&
      (other !== 'km' || object.distanceM < 1e15) &&
      (other !== 'AU' || object.distanceM < 1e19) &&
      (other !== 'ly' || object.distanceM > 1e14),
  );
  const from =
    object.from === 'Sun' || object.from === 'Earth' ? `the ${object.from}` : object.from;
  return (
    <section className={styles.card} aria-label={`${object.name} details`} data-card>
      <header className={styles.cardHeader}>
        <h3>{object.name}</h3>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Close details"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      <dl className={styles.facts}>
        <dt>Distance</dt>
        <dd>
          {formatDistance(object.distanceM, unit)} from {from}
        </dd>
        {alsoIn.length > 0 && (
          <>
            <dt>Also</dt>
            <dd>{alsoIn.map((other) => formatDistance(object.distanceM, other)).join(' · ')}</dd>
          </>
        )}
        {nowFromSun > 0 && (
          <>
            <dt>On this date</dt>
            <dd>{formatDistance(nowFromSun, 'AU')} from the Sun</dd>
          </>
        )}
        {object.radiusKm !== undefined && (
          <>
            <dt>Radius</dt>
            <dd>{formatDistance(object.radiusKm * 1_000, 'km')}</dd>
          </>
        )}
        {object.measure !== 'comoving' && (
          <>
            <dt>Light time</dt>
            <dd>{formatLightTime(object.distanceM)}</dd>
          </>
        )}
        <dt>Measure</dt>
        <dd>{MEASURE_TEXT[object.measure]}</dd>
      </dl>
      <p className={styles.note}>{object.note}</p>
      <p className={styles.source}>
        <span className={styles.muted}>Source: </span>
        {object.source}
      </p>
      {isFocusable(object) && !focused && (
        <button type="button" className={styles.button} onClick={onFly}>
          Fly to {object.name}
        </button>
      )}
    </section>
  );
}
