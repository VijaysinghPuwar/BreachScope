import { TriangleAlert } from 'lucide-react';
import type { LiveSource } from '../data/live';
import { utc } from '../data/events';
import type { LiveError } from '../lib/api';
import { relativeTime, sourceState } from '../lib/live';
import { Button, PopoverPanel } from './ui';

export interface FeedStatusProps {
  sources: LiveSource[];
  now: number;
  /** When the API last answered. Not the same as how old the data is. */
  updatedAt: number | null;
  error: LiveError | null;
  attempt: number;
  retry(): void;
  sample: boolean;
}

/** The feed that answered most recently. */
function newestUpdate(sources: LiveSource[]): LiveSource | null {
  return sources.reduce<LiveSource | null>(
    (best, source) =>
      source.last_success &&
      (!best || Date.parse(source.last_success) > Date.parse(best.last_success!))
        ? source
        : best,
    null,
  );
}

const utcTime = (time: number) => `${utc(new Date(time).toISOString()).slice(11)} UTC`;

export function FeedStatus({
  sources,
  now,
  updatedAt,
  error,
  attempt,
  retry,
  sample,
  compact,
}: FeedStatusProps & { compact: boolean }) {
  const newest = newestUpdate(sources);
  const active = sources.filter((source) => !source.disabled);
  const problems = active.filter((source) => ['Error', 'Stale'].includes(sourceState(source, now)));
  const age = newest ? relativeTime(newest.last_success!, now) : '';
  const [state, label, more] = sample
    ? ['warn', 'Sample data', '']
    : error
      ? ['warn', updatedAt === null ? 'Not connected' : 'Reconnecting', '']
      : updatedAt === null
        ? ['idle', 'Connecting', '']
        : problems.length
          ? ['warn', 'Live', `${problems.length} ${problems.length === 1 ? 'feed' : 'feeds'} down`]
          : ['ok', 'Live', age && `updated ${age}`];
  return (
    <PopoverPanel
      label="Feed status"
      className="status-panel"
      trigger={
        <Button variant="ghost" className="feed-status" data-state-kind={state}>
          {state === 'warn' ? (
            <TriangleAlert aria-hidden="true" />
          ) : (
            <span className="status-dot" />
          )}
          <span>{label}</span>
          {more && <span className={compact ? 'sr-only' : 'feed-status-more'}>{more}</span>}
        </Button>
      }
    >
      <dl className="status-facts">
        <div>
          <dt>Last contact</dt>
          <dd>
            {updatedAt === null
              ? 'None yet'
              : `${relativeTime(updatedAt, now)}, ${utcTime(updatedAt)}`}
          </dd>
        </div>
        <div>
          <dt>Last feed update</dt>
          <dd>{newest ? `${newest.name}, ${age}` : 'None yet'}</dd>
        </div>
        <div>
          <dt>Feeds</dt>
          <dd>
            {active.length
              ? `${active.length - problems.length} of ${active.length} healthy`
              : 'Not known yet'}
          </dd>
        </div>
      </dl>
      {problems.length > 0 && (
        <ul className="status-problems">
          {problems.map((source) => (
            <li key={source.name}>
              {/* Error text from the API already names the feed. */}
              {source.last_error ||
                `${source.name} last updated ${relativeTime(source.last_success!, now)}`}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="status-problems">
          <p>
            {error.message}. Attempt {attempt}, request {error.requestId}.
          </p>
          <Button onClick={retry}>Retry now</Button>
        </div>
      )}
      <a className="popover-footer" href="/status">
        All feeds
      </a>
    </PopoverPanel>
  );
}
