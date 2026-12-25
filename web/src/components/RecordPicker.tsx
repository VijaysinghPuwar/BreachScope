import { useMemo } from 'react';
import * as Popover from '@radix-ui/react-popover';
import type { Observation } from '../data/events';
import { eventTime } from '../data/events';
import { subject } from '../lib/describe';
import { relativeTime } from '../lib/live';
import { useReturnFocus } from '../lib/useReturnFocus';
import type { Pick } from '../map/types';
import { SeverityGlyph } from './ui';

const LIMIT = 50;

/**
 * Many addresses share one city, so a click often lands on several records.
 * Listing them is the only way to reach the ones underneath.
 */
export function RecordPicker({
  pick,
  now,
  onSelect,
  onClose,
}: {
  pick: Pick;
  now: number;
  onSelect(event: Observation): void;
  onClose(): void;
}) {
  const anchor = useMemo(
    () => ({ current: { getBoundingClientRect: () => new DOMRect(pick.x, pick.y, 0, 0) } }),
    [pick],
  );
  const returnFocus = useReturnFocus();
  const shown = pick.events.slice(0, LIMIT);
  return (
    <Popover.Root open onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Portal>
        <Popover.Content
          {...returnFocus}
          className="popover picker"
          aria-label={`${pick.events.length} records here`}
          side="right"
          align="start"
          sideOffset={12}
          collisionPadding={12}
        >
          <h2 className="label">{pick.events.length} records here</h2>
          <ul>
            {shown.map((event) => {
              const { title, code } = subject(event);
              return (
                <li key={event.event_uid}>
                  <button type="button" onClick={() => onSelect(event)}>
                    <SeverityGlyph level={event.severity} compact />
                    <span className={`picker-title ${code ? 'mono' : ''}`}>{title}</span>
                    <span className="picker-meta">
                      {event.source} · {relativeTime(eventTime(event), now)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {pick.events.length > LIMIT && (
            <p className="caption text-tertiary">
              The newest {LIMIT} are listed. Zoom in or filter to reach the rest.
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
