import { eventMs, type Observation } from '../data/events';
import type { LiveSource } from '../data/live';
export const minute = 60_000;
export const day = 24 * 60 * minute;
/** The console keeps the newest records only, the same cap the API uses. */
const MAX_EVENTS = 3000;
/**
 * `quiet` names the feeds whose records are not news: all of them on first
 * load, or one that has only now finished loading.
 */
export function mergeEvents(
  previous: Observation[],
  incoming: Observation[],
  quiet: true | ReadonlySet<string> = new Set(),
) {
  const seen = new Set(previous.map((e) => e.event_uid));
  // DShield and Radar publish a fresh ranking each time, not a log. Keeping the
  // last one as well would list the same address twice and count it twice.
  const ranked = new Set(
    incoming.filter((e) => e.data_class === 'AGG' && !seen.has(e.event_uid)).map((e) => e.source),
  );
  const kept = ranked.size
    ? previous.filter((e) => e.data_class !== 'AGG' || !ranked.has(e.source))
    : previous;
  // Records the API still lists always stay. Only older ones make room, or a
  // burst of indicators would push out every CVE and breach, which are days old.
  const current = new Map(incoming.map((e) => [e.event_uid, e]));
  const older = kept
    .filter((e) => !current.has(e.event_uid))
    .slice(0, Math.max(0, MAX_EVENTS - current.size));
  const events = [...current.values(), ...older]
    .sort((a, b) => eventMs(b) - eventMs(a))
    .slice(0, MAX_EVENTS);
  const newIds = new Set(
    events
      .filter((e) => quiet !== true && !quiet.has(e.source) && !seen.has(e.event_uid))
      .map((e) => e.event_uid),
  );
  return { events, newIds };
}
export function isStale(source: LiveSource, now: number) {
  const time = Date.parse(source.last_success ?? '');
  return (
    !Number.isFinite(time) || now - time > Math.max(day, 2 * source.min_interval_seconds * 1000)
  );
}
export type SourceState = 'Healthy' | 'Stale' | 'Error' | 'Waiting' | 'Off';
export function sourceState(source: LiveSource, now: number): SourceState {
  if (source.disabled) return 'Off';
  if (source.last_error) return 'Error';
  if (!source.last_success) return 'Waiting';
  return isStale(source, now) ? 'Stale' : 'Healthy';
}
export function relativeTime(value: string | number, now: number) {
  const seconds = Math.floor(
    (now - (typeof value === 'number' ? value : Date.parse(value))) / 1000,
  );
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
export interface Bin {
  time: number;
  counts: [number, number, number, number, number];
  /** Exploited CVEs and breaches, which have no place on the map. */
  reports: Observation[];
}
/** The last 24 hours in 96 fifteen-minute bins. */
export function histogram(events: Observation[], now: number): Bin[] {
  const start = now - day;
  const bins: Bin[] = Array.from({ length: 96 }, (_, i) => ({
    time: start + i * 15 * minute,
    counts: [0, 0, 0, 0, 0],
    reports: [],
  }));
  for (const event of events) {
    const time = eventMs(event);
    if (time < start || time > now) continue;
    const bin = bins[Math.min(95, Math.floor((time - start) / (15 * minute)))]!;
    bin.counts[event.severity]++;
    if (event.data_class === 'KEV' || event.data_class === 'BRCH') bin.reports.push(event);
  }
  return bins;
}
/** Index of the first event at or before `time`. Events are newest first. */
export function firstAtOrBefore(events: Observation[], time: number) {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (eventMs(events[middle]!) > time) low = middle + 1;
    else high = middle;
  }
  return low;
}
const count = (n: number) => n.toLocaleString('en-US');
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

export function metrics(events: Observation[], now: number) {
  // DShield dates its ranking by day, so say which day rather than assume today.
  const scans = events.filter((e) => e.source === 'DShield' && e.data_class === 'AGG');
  const latest = scans.reduce((max, e) => Math.max(max, eventMs(e)), 0);
  const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
  const isToday = utcDay(latest) === utcDay(now);
  const of = (code: Observation['data_class']) =>
    events.filter((e) => e.data_class === code).length;
  return [
    {
      label: 'Scanning IPs',
      value: count(scans.length),
      window: scans.length ? (isToday ? 'today' : shortDate.format(latest)) : undefined,
    },
    { label: 'Indicators', value: count(of('IOC')) },
    { label: 'Exploited CVEs', value: count(of('KEV')) },
    { label: 'Breaches', value: count(of('BRCH')) },
  ];
}
