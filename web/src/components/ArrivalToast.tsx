import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { eventTime, type Observation } from '../data/events';
import { subject } from '../lib/describe';
import { relativeTime } from '../lib/live';
import { SeverityGlyph } from './ui';

const SHOW_MS = 7000;

/**
 * Names the most important record that a poll just brought in. Nothing is
 * announced on first load: records that were already there are not news.
 */
export function ArrivalToast({
  events,
  newIds,
  now,
  enabled,
  onSelect,
}: {
  events: Observation[];
  newIds: ReadonlySet<string>;
  now: number;
  enabled: boolean;
  onSelect(event: Observation): void;
}) {
  const [current, setCurrent] = useState<{ event: Observation; more: number } | null>(null);
  const [held, setHeld] = useState(false);
  // The poll already considered, so changing a filter does not announce it again.
  const [seen, setSeen] = useState(newIds);
  if (seen !== newIds) {
    setSeen(newIds);
    const arrivals = enabled ? events.filter((event) => newIds.has(event.event_uid)) : [];
    // A breach outranks anything else in the same poll. Otherwise the most severe.
    const lead =
      arrivals.find((event) => event.data_class === 'BRCH') ??
      arrivals.reduce<Observation | null>(
        (best, event) => (!best || event.severity > best.severity ? event : best),
        null,
      );
    if (lead) setCurrent({ event: lead, more: arrivals.length - 1 });
  }
  useEffect(() => {
    if (!current || held) return;
    const timer = setTimeout(() => setCurrent(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [current, held]);

  // A removed element never reports that the pointer left it.
  const dismiss = () => {
    setCurrent(null);
    setHeld(false);
  };
  if (!enabled || !current) return null;
  const { event, more } = current;
  return (
    <div
      className="arrival-toast"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <button
        type="button"
        className="arrival-body"
        onClick={() => {
          onSelect(event);
          dismiss();
        }}
      >
        <span className="arrival-title">
          <SeverityGlyph level={event.severity} compact />
          {event.data_class === 'BRCH' ? 'New breach listed' : `New: ${event.category}`}
        </span>
        <span className="arrival-subject">{subject(event).title}</span>
        <span className="arrival-meta">
          {event.source} · {relativeTime(eventTime(event), now)}
          {more > 0 && ` · ${more} more`}
        </span>
      </button>
      <button type="button" className="arrival-close" aria-label="Dismiss" onClick={dismiss}>
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
