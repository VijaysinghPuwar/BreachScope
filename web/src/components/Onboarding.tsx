import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from './ui';

export type GuideState = 'hint' | 'tour' | null;

/** The first visit: one sentence, out of the way of the map. */
export function Hint({ onTour, onSkip }: { onTour(): void; onSkip(): void }) {
  return (
    <section className="notice hint" aria-label="Getting started">
      <p>Select a point to see its source and time.</p>
      <div className="row-actions">
        <Button variant="primary" onClick={onTour}>
          Tour
        </Button>
        <Button variant="ghost" onClick={onSkip}>
          Skip
        </Button>
      </div>
    </section>
  );
}

/**
 * The tour points at the real controls. Each carries a `data-tour` attribute;
 * a step whose control is not on screen at this size is left out, so one list
 * works on desktop, tablet and phone.
 */
const steps = [
  {
    target: 'map',
    title: 'The map',
    body: 'Each dot is an address that a public feed reported, placed at its city. Colour and size show severity. Select one to open its record.',
  },
  {
    target: 'feed',
    title: 'The feed',
    body: 'The same records as a list, plus exploited CVEs and breaches, which have no place on a map.',
  },
  {
    target: 'filters',
    title: 'Data types',
    body: 'Show or hide each kind of record.',
  },
  {
    target: 'search',
    title: 'Search',
    body: 'Find an IP, ASN, CVE, country, organisation or malware family.',
  },
  {
    target: 'timeline',
    title: 'The last 24 hours',
    body: 'See when records were reported, or replay the day.',
  },
  {
    target: 'guide',
    title: 'That is all',
    body: 'Open this guide again from here. Reports lists CVEs and breaches, and Status shows each feed.',
  },
];

const CARD_W = 320;
const GAP = 12;
const MARGIN = 16;

function findTarget(name: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

export function Tour({ onDone }: { onDone(): void }) {
  // Fixed at the start so the step count does not change mid-tour.
  const [available] = useState(() => steps.filter((step) => findTarget(step.target)));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [cardH, setCardH] = useState(200);
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = available[index];

  // The target is measured when something could have moved it: the window, the
  // target itself, a click that opens a panel, or that panel finishing its slide.
  useLayoutEffect(() => {
    if (!step) return;
    let frame = 0;
    const measure = () => {
      setRect(findTarget(step.target)?.getBoundingClientRect() ?? null);
      setSize({ w: window.innerWidth, h: window.innerHeight });
      setCardH(card.current?.offsetHeight ?? 200);
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(soon);
    const target = findTarget(step.target);
    if (target) observer.observe(target);
    window.addEventListener('resize', soon);
    document.addEventListener('click', soon);
    document.addEventListener('transitionend', soon);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('click', soon);
      document.removeEventListener('transitionend', soon);
    };
  }, [step]);
  // Afterwards focus returns to what had it, or to the button that opens this again.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      const kept = opener?.isConnected && opener !== document.body ? opener : null;
      const back = kept ?? findTarget('guide') ?? document.getElementById('main');
      back?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => heading.current?.focus(), [index]);

  if (!step) return null;
  const last = index === available.length - 1;
  const next = () => (last ? onDone() : setIndex(index + 1));
  const width = Math.min(CARD_W, size.w - 2 * MARGIN);
  // Outlining a target that fills most of the screen (the map) says nothing.
  const big = !rect || rect.width * rect.height > size.w * size.h * 0.4;
  let top: number;
  let left: number;
  if (big || !rect) {
    // Low on the screen, so the dots it describes stay visible above it.
    top = size.h - cardH - 96;
    left = (size.w - width) / 2;
  } else {
    const below = rect.bottom + GAP;
    const above = rect.top - GAP - cardH;
    top = below + cardH <= size.h - MARGIN ? below : above >= MARGIN ? above : MARGIN;
    left = rect.left + rect.width / 2 - width / 2;
  }
  left = Math.max(MARGIN, Math.min(left, size.w - width - MARGIN));
  top = Math.max(MARGIN, Math.min(top, size.h - cardH - MARGIN));
  return (
    <>
      {rect && !big && (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        style={{ top, left, width }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onDone();
          else if (event.key === 'ArrowRight') next();
          else if (event.key === 'ArrowLeft' && index > 0) setIndex(index - 1);
          else return;
          event.preventDefault();
        }}
      >
        <div className="tour-head">
          <span className="caption text-tertiary mono">
            {index + 1} of {available.length}
          </span>
          <Button variant="ghost" iconOnly aria-label="End tour" onClick={onDone}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <h2 id="tour-title" ref={heading} tabIndex={-1}>
          {step.title}
        </h2>
        <p id="tour-body">{step.body}</p>
        <div className="tour-actions">
          {index > 0 && (
            <Button variant="ghost" onClick={() => setIndex(index - 1)}>
              Back
            </Button>
          )}
          <Button variant="primary" onClick={next}>
            {last ? 'Done' : 'Next'}
          </Button>
        </div>
      </div>
    </>
  );
}
