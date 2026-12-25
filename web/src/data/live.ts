import type { DataClass, Observation, Severity } from './events';
export const classCodes = {
  simulated: 'SIM',
  telemetry: 'TEL',
  aggregate_telemetry: 'AGG',
  indicator: 'IOC',
  vulnerability: 'KEV',
  breach_report: 'BRCH',
} as const satisfies Record<string, DataClass>;
export interface LiveEvent {
  seq: number;
  event_uid: string;
  source: string;
  data_class: keyof typeof classCodes;
  licence: string;
  source_record_id?: string;
  category: string;
  category_label: string;
  severity: Severity;
  confidence?: number;
  confidence_basis: string;
  observed_at?: string;
  reported_at?: string;
  ingested_at: string;
  valid_until?: string;
  src_ip?: string;
  src_asn?: number;
  src_country?: string;
  src_lat?: number;
  src_lon?: number;
  geo_method: 'dbip_city_lite' | 'dbip_country' | 'feed_country' | 'country_centroid' | 'none';
  dst_country?: string;
  dst_sensor?: string;
  dst_lat?: number;
  dst_lon?: number;
  geo_accuracy_km?: number;
  attrs?: Record<string, string | number | boolean>;
}
export interface LiveSource {
  name: string;
  data_class: LiveEvent['data_class'];
  licence: string;
  url: string;
  last_success?: string;
  last_error: string;
  /** Why the feed is switched off. A feed that is off is not failing. */
  disabled?: string;
  records: number;
  min_interval_seconds: number;
}
export interface LiveResponse {
  generated_at: string;
  sources: LiveSource[];
  events: LiveEvent[];
}
const countries = new Intl.DisplayNames(['en'], { type: 'region' });
export function countryName(code: string): string {
  try {
    return countries.of(code) ?? code;
  } catch {
    return code; // not an ISO code
  }
}
/** What the record is about when it is not an IP: every kind of indicator the feeds send. */
function indicatorOf(attrs: LiveEvent['attrs'] = {}): string {
  return String(attrs.cve ?? attrs.url ?? attrs.domain ?? attrs.hash ?? attrs.organisation ?? '');
}
const isTime = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
/**
 * Returns the record if the console can show it, or null. One bad record must
 * not take the other 2,999 down, and a bad date would throw while rendering.
 */
export function cleanEvent(value: unknown): LiveEvent | null {
  const e = value as LiveEvent | null;
  if (
    !e ||
    typeof e !== 'object' ||
    typeof e.event_uid !== 'string' ||
    !e.event_uid ||
    !Object.hasOwn(classCodes, e.data_class) ||
    !Number.isInteger(e.severity) ||
    e.severity < 0 ||
    e.severity > 4 ||
    !isTime(e.ingested_at)
  )
    return null;
  const clean = { ...e };
  for (const key of ['observed_at', 'reported_at', 'valid_until'] as const)
    if (clean[key] !== undefined && !isTime(clean[key])) delete clean[key];
  if (typeof clean.attrs !== 'object' || clean.attrs === null) delete clean.attrs;
  return clean;
}
export function toObservation(raw: LiveEvent): Observation {
  const country = raw.src_country?.toUpperCase();
  return {
    raw,
    attrs: raw.attrs,
    seq: raw.seq,
    event_uid: raw.event_uid,
    source: raw.source,
    data_class: classCodes[raw.data_class],
    severity: raw.severity,
    category: raw.category_label || raw.category,
    src: raw.src_ip ?? indicatorOf(raw.attrs),
    asn: raw.src_asn === undefined ? null : `AS${raw.src_asn}`,
    country: country ? String(raw.attrs?.country_name ?? countryName(country)) : null,
    country_code: country ?? null,
    coordinates:
      raw.data_class !== 'vulnerability' &&
      raw.data_class !== 'breach_report' &&
      raw.geo_method === 'dbip_city_lite' &&
      Number.isFinite(raw.src_lat) &&
      Number.isFinite(raw.src_lon)
        ? [raw.src_lon!, raw.src_lat!]
        : null,
    pair:
      raw.geo_method === 'country_centroid' &&
      [raw.src_lat, raw.src_lon, raw.dst_lat, raw.dst_lon].every(Number.isFinite)
        ? {
            from: [raw.src_lon!, raw.src_lat!],
            to: [raw.dst_lon!, raw.dst_lat!],
            share: Number(raw.attrs?.share_percent ?? 0),
          }
        : null,
    geo_method: raw.geo_method,
    geo_accuracy_km: raw.geo_accuracy_km ?? null,
    dst: raw.dst_sensor ?? null,
    observed_at: raw.observed_at ?? null,
    reported_at: raw.reported_at ?? null,
    ingested_at: raw.ingested_at,
    valid_until: raw.valid_until,
    confidence: raw.confidence ?? null,
    confidence_basis: raw.confidence_basis,
  };
}
