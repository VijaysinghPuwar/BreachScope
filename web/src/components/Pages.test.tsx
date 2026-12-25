import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveResponse } from '../data/live';
import { LiveError } from '../lib/api';
import { Pages } from './Pages';

const feed = fixture as LiveResponse;
const now = Date.parse(feed.generated_at);
const breach = (name: string, confidence?: number) =>
  toObservation({
    ...feed.events[0]!,
    event_uid: name,
    source: 'Have I Been Pwned',
    data_class: 'breach_report',
    src_ip: undefined,
    geo_method: 'none',
    confidence,
    attrs: { organisation: name, records: 1200 },
  });
const show = (props: Partial<ComponentProps<typeof Pages>>) =>
  render(
    <Pages
      path="/reports"
      events={feed.events.map(toObservation)}
      sources={feed.sources}
      now={now}
      loaded
      error={null}
      retry={() => {}}
      {...props}
    />,
  );
const hibp = {
  ...feed.sources[0]!,
  name: 'Have I Been Pwned',
  data_class: 'breach_report' as const,
};
const breaches = () => fireEvent.click(screen.getByRole('radio', { name: 'Breaches' }));

describe('Reports', () => {
  it('never shows a failed load as an empty report', () => {
    const retry = vi.fn();
    show({ events: [], sources: [], loaded: false, error: new LiveError('req-9', 'x'), retry });
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.getByRole('alert')).toHaveTextContent('req-9');
    expect(screen.queryByText(/has no records/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalled();
  });
  it('says so when the feed answered and had nothing', () => {
    show({ sources: [hibp] });
    breaches();
    expect(screen.getByText(/Have I Been Pwned has no records/)).toBeInTheDocument();
  });
  it('does not call a feed empty while it is still loading', () => {
    show({ sources: [{ ...hibp, last_success: undefined, last_error: '' }] });
    breaches();
    expect(screen.getByText('Have I Been Pwned is still loading.')).toBeInTheDocument();
    expect(screen.queryByText(/has no records/)).toBeNull();
  });
  it('says so when only this feed failed', () => {
    show({ sources: [{ ...hibp, last_success: undefined, last_error: 'returned 503' }] });
    breaches();
    expect(screen.getByText(/did not answer the last time/)).toHaveTextContent('returned 503');
    expect(screen.queryByText(/has no records/)).toBeNull();
  });
  it('labels every breach verified or unverified', () => {
    show({ events: [breach('Checked', 100), breach('Unchecked', 50)] });
    breaches();
    const row = (name: string) => screen.getByRole('cell', { name }).closest('tr')!;
    expect(within(row('Checked')).getByText('Verified')).toBeInTheDocument();
    expect(within(row('Unchecked')).getByText('Unverified')).toBeInTheDocument();
  });
  it('names every field, for phones that hide the header row', () => {
    show({});
    const [header, first] = screen.getAllByRole('row');
    const names = within(header!)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    const cells = [...first!.querySelectorAll('td')].map((cell) => cell.dataset.label);
    expect(cells).toEqual(names);
  });
});

describe('Status', () => {
  it('counts a switched-off feed as off, not as failing', () => {
    const [first, second, ...rest] = feed.sources.map((source) => ({
      ...source,
      last_error: '',
      last_success: feed.generated_at,
    }));
    show({
      path: '/status',
      sources: [
        { ...first!, last_success: undefined, disabled: 'Needs a key' },
        { ...second!, last_error: 'returned 503' },
        ...rest,
      ],
    });
    const enabled = feed.sources.length - 1;
    expect(screen.getByText(/feeds healthy/)).toHaveTextContent(
      `${enabled - 1} of ${enabled} feeds healthy, 1 off`,
    );
    expect(screen.getByRole('row', { name: new RegExp(first!.name) })).toHaveTextContent(
      /Off.*Needs a key/,
    );
    expect(screen.getByRole('row', { name: new RegExp(second!.name) })).toHaveTextContent(
      /Error.*returned 503/,
    );
  });
});
