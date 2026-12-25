import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { PanelLeftClose, Pause, Play, Rows3 } from 'lucide-react';
import { eventTime, utc, type Observation } from '../data/events';
import { subject } from '../lib/describe';
import { metrics, relativeTime } from '../lib/live';
import { Button, EmptyState, SeverityGlyph, Skeleton } from './ui';

// Rendering thousands of rows makes every update slow; the newest page is
// what people read, and the rest is one click away.
const PAGE = 150;
/** What the closed sheet on a phone has room for. */
const PEEK = 2;

export type Sort = 'Newest' | 'Severity';

// Takes the finished age text rather than the clock, so a tick re-renders only
// the rows whose text changed.
const FeedRow = memo(function FeedRow({
  event,
  selected,
  isNew,
  age,
  onSelect,
}: {
  event: Observation;
  selected: boolean;
  isNew: boolean;
  age: string;
  onSelect(event: Observation): void;
}) {
  const { title, detail, code } = subject(event);
  return (
    <button
      type="button"
      className={`feed-row ${selected ? 'selected' : ''} ${isNew ? 'is-new' : ''}`}
      data-uid={event.event_uid}
      aria-pressed={selected}
      onClick={() => onSelect(event)}
    >
      <SeverityGlyph level={event.severity} compact />
      <span className={`feed-title ${code ? 'mono' : ''}`} title={title}>
        {title}
      </span>
      <time dateTime={eventTime(event)} title={`${utc(eventTime(event))} UTC`}>
        {age}
      </time>
      <span className="feed-detail" title={detail}>
        {detail}
      </span>
      <span className="feed-source">{event.source}</span>
    </button>
  );
});

export function Feed({
  events,
  sort,
  onSort,
  selected,
  onSelect,
  onCollapse,
  clearFilters,
  loading,
  noRecords,
  failed,
  sample,
  paused,
  onPause,
  queued,
  mini = false,
  newIds,
  now,
}: {
  /** Already filtered and in display order. */
  events: Observation[];
  sort: Sort;
  onSort(value: Sort): void;
  selected: string | null;
  onSelect(event: Observation): void;
  onCollapse?(): void;
  clearFilters(): void;
  loading: boolean;
  /** Nothing has arrived from any feed, so no filter is to blame. */
  noRecords: boolean;
  failed: boolean;
  sample: boolean;
  paused: boolean;
  onPause(): void;
  queued: number;
  mini?: boolean;
  newIds: ReadonlySet<string>;
  now: number;
}) {
  const [compact, setCompact] = useState(false);
  const [pages, setPages] = useState(1);
  const list = useRef<HTMLUListElement>(null);
  // Set when the arrow keys run off the end, to focus the first row of the page that loads.
  const focusAt = useRef<number | null>(null);
  const totals = useMemo(() => metrics(events, now), [events, now]);

  // J and K can walk past the rows on screen, so the open record's page is always loaded.
  const at = useMemo(
    () => (selected ? events.findIndex((event) => event.event_uid === selected) : -1),
    [events, selected],
  );
  const limit = mini ? PEEK : PAGE * Math.max(pages, Math.ceil((at + 1) / PAGE));
  const rows = events.slice(0, limit);
  const rest = events.length - rows.length;

  useEffect(() => {
    if (focusAt.current === null) return;
    list.current?.querySelectorAll<HTMLElement>('.feed-row')[focusAt.current]?.focus();
    focusAt.current = null;
  }, [limit]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('.feed-row') ?? [])];
    const current = buttons.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown' && current === buttons.length - 1 && rest > 0) {
      focusAt.current = current + 1;
      setPages(Math.floor(limit / PAGE) + 1);
      return;
    }
    const next = { Home: 0, End: buttons.length - 1, ArrowUp: current - 1, ArrowDown: current + 1 }[
      event.key
    ]!;
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  };

  return (
    <div className={`feed ${compact ? 'feed-compact' : ''}`}>
      {!mini && (
        <>
          <div className="feed-heading">
            <h2>Feed</h2>
            <span className="caption text-secondary">
              {events.length.toLocaleString('en-US')} records{sample ? ' · Sample data' : ''}
            </span>
            <Button
              variant="ghost"
              iconOnly
              aria-label={paused ? 'Resume feed' : 'Pause feed'}
              aria-pressed={paused}
              onClick={onPause}
            >
              {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </Button>
            {onCollapse && (
              <Button variant="ghost" iconOnly aria-label="Collapse feed" onClick={onCollapse}>
                <PanelLeftClose aria-hidden="true" />
              </Button>
            )}
          </div>
          <dl className="feed-totals">
            {totals.map(({ label, value, window }) => (
              <div key={label}>
                <dt>
                  {label}
                  {window && <span className="text-tertiary"> {window}</span>}
                </dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="feed-toolbar">
            <label>
              <span className="sr-only">Sort records</span>
              <select value={sort} onChange={(event) => onSort(event.target.value as Sort)}>
                <option value="Newest">Newest first</option>
                <option value="Severity">Most severe first</option>
              </select>
            </label>
            <Button
              variant="ghost"
              iconOnly
              aria-label="Compact rows"
              aria-pressed={compact}
              onClick={() => setCompact(!compact)}
            >
              <Rows3 aria-hidden="true" />
            </Button>
          </div>
          {paused && (
            <Button className="resume-feed" onClick={onPause}>
              {queued
                ? `Paused · ${queued.toLocaleString('en-US')} new · Resume`
                : 'Paused · Resume'}
            </Button>
          )}
        </>
      )}
      {loading ? (
        <div className="feed-loading" role="status" aria-label="Loading records">
          {Array.from({ length: mini ? PEEK : 8 }, (_, i) => (
            <Skeleton key={i} />
          ))}
        </div>
      ) : events.length === 0 ? (
        failed ? (
          <p className="feed-note text-secondary">
            The feed could not be loaded. Retrying automatically.
          </p>
        ) : noRecords ? (
          <p className="feed-note text-secondary">
            No feed has sent any records yet. <a href="/status">See each feed</a>
          </p>
        ) : mini ? (
          <p className="feed-note text-secondary">No records match these filters.</p>
        ) : (
          <EmptyState action={<Button onClick={clearFilters}>Clear filters</Button>}>
            No records match these filters.
          </EmptyState>
        )
      ) : (
        <div className="feed-scroll">
          <ul ref={list} aria-label="Records" onKeyDown={onKeyDown}>
            {rows.map((event) => (
              <li key={event.event_uid}>
                <FeedRow
                  event={event}
                  selected={selected === event.event_uid}
                  isNew={newIds.has(event.event_uid)}
                  age={relativeTime(eventTime(event), now)}
                  onSelect={onSelect}
                />
              </li>
            ))}
          </ul>
          {!mini && rest > 0 && (
            <Button
              variant="ghost"
              className="feed-more"
              onClick={() => setPages(Math.floor(limit / PAGE) + 1)}
            >
              Show {Math.min(PAGE, rest).toLocaleString('en-US')} more of{' '}
              {rest.toLocaleString('en-US')}
            </Button>
          )}
        </div>
      )}
      {!mini && onCollapse && (
        <p className="feed-footer caption text-tertiary">
          <kbd>J</kbd> <kbd>K</kbd> next, previous
        </p>
      )}
    </div>
  );
}
