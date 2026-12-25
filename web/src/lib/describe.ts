import type { Observation } from '../data/events';
import { countryName } from '../data/live';

export interface Subject {
  /** What the record is about: an IP, CVE, domain, URL, hash, organisation or country pair. */
  title: string;
  kind: string;
  /** Whether the title is a technical identifier, which reads better in a fixed-width font. */
  code: boolean;
  /** What is known about it, most useful first. */
  detail: string;
}
const join = (...parts: unknown[]) => parts.filter(Boolean).join(' · ');
const number = (value: unknown) => Number(value ?? 0).toLocaleString('en-US');

export function place(event: Observation): string {
  return [event.attrs?.city, event.country].filter(Boolean).join(', ');
}
export function isVerified(event: Observation): boolean {
  return event.attrs?.verified === true || event.confidence === 100;
}
/** One description of a record, used by the feed, map, search, timeline and detail panel. */
export function subject(event: Observation): Subject {
  const a = event.attrs ?? {};
  if (event.data_class === 'KEV')
    return {
      title: String(a.cve ?? event.src),
      kind: 'CVE',
      code: true,
      detail: join(a.vendor, a.product, a.ransomware === 'Known' && 'used by ransomware'),
    };
  if (event.data_class === 'BRCH')
    return {
      title: String(a.organisation ?? event.src),
      kind: 'Organisation',
      code: false,
      detail: join(`${number(a.records)} accounts`, !isVerified(event) && 'unverified'),
    };
  if (event.pair) {
    const target = event.raw?.dst_country;
    return {
      title: `${a.origin_name ?? event.country} → ${a.target_name ?? (target ? countryName(target) : '?')}`,
      kind: 'Country pair',
      code: false,
      detail: `${Number(a.share_percent ?? 0).toFixed(1)}% of attack traffic`,
    };
  }
  const kind = event.raw?.src_ip
    ? 'IP address'
    : a.url
      ? 'URL'
      : a.domain
        ? 'Domain'
        : a.hash
          ? 'File hash'
          : 'Indicator';
  return {
    title: event.src || event.category,
    kind,
    code: !!event.src,
    detail: join(event.category, a.malware, place(event)),
  };
}
