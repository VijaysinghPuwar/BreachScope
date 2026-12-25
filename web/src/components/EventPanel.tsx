import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink, MapPin, X } from 'lucide-react';
import { classNames, eventTime, utc, type Observation } from '../data/events';
import { countryName } from '../data/live';
import { isVerified, subject } from '../lib/describe';
import { countryOnly, locationLabel, rawRecordUrl } from '../lib/location';
import { relativeTime } from '../lib/live';
import { Button, Modal, SeverityGlyph } from './ui';

type Value = string | number | boolean | null | undefined;

/** Attributes shown somewhere better than the details list. */
const SHOWN_ELSEWHERE = new Set([
  'city',
  'country_name',
  'origin_name',
  'target_name',
  'as_name',
  'verified',
  'ioc_type',
]);
const LABELS: Record<string, string> = {
  ransomware: 'Ransomware use',
  due_date: 'Patch due',
  records: 'Accounts',
  breach_date: 'Breached',
  data_types: 'Data exposed',
  disclosure_url: 'Disclosure',
  share_percent: 'Share of traffic',
  threat: 'Threat',
  first_seen: 'First seen',
};
const label = (key: string) =>
  LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' ');

function format(key: string, value: Value): ReactNode {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  // A port is a name, not a quantity: 8080, never 8,080.
  if (typeof value === 'number')
    return key === 'port'
      ? value
      : key === 'share_percent'
        ? `${value.toFixed(2)}%`
        : value.toLocaleString('en-US');
  const text = String(value ?? '');
  if (key === 'window')
    return text
      .split('/')
      .map((time) => (Number.isFinite(Date.parse(time)) ? utc(time).slice(0, 16) : time))
      .join(' to ');
  if (Number.isFinite(Date.parse(text)) && /^\d{4}-\d\d-\d\dT/.test(text))
    return `${utc(text)} UTC`;
  return text;
}

function Fields({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, value]) => value || value === 0);
  if (!shown.length) return null;
  return (
    <dl className="detail-list">
      {shown.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CopyButton({
  text,
  label,
  onDenied,
  variant = 'ghost',
}: {
  text(): string;
  label: string;
  onDenied(): void;
  variant?: 'ghost' | 'secondary';
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      variant={variant}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text());
          setCopied(true);
        } catch {
          onDenied();
        }
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span role="status">{copied ? 'Copied' : label}</span>
    </Button>
  );
}

/** What kind of claim this record is, in one line. */
function claim(event: Observation): string {
  switch (event.data_class) {
    case 'IOC':
      return `Indicator, not an observed attack. Reported by ${event.source}.`;
    case 'KEV':
      return 'CISA lists this vulnerability as exploited in the wild. It has no location.';
    case 'BRCH':
      return isVerified(event)
        ? 'Breach verified by Have I Been Pwned. It names an organisation, not a place.'
        : 'Breach listed by Have I Been Pwned but not verified. It names an organisation, not a place.';
    case 'AGG':
      return event.pair
        ? 'A share of attack traffic between two countries, not a single attack.'
        : `Scanning seen by other networks and counted by ${event.source}.`;
    case 'TEL':
      return 'Seen directly by our own honeypot sensor.';
    default:
      return 'Simulated. Not a real event.';
  }
}

const SOURCE_LINK: Record<string, string> = {
  'CISA KEV': 'Open at NVD',
  'Have I Been Pwned': 'Open at HIBP',
};

