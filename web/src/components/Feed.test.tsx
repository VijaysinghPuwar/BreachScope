import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveResponse } from '../data/live';
import { Feed } from './Feed';

const now = Date.parse(fixture.generated_at);
const base = toObservation((fixture as LiveResponse).events[0]!);
const events = Array.from({ length: 400 }, (_, i) => ({
  ...base,
  event_uid: `e${i}`,
  src: `198.51.100.${i}`,
}));
const feed = (props: Partial<ComponentProps<typeof Feed>> = {}) => (
  <Feed
    events={events}
    sort="Newest"
    onSort={() => {}}
    selected={null}
    onSelect={() => {}}
    clearFilters={() => {}}
    loading={false}
    noRecords={false}
    failed={false}
    sample={false}
    paused={false}
    onPause={() => {}}
    queued={0}
    newIds={new Set()}
    now={now}
    {...props}
  />
);
const rows = () => document.querySelectorAll<HTMLElement>('.feed-row');

describe('Feed', () => {
  it('loads a page at a time and carries the keyboard into the next one', () => {
    render(feed());
    expect(rows()).toHaveLength(150);
    rows()[149]!.focus();
    fireEvent.keyDown(rows()[149]!, { key: 'ArrowDown' });
    expect(rows()).toHaveLength(300);
    expect(rows()[150]).toHaveFocus();
    fireEvent.keyDown(rows()[150]!, { key: 'Home' });
    expect(rows()[0]).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /^Show 100 more of 100/ }));
    expect(rows()).toHaveLength(400);
    expect(screen.queryByRole('button', { name: /more of/ })).toBeNull();
  });
  it('shows the open record even when it is far down the list', () => {
    render(feed({ selected: 'e310' }));
    expect(document.querySelector('[data-uid="e310"]')).toHaveAttribute('aria-pressed', 'true');
  });
  it('renders only what the closed sheet on a phone can show', () => {
    render(feed({ mini: true, selected: 'e310' }));
    expect(rows()).toHaveLength(2);
  });
  it('tells loading, failure and no match apart', () => {
    const clearFilters = vi.fn();
    const { rerender } = render(feed({ events: [], loading: true }));
    expect(screen.getByRole('status', { name: 'Loading records' })).toBeInTheDocument();
    rerender(feed({ events: [], failed: true }));
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No records match/)).toBeNull();
    // Nothing from any feed is not the fault of a filter.
    rerender(feed({ events: [], noRecords: true }));
    expect(screen.getByText(/No feed has sent any records yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    rerender(feed({ events: [], clearFilters }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(clearFilters).toHaveBeenCalled();
  });
});
