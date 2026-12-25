import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { severityLabels, utc, type Observation, type Severity } from '../data/events';
import { subject } from '../lib/describe';
import { day, histogram, minute, type Bin } from '../lib/live';
import { useReducedMotion } from '../lib/useViewport';
import type { Pick } from '../map/types';
import { Button, SeverityGlyph } from './ui';

/** Replayed time per second of real time. */
const SPEEDS = [
  { label: '1 min per second', rate: minute },
  { label: '10 min per second', rate: 10 * minute },
  { label: '30 min per second', rate: 30 * minute },
  { label: '1 hour per second', rate: 60 * minute },
];
const STEP = 15 * minute;
/** The map and feed follow the playhead this often; the playhead itself moves every frame. */
const REPORT_MS = 100;
/** After a stall, such as a hidden tab, carry on from here instead of jumping ahead. */
const MAX_FRAME_MS = 250;

const clock = (time: number) => utc(new Date(time).toISOString()).slice(11, 16);
const stamp = (time: number) => `${utc(new Date(time).toISOString()).slice(0, 16)} UTC`;

const Plot = memo(function Plot({ bins, onPick }: { bins: Bin[]; onPick(pick: Pick): void }) {
  const totals = bins.map((bin) => bin.counts.reduce((a, b) => a + b, 0));
  const highest = Math.max(1, ...totals);
  const total = totals.reduce((a, b) => a + b, 0);
  return (
    <>
      <svg
        viewBox="0 0 1152 52"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${total.toLocaleString('en-US')} records in 24 hours, in 15-minute steps`}
      >
        {bins.map(({ counts, time }, index) => {
          let y = 52;
          return totals[index] ? (
            <g key={time}>
              <title>
                {`${clock(time)} to ${clock(time + STEP)} UTC: ${counts
                  .map((count, level) => (count ? `${count} ${severityLabels[level]}` : ''))
                  .filter(Boolean)
                  .join(', ')}`}
              </title>
              {counts.map((count, level) => {
                if (!count) return null;
                // One record next to a hundred would be thinner than a pixel.
                const height = Math.max(2, (count / highest) * 44);
                y -= height;
                return (
                  <rect
                    key={level}
                    x={index * 12}
                    y={y}
                    width="9"
                    height={height}
                    fill={`var(--sev-${level})`}
                  />
                );
              })}
            </g>
          ) : null;
        })}
      </svg>
      <div className="timeline-ticks">
        {bins.map(({ reports, time }, index) => {
          if (!reports.length) return null;
          const name =
            reports.length === 1
              ? subject(reports[0]!).title
              : `${reports.length} CVEs and breaches`;
          return (
            <button
              key={time}
              type="button"
              className="timeline-tick"
              style={{ left: `${((index + 0.5) / bins.length) * 100}%` }}
              title={`${name}, ${clock(time)} UTC`}
              aria-label={`${name}, ${clock(time)} UTC`}
              onClick={(event: MouseEvent) => {
                const { left, top } = event.currentTarget.getBoundingClientRect();
                onPick({ events: reports, x: left, y: top });
              }}
            />
          );
        })}
      </div>
    </>
  );
});

function Axis({ end }: { end: number }) {
  return (
    <div className="timeline-axis mono" aria-hidden="true">
      {[0, 0.25, 0.5, 0.75, 1].map((part) => (
        <span key={part}>
          {clock(end - day + part * day)}
          {part === 1 && ' UTC'}
        </span>
      ))}
    </div>
  );
}

const SeverityKey = () => (
  <div className="timeline-key" aria-hidden="true">
    {([0, 1, 2, 3, 4] as Severity[]).map((level) => (
      <SeverityGlyph key={level} level={level} />
    ))}
  </div>
);

function Replay({
  events,
  end,
  mobile,
  onExit,
  onPlayhead,
  onPick,
}: {
  events: Observation[];
  end: number;
  mobile: boolean;
  onExit(): void;
  onPlayhead(time: number): void;
  onPick(pick: Pick): void;
}) {
  const start = end - day;
  const reducedMotion = useReducedMotion();
  const bins = useMemo(() => histogram(events, end), [events, end]);
  const [time, setTime] = useState(start);
  const [playing, setPlaying] = useState(!reducedMotion);
  const [rate, setRate] = useState(SPEEDS[2]!.rate);
  const position = useRef(start);

  const moveTo = useCallback(
    (next: number) => {
      position.current = Math.max(start, Math.min(end, next));
      setTime(position.current);
      onPlayhead(position.current);
    },
    [start, end, onPlayhead],
  );
  useEffect(() => onPlayhead(position.current), [onPlayhead]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = 0;
    let reported = 0;
    const tick = (now: number) => {
      if (last) {
        const elapsed = Math.min(MAX_FRAME_MS, now - last);
        position.current = Math.min(end, position.current + (elapsed / 1000) * rate);
        setTime(position.current);
        const done = position.current === end;
        if (done || now - reported >= REPORT_MS) {
          reported = now;
          onPlayhead(position.current);
        }
        if (done) return setPlaying(false);
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, rate, end, onPlayhead]);

  const step = (amount: number) => {
    setPlaying(false);
    moveTo(position.current + amount);
  };
  const minutes = Math.round((time - start) / minute);
  return (
    <section className={'timeline timeline-replay'} aria-label="Replay of the last 24 hours">
      <div className="timeline-heading">
        <strong>Replay</strong>
        <span className="mono" data-testid="replay-time">
          {stamp(time)}
        </span>
        {!mobile && <SeverityKey />}
        <Button variant="ghost" onClick={onExit}>
          Back to live
        </Button>
      </div>
      <div className="replay-controls">
        <Button
          iconOnly
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          onClick={() => {
            // Playing from the end starts over.
            if (!playing && position.current >= end) moveTo(start);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </Button>
        <Button iconOnly aria-label="Back 15 minutes" onClick={() => step(-STEP)}>
          <SkipBack aria-hidden="true" />
        </Button>
        <Button iconOnly aria-label="Forward 15 minutes" onClick={() => step(STEP)}>
          <SkipForward aria-hidden="true" />
        </Button>
        <label>
          <span className="sr-only">Replay speed</span>
          <select value={rate} onChange={(event) => setRate(Number(event.target.value))}>
            {SPEEDS.map((speed) => (
              <option key={speed.rate} value={speed.rate}>
                {speed.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="timeline-track">
        {!mobile && (
          <div className="timeline-plot">
            <Plot bins={bins} onPick={onPick} />
            <span
              className="timeline-now"
              style={{ left: `${((time - start) / day) * 100}%` }}
              aria-hidden="true"
            />
          </div>
        )}
        <input
          className="playhead"
          type="range"
          min="0"
          max={day / minute}
          value={minutes}
          aria-label="Replay position"
          aria-valuetext={stamp(time)}
          onChange={(event) => {
            setPlaying(false);
            moveTo(start + Number(event.target.value) * minute);
          }}
          onKeyDown={(event) => {
            const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[
              event.key
            ];
            if (!direction) return;
            event.preventDefault();
            step(direction * (event.shiftKey ? 4 * STEP : STEP));
          }}
        />
        <Axis end={end} />
      </div>
    </section>
  );
}

export function TimelineBar({
  events,
  now,
  sample,
  open,
  onOpen,
  replay,
  mobile,
  onReplay,
  onPlayhead,
  onPick,
}: {
  events: Observation[];
  now: number;
  sample: boolean;
  open: boolean;
  onOpen(value: boolean): void;
  replay: boolean;
  mobile: boolean;
  onReplay(value: boolean): void;
  onPlayhead(value: number): void;
  onPick(pick: Pick): void;
}) {
  // Replay looks at one fixed day. If its window followed the clock, the bars
  // would slide under the playhead while it played.
  const [end, setEnd] = useState<number | null>(null);
  if (replay && end === null) setEnd(now);
  if (!replay && end !== null) setEnd(null);
  // Bars move once a minute, so the clock's other ticks need no new bins.
  const upTo = Math.floor(now / minute) * minute + minute;
  const bins = useMemo(
    () => (open && !replay && !mobile ? histogram(events, upTo) : []),
    [events, upTo, open, replay, mobile],
  );
  if (replay && end !== null)
    return (
      <Replay
        events={events}
        end={end}
        mobile={mobile}
        onExit={() => onReplay(false)}
        onPlayhead={onPlayhead}
        onPick={onPick}
      />
    );
  if (mobile) return null;
  if (!open)
    return (
      <div className="timeline-toggle" data-tour="timeline">
        <Button variant="ghost" onClick={() => onOpen(true)}>
          <ChevronUp aria-hidden="true" />
          Show timeline
        </Button>
      </div>
    );
  return (
    <section className="timeline" aria-label="Last 24 hours" data-tour="timeline">
      <div className="timeline-heading">
        <strong>Last 24 hours</strong>
        {sample && <span className="caption text-tertiary">Sample data</span>}
        <SeverityKey />
        <Button variant="ghost" onClick={() => onReplay(true)}>
          <Play aria-hidden="true" />
          Replay
        </Button>
        <Button variant="ghost" onClick={() => onOpen(false)}>
          <ChevronDown aria-hidden="true" />
          Hide timeline
        </Button>
      </div>
      <div className="timeline-track">
        <div className="timeline-plot">
          <Plot bins={bins} onPick={onPick} />
        </div>
        <Axis end={upTo} />
      </div>
    </section>
  );
}