export function EventPanel({
  event,
  sourceUrl,
  onClose,
  onShow,
  takeFocus,
  sample,
  now,
}: {
  event: Observation;
  /** The feed's own site, for records that have no page of their own. */
  sourceUrl?: string;
  onClose(): void;
  /** Moves the map to the record. Missing when it has no point. */
  onShow?(): void;
  /** On phones and tablets the panel replaces what had focus, so it takes it over. */
  takeFocus: boolean;
  sample: boolean;
  now: number;
}) {
  // Shown when the browser refuses clipboard access, so the text can still be copied by hand.
  const [manual, setManual] = useState<{ title: string; text: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const article = useRef<HTMLElement>(null);
  // The container scrolls and outlives the record, so it would open the next
  // one wherever the last was left.
  useLayoutEffect(() => {
    if (article.current?.parentElement) article.current.parentElement.scrollTop = 0;
  }, []);
  useEffect(() => {
    if (takeFocus) heading.current?.focus({ preventScroll: true });
  }, [takeFocus]);

  const { title, kind, code } = subject(event);
  const json = () => JSON.stringify(event.raw ?? event, null, 2);
  const link = () => `${window.location.origin}/?event=${encodeURIComponent(event.event_uid)}`;
  const url = rawRecordUrl(event);
  const location = locationLabel(event);
  const attrs = Object.entries(event.attrs ?? {}).filter(
    ([key, value]) =>
      !SHOWN_ELSEWHERE.has(key) && value !== '' && value !== null && String(value) !== title,
  );
  const time = (value: string | null | undefined) =>
    value && (
      <>
        <time dateTime={value}>{utc(value)} UTC</time>
        <span className="detail-sub">{relativeTime(value, now)}</span>
      </>
    );
  // Feeds often give one moment twice. Showing it once is enough.
  const reported = event.reported_at === event.observed_at ? null : event.reported_at;
  return (
    <article ref={article} className="event-panel" aria-labelledby="record-title">
      <div className="event-eyebrow">
        <SeverityGlyph level={event.severity} />
        <span className="caption text-secondary">
          {kind}
          {sample && ' · Sample data'}
        </span>
        <Button variant="ghost" iconOnly aria-label="Close record" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <header className="event-header">
        <h2
          id="record-title"
          ref={heading}
          tabIndex={-1}
          className={`event-title ${code ? 'mono' : ''}`}
        >
          {title}
        </h2>
        <p className="event-summary">
          {event.category} · {event.source} · {relativeTime(eventTime(event), now)}
        </p>
        <p className="event-claim">{claim(event)}</p>
        <div className="event-actions">
          {(url || sourceUrl) && (
            <a href={url ?? sourceUrl} target="_blank" rel="noreferrer" className="button">
              <ExternalLink aria-hidden="true" />
              {url ? (SOURCE_LINK[event.source] ?? `Open at ${event.source}`) : event.source}
            </a>
          )}
          {onShow && (
            <Button onClick={onShow}>
              <MapPin aria-hidden="true" />
              Show on map
            </Button>
          )}
          <CopyButton
            variant="secondary"
            text={() => title}
            label="Copy"
            onDenied={() => setManual({ title: kind, text: title })}
          />
        </div>
      </header>
      <section className="panel-section">
        <h3>Time</h3>
        <Fields
          rows={[
            ['Observed', time(event.observed_at)],
            ['Reported', time(reported)],
            ['Fetched', time(event.ingested_at)],
            ['Valid until', time(event.valid_until)],
          ]}
        />
      </section>
      {(attrs.length > 0 || event.asn) && (
        <section className="panel-section">
          <h3>Details</h3>
          <Fields
            rows={[
              ...attrs.map(([key, value]): [string, ReactNode] => [label(key), format(key, value)]),
              ['Network', [event.asn, event.attrs?.as_name].filter(Boolean).join(' · ')],
            ]}
          />
        </section>
      )}
      <section className="panel-section">
        <h3>Source</h3>
        <Fields
          rows={[
            ['Reported by', event.source],
            [
              'Confidence',
              [event.confidence !== null && `${event.confidence}%`, event.confidence_basis]
                .filter(Boolean)
                .join(' · '),
            ],
            ['Licence', event.raw?.licence],
          ]}
        />
      </section>
      {location && (
        <section className="panel-section">
          <h3>Location</h3>
          <Fields
            rows={[
              [
                'Place',
                event.pair && event.raw?.dst_country
                  ? `${event.country} and ${countryName(event.raw.dst_country)}`
                  : [event.attrs?.city, event.country].filter(Boolean).join(', '),
              ],
              ['Quality', !event.pair && location.split(' · ').slice(0, 2).join(' · ')],
              [
                'Accuracy',
                event.geo_accuracy_km !== null
                  ? `${event.geo_accuracy_km} km`
                  : event.geo_method === 'dbip_city_lite'
                    ? 'Not published by DB-IP Lite'
                    : null,
              ],
            ]}
          />
          <p className="caption text-secondary">
            {event.pair
              ? 'The source names countries, not places, so this pair is not drawn on the map.'
              : countryOnly(event)
                ? 'Only the country is known, so the whole country is shaded.'
                : 'IP location identifies a network, not a person or an exact place.'}
          </p>
        </section>
      )}
      <details className="panel-section">
        <summary>Record data</summary>
        <Fields
          rows={[
            ['Record ID', event.event_uid],
            ['ID at source', event.raw?.source_record_id],
            ['Data type', `${classNames[event.data_class]} (${event.data_class})`],
            ['Location method', event.geo_method],
          ]}
        />
        <div className="event-actions">
          <CopyButton
            text={link}
            label="Copy link"
            onDenied={() => setManual({ title: 'Link to this record', text: link() })}
          />
          <CopyButton
            text={json}
            label="Copy JSON"
            onDenied={() => setManual({ title: 'Record JSON', text: json() })}
          />
          <Button variant="ghost" onClick={() => setManual({ title: 'Record JSON', text: json() })}>
            View JSON
          </Button>
        </div>
      </details>
      <Modal
        open={manual !== null}
        onOpenChange={(open) => !open && setManual(null)}
        title={manual?.title ?? ''}
      >
        <pre className="raw-record mono" tabIndex={0}>
          {manual?.text}
        </pre>
      </Modal>
    </article>
  );
}
