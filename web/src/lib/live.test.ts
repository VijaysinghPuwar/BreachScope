import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveResponse } from '../data/live';
import { countryCodes, locationLabel, rawRecordUrl } from './location';
import {
  day,
  firstAtOrBefore,
  histogram,
  isStale,
  mergeEvents,
  metrics,
  minute,
  sourceState,
} from './live';
import {
  arcFeatures,
  circlePolygon,
  earthRadiusKm,
  focusFeatures,
  pointFeatures,
} from './geometry';
import { matchesFilters } from './api';
import { eventTime, type Observation } from '../data/events';
const feed = fixture as LiveResponse;
const events = feed.events.map(toObservation);
const now = Date.parse(feed.generated_at);
/** Everything a set of records puts on the map, by kind. */
const drawn = (items: Observation[]) => [
  ...pointFeatures(items).features.map(() => 'point'),
  ...arcFeatures(items).features.map(() => 'arc'),
];
describe('live data contract', () => {
  it('merges and updates by UID even when every sequence is zero; marks only new IDs', () => {
    const first = mergeEvents([], events.slice(0, 2), true);
    expect(first.newIds.size).toBe(0);
    const updated = { ...events[0]!, category: 'Updated category' };
    const next = mergeEvents(first.events, [updated, ...events.slice(2, 4), events[2]!]);
    expect(next.events).toHaveLength(4);
    expect(next.events.find((e) => e.event_uid === updated.event_uid)?.category).toBe(
      'Updated category',
    );
    expect([...next.newIds]).toEqual(events.slice(2, 4).map((e) => e.event_uid));
    expect(mergeEvents(next.events, next.events).newIds.size).toBe(0);
  });
  it('keeps the newest 3000 independently of server order and duplicate IDs', () => {
    const many = Array.from({ length: 3100 }, (_, i) => ({
      ...events[0]!,
      event_uid: `${i}`,
      reported_at: new Date(now - i * 1000).toISOString(),
    }));
    const result = mergeEvents([], many.reverse());
    expect(result.events).toHaveLength(3000);
    expect(result.events[0]!.event_uid).toBe('0');
    expect(result.events.at(-1)!.event_uid).toBe('2999');
  });
  it('draws India from the India point-of-view boundaries', () => {
    const countries = JSON.parse(readFileSync('public/geo/countries.geojson', 'utf8'));
    const india = countries.features.find(
      (f: { properties: { iso_a2: string } }) => f.properties.iso_a2 === 'IN',
    );
    const points: number[][] = india.geometry.coordinates.flat(
      india.geometry.type === 'Polygon' ? 1 : 2,
    );
    // All of Jammu and Kashmir, Ladakh and Aksai Chin reach about 37 N.
    expect(Math.max(...points.map((p) => p[1]!))).toBeGreaterThan(36.5);
  });
  it('matches country shading to ISO alpha-2 codes in the generated basemap', () => {
    const countries = JSON.parse(readFileSync('public/geo/countries.geojson', 'utf8'));
    const coded = countries.features.filter((f: { properties: { iso_a2: string | null } }) =>
      /^[A-Z]{2}$/.test(f.properties.iso_a2 ?? ''),
    );
    // A handful of disputed areas carry no ISO code; everything else must.
    expect(coded.length).toBeGreaterThan(countries.features.length - 10);
    const codes = countryCodes(events);
    expect(codes.sort()).toEqual(['CA', 'RU', 'US']);
    const matches = countries.features.filter((f: { properties: { iso_a2: string } }) =>
      codes.includes(f.properties.iso_a2),
    );
    expect(matches.map((f: { properties: { name: string } }) => f.properties.name).sort()).toEqual([
      'Canada',
      'Russia',
      'United States',
    ]);
  });
  it('applies city, country, unknown and vulnerability geo rules without live arcs', () => {
    const city = events.find((e) => e.attrs?.city && e.geo_accuracy_km === null)!;
    expect(locationLabel(city)).toBe(`approx · city · ${city.attrs!.city}`);
    expect(drawn([city])).toEqual(['point']);
    const country = events.find((e) => e.geo_method === 'feed_country')!;
    expect(locationLabel(country)).toBe('approx · country');
    expect(drawn([country])).toEqual([]);
    const unknown = events.find((e) => e.geo_method === 'none')!;
    expect(locationLabel(unknown)).toBeNull();
    expect(drawn([unknown])).toEqual([]);
    const kev = toObservation({
      ...feed.events.find((e) => e.data_class === 'vulnerability')!,
      geo_method: 'dbip_city_lite',
      src_lat: 0,
      src_lon: 0,
    });
    expect(locationLabel(kev)).toBeNull();
    expect(drawn([kev])).toEqual([]);
    expect(drawn(events)).not.toContain('arc');
  });
  it('never draws a country pair, which has no exact ends', () => {
    const pair = toObservation({
      seq: 0,
      event_uid: 'radar-us-de',
      source: 'Cloudflare Radar',
      data_class: 'aggregate_telemetry',
      licence: 'CC BY-NC 4.0',
      category: 'l7_attack_pair',
      category_label: 'L7 attacks (country pair)',
      severity: 3,
      confidence_basis: 'Cloudflare Radar',
      ingested_at: '2026-10-14T00:00:00Z',
      geo_method: 'country_centroid',
      src_country: 'US',
      dst_country: 'DE',
      src_lat: 39.887,
      src_lon: -98.807,
      dst_lat: 51.038,
      dst_lon: 10.351,
      attrs: { share_percent: 12.5 },
    } as Parameters<typeof toObservation>[0]);
    expect(pair.pair).not.toBeNull();
    expect(drawn([pair])).toEqual([]);
    expect(focusFeatures(pair, pair).features).toEqual([]);
    // It names two countries, so it must not claim to be near a city.
    expect(locationLabel(pair)).toBe('country pair · not on the map');
  });
  it('uses the published radius in km, including coordinates at zero', () => {
    const point = circlePolygon([0, 0], 50).coordinates[0]![0]!;
    expect(((point[1]! * Math.PI) / 180) * earthRadiusKm).toBeCloseTo(50);
    const city = toObservation({
      ...feed.events[0]!,
      geo_method: 'dbip_city_lite',
      src_lat: 0,
      src_lon: 0,
      geo_accuracy_km: 50,
    });
    expect(drawn([city])).toEqual(['point']);
    const around = (selected: Observation | null, hovered: Observation | null) =>
      focusFeatures(selected, hovered).features.map((f) => f.properties?.kind);
    expect(around(city, null)).toEqual(['ring', 'label', 'accuracy']);
    // Hovering names a record but does not mark it as open.
    expect(around(null, city)).toEqual(['label', 'accuracy']);
    expect(around(city, city)).toEqual(['ring', 'label', 'accuracy']);
  });
  it('marks sources stale only beyond max(24 hours, twice the interval)', () => {
    const source = { ...feed.sources[0]!, last_success: new Date(now - day).toISOString() };
    expect(isStale(source, now)).toBe(false);
    expect(isStale(source, now + 1)).toBe(true);
    expect(isStale({ ...source, min_interval_seconds: 86400 }, now + day)).toBe(false);
    expect(isStale({ ...source, min_interval_seconds: 86400 }, now + day + 1)).toBe(true);
    expect(isStale({ ...source, last_success: undefined }, now)).toBe(true);
  });
  it('dates a record by when it was observed, then reported, then fetched, like the API', () => {
    const base = events[0]!;
    const times = {
      observed_at: '2026-10-14T10:00:00Z',
      reported_at: '2026-10-14T11:00:00Z',
      ingested_at: '2026-10-14T12:00:00Z',
    };
    expect(eventTime({ ...base, ...times })).toBe(times.observed_at);
    expect(eventTime({ ...base, ...times, observed_at: null })).toBe(times.reported_at);
    expect(eventTime({ ...base, ...times, observed_at: null, reported_at: null })).toBe(
      times.ingested_at,
    );
  });
  it('sorts, bins and replays by that same time', () => {
    const at = (uid: string, observed: number | null, reported: number) => ({
      ...events[0]!,
      event_uid: uid,
      observed_at: observed === null ? null : new Date(observed).toISOString(),
      reported_at: new Date(reported).toISOString(),
    });
    // Seen ten hours ago but reported just now: old activity, not new.
    const seenEarlier = at('seen-earlier', now - 10 * 60 * minute, now);
    const recent = at('recent', null, now - 60 * minute);
    const { events: sorted } = mergeEvents([], [seenEarlier, recent]);
    expect(sorted.map((e) => e.event_uid)).toEqual(['recent', 'seen-earlier']);
    const filled = histogram(sorted, now).flatMap((bin, i) =>
      bin.counts.some(Boolean) ? [i] : [],
    );
    expect(filled).toEqual([56, 92]);
    const shown = (time: number) => sorted.slice(firstAtOrBefore(sorted, time)).length;
    expect(shown(now - 11 * 60 * minute)).toBe(0);
    expect(shown(now - 10 * 60 * minute)).toBe(1);
    expect(shown(now - 60 * minute)).toBe(2);
  });
  it('bins the last 24 hours with severity stacks, and lists CVEs and breaches', () => {
    const base = events[0]!;
    const at = (time: number) => ({
      ...base,
      severity: 3 as const,
      reported_at: new Date(time).toISOString(),
    });
    const bins = histogram(
      [
        at(now - day),
        at(now - day + 900000),
        at(now),
        at(now + 1),
        at(now - day - 1),
        { ...at(now), data_class: 'KEV' as const },
        { ...at(now), data_class: 'BRCH' as const },
      ],
      now,
    );
    expect(bins).toHaveLength(96);
    expect(bins[0]!.counts[3]).toBe(1);
    expect(bins[1]!.counts[3]).toBe(1);
    expect(bins[95]!.counts[3]).toBe(3);
    expect(bins[95]!.reports.map((e) => e.data_class)).toEqual(['KEV', 'BRCH']);
    // Nothing before the window or after now is counted.
    expect(bins.flatMap((b) => b.counts).reduce((a, b) => a + b)).toBe(5);
  });
  it('counts each kind of record, and names the day of the DShield ranking', () => {
    expect(metrics(events, now).map((m) => m.value)).toEqual(['3', '12', '3', '0']);
    expect(metrics(events, now)[0]).toMatchObject({ label: 'Scanning IPs', window: 'today' });
    // The next day the same ranking is a day old, and must not be called today's.
    expect(metrics(events, now + day)[0]).toMatchObject({ value: '3', window: '14 Oct' });
    expect(metrics([], now)[0]).toMatchObject({ value: '0', window: undefined });
  });
  it('replaces the last DShield or Radar ranking instead of counting both', () => {
    const rank = (uid: string, source: string) => ({
      ...events.find((e) => e.source === 'DShield')!,
      event_uid: uid,
      source,
    });
    const first = mergeEvents(
      [],
      [rank('d1', 'DShield'), rank('r1', 'Cloudflare Radar'), events[0]!],
      true,
    );
    // Same ranking again: nothing changes.
    expect(mergeEvents(first.events, [rank('d1', 'DShield')]).events).toHaveLength(3);
    const next = mergeEvents(first.events, [rank('d2', 'DShield')]);
    expect(next.events.map((e) => e.event_uid).sort()).toEqual(
      ['d2', 'r1', events[0]!.event_uid].sort(),
    );
    expect([...next.newIds]).toEqual(['d2']);
  });
  it('makes room by dropping what the API no longer lists, never what it does', () => {
    const at = (uid: string, minutesAgo: number, source = 'URLhaus') => ({
      ...events[0]!,
      event_uid: uid,
      source,
      reported_at: new Date(now - minutesAgo * minute).toISOString(),
    });
    // 2,900 fresh indicators, and a CVE from last month that is still listed.
    const cve = at('cve', 30 * 24 * 60, 'CISA KEV');
    const first = [...Array.from({ length: 2900 }, (_, i) => at(`old-${i}`, 60 + i / 60)), cve];
    const next = [...Array.from({ length: 1000 }, (_, i) => at(`new-${i}`, i / 60)), cve];
    const merged = mergeEvents(mergeEvents([], first, true).events, next).events;
    expect(merged).toHaveLength(3000);
    expect(merged.at(-1)!.event_uid).toBe('cve');
    expect(merged.filter((e) => e.event_uid.startsWith('new-'))).toHaveLength(1000);
    // Of the rest, the newest are kept.
    expect(merged.some((e) => e.event_uid === 'old-0')).toBe(true);
    expect(merged.some((e) => e.event_uid === 'old-2899')).toBe(false);
  });
  it('does not call a feed news when it has only just finished loading', () => {
    const [first, second] = [events[0]!, events[1]!];
    const { newIds } = mergeEvents(
      [],
      [first, { ...second, source: 'CISA KEV' }],
      new Set(['CISA KEV']),
    );
    expect([...newIds]).toEqual([first.event_uid]);
  });
  it('tells a feed that is off from one that is failing', () => {
    const source = { ...feed.sources[0]!, last_success: new Date(now).toISOString() };
    expect(sourceState(source, now)).toBe('Healthy');
    expect(sourceState({ ...source, last_error: '503' }, now)).toBe('Error');
    expect(sourceState(source, now + 2 * day)).toBe('Stale');
    expect(sourceState({ ...source, last_success: undefined }, now)).toBe('Waiting');
    expect(sourceState({ ...source, last_success: undefined, disabled: 'No key' }, now)).toBe(
      'Off',
    );
  });
  it('searches IP, ASN, CVE, country and malware', () => {
    for (const search of ['192.0.2.4', 'AS64500', 'CVE-2026-10000', 'Brazil', 'BR', 'VShell'])
      expect(events.some((e) => matchesFilters(e, { search }))).toBe(true);
    expect(events.filter((e) => matchesFilters(e, { classes: ['KEV'] }))).toHaveLength(3);
    // Every word has to match, in any field.
    const found = (search: string) => events.filter((e) => matchesFilters(e, { search })).length;
    expect(found('vshell brazil')).toBe(1);
    expect(found('vshell brazil nothing')).toBe(0);
    // Feeds defang indicators; people paste them either way.
    expect(found('hxxp://malware.example')).toBe(3);
    expect(found('http://malware[.]example')).toBe(3);
    expect(found('   ')).toBe(events.length);
  });
  it('builds links only from known public source routes, never feed URLs', () => {
    for (const source of ['ThreatFox', 'URLhaus', 'Feodo Tracker', 'DShield', 'CISA KEV'])
      expect(rawRecordUrl(events.find((e) => e.source === source)!)).toMatch(/^https:\/\//);
    expect(rawRecordUrl(events.find((e) => e.source === 'Spamhaus')!)).toBeNull();
    expect(
      rawRecordUrl(
        toObservation({
          ...feed.events[0]!,
          source: 'URLhaus',
          source_record_id: 'https://evil.example',
          attrs: { url: 'https://evil.example' },
        }),
      ),
    ).toBeNull();
  });
});
