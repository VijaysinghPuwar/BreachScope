import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveEvent, type LiveResponse } from '../data/live';
import { EventPanel } from './EventPanel';

const template = (fixture as LiveResponse).events[0]!;
const show = (extra: Partial<LiveEvent> = {}, props = {}) =>
  render(
    <EventPanel
      event={toObservation({ ...template, ...extra })}
      onClose={() => {}}
      takeFocus={false}
      sample={false}
      now={Date.parse(fixture.generated_at)}
      {...props}
    />,
  );
const clipboard = (writeText: () => Promise<void>) =>
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(writeText) } });
const press = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name })));

describe('record panel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leads with the identity and links to the provider, never to the indicator', () => {
    show();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('192.0.2.1');
    expect(screen.getByRole('link', { name: 'Open at URLhaus' })).toHaveAttribute(
      'href',
      'https://urlhaus.abuse.ch/url/1000/',
    );
    // The reported URL is shown, defanged, and is not a link.
    expect(screen.getByText('hxxp://malware.example/payload').closest('a')).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
  it('confirms a copy', async () => {
    clipboard(() => Promise.resolve());
    show();
    await press('Copy');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('192.0.2.1');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
  it('shows the text to copy by hand when the browser refuses the clipboard', async () => {
    clipboard(() => Promise.reject(new DOMException('', 'NotAllowedError')));
    show();
    await press('Copy JSON');
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Record JSON' });
    expect(dialog).toHaveTextContent('"event_uid": "fixture-00"');
  });
  it('says whether a breach is verified', () => {
    const breach: Partial<LiveEvent> = {
      source: 'Have I Been Pwned',
      data_class: 'breach_report',
      src_ip: undefined,
      geo_method: 'none',
      attrs: { organisation: 'Example Org', records: 10 },
    };
    const { unmount } = show({ ...breach, confidence: 100 });
    expect(screen.getByText(/^Breach verified by/)).toBeInTheDocument();
    unmount();
    show({ ...breach, confidence: 50 });
    expect(screen.getByText(/but not verified/)).toBeInTheDocument();
    expect(screen.queryByText(/^Breach verified by/)).toBeNull();
  });
  it('shows a time once when a feed gives it twice', () => {
    show({ observed_at: template.reported_at });
    expect(screen.getByText('Observed')).toBeInTheDocument();
    expect(screen.queryByText('Reported')).toBeNull();
  });
  it('links to the feed when a record has no page of its own', () => {
    show(
      { source: 'Cloudflare Radar', data_class: 'aggregate_telemetry', src_ip: undefined },
      { sourceUrl: 'https://radar.cloudflare.com' },
    );
    expect(screen.getByRole('link', { name: 'Cloudflare Radar' })).toHaveAttribute(
      'href',
      'https://radar.cloudflare.com',
    );
  });
});
