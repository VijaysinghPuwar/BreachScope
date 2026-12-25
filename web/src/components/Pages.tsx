import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, ExternalLink } from 'lucide-react';
import {
  classNames,
  dataClasses,
  eventMs,
  eventTime,
  utc,
  type DataClass,
  type Observation,
} from '../data/events';
import { classCodes, type LiveSource } from '../data/live';
import type { LiveError } from '../lib/api';
import { isVerified } from '../lib/describe';
import { pictureCredits } from '../data/credits';
import { relativeTime, sourceState } from '../lib/live';
import { rawRecordUrl } from '../lib/location';
import { Banner, Button, Chip, EmptyState, SegmentedControl, Skeleton } from './ui';

const classDescriptions: Record<DataClass, string> = {
  SIM: 'Generated data for demos and load tests. Off by default and labelled when on.',
  TEL: 'Seen on our own Cowrie honeypot, sensor-eus1. The only records drawn as a line, because both ends are known.',
  AGG: 'Counted by other networks: the top scanning addresses from SANS DShield, and country pairs from Cloudflare Radar. Pairs name countries, not places, so they are listed and never drawn.',
  IOC: 'Reported as malicious by ThreatFox, URLhaus or Feodo Tracker. A dot on the map.',
  KEV: 'Listed by CISA as exploited in the wild. No location, so it is in Reports, the feed and the timeline.',
  BRCH: 'Listed by Have I Been Pwned, which marks each breach as verified or not. No location.',
};

const sources = [
  ['ThreatFox, URLhaus, Feodo Tracker', 'Indicators', 'CC0', 'abuse.ch', 'https://abuse.ch'],
  ['SANS ISC DShield', 'Scanning IPs', 'CC BY-NC-SA 4.0', 'isc.sans.edu', 'https://isc.sans.edu'],
  [
    'Cloudflare Radar',
    'Country pairs',
    'CC BY-NC 4.0',
    'radar.cloudflare.com',
    'https://radar.cloudflare.com',
  ],
  [
    'CISA KEV catalogue',
    'Exploited CVEs',
    'CC0',
    'cisa.gov',
    'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
  ],
  [
    'Have I Been Pwned',
    'Breaches',
    'CC BY 4.0',
    'haveibeenpwned.com',
    'https://haveibeenpwned.com',
  ],
  ['DB-IP Lite', 'IP to city', 'CC BY 4.0', 'db-ip.com', 'https://db-ip.com'],
  ['Cowrie honeypot, sensor-eus1', 'Honeypot', 'Own data', '', ''],
  [
    'Natural Earth',
    'Land and borders',
    'Public domain',
    'naturalearthdata.com',
    'https://www.naturalearthdata.com',
  ],
  [
    'OpenStreetMap',
    'Street detail',
    'ODbL',
    'openstreetmap.org',
    'https://www.openstreetmap.org/copyright',
  ],
  [
    'OpenFreeMap, OpenMapTiles',
    'Map tiles',
    'CC BY 4.0',
    'openfreemap.org',
    'https://openfreemap.org',
  ],
] as const;

/** A table that turns into labelled cards on a phone, where the header row does not fit. */
function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <div className="data-table">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells }) => (
            <tr key={key}>
              {cells.map((cell, i) => (
                <td key={columns[i]} data-label={columns[i]}>
                  <div>{cell}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function About() {
  return (
    <article className="prose">
      <h1>About</h1>
      <p>
        BreachScope puts records from public threat feeds on a map. Each one says who reported it,
        when, under what licence, and how precise its location is.
      </p>
      <h2>Data types</h2>
      <dl className="about-classes">
        {dataClasses.map((code) => (
          <div key={code}>
            <dt>
              <Chip code={code} /> {classNames[code]}
            </dt>
            <dd>{classDescriptions[code]}</dd>
          </div>
        ))}
      </dl>
      <h2>What an indicator is not</h2>
      <p>
        An indicator is an address, URL or domain that a source reported as malicious. It is not an
        attack we saw, it does not mean the address attacked anyone in particular, and it does not
        say who is behind it.
      </p>
      <h2>Location</h2>
      <ul>
        <li>
          An IP location identifies a network, not a person or a building. It is looked up in DB-IP
          Lite, which gives a city but publishes no accuracy.
        </li>
        <li>When only the country is known, the whole country is shaded instead.</li>
        <li>When nothing is known, the record is in the feed and not on the map.</li>
      </ul>
      <h2>Freshness</h2>
      <p>
        Each feed is fetched no more often than its operator asks, and every visitor gets the same
        cached copy. This page checks for changes once a minute. Records are not stored: one that
        leaves its feed is gone the next time you load the page. <a href="/status">Status</a> shows
        when each feed last answered.
      </p>
      <h2 id="sources">Sources and licences</h2>
      <DataTable
        caption="Sources and licences"
        columns={['Source', 'Used for', 'Licence', 'Link']}
        rows={sources.map(([source, use, licence, site, url]) => ({
          key: source,
          cells: [source, use, licence, url ? <External href={url}>{site}</External> : 'None'],
        }))}
      />
      <h3>Pictures of the Earth and space</h3>
      <DataTable
        caption="Pictures of the Earth and space"
        columns={['Source', 'Used for', 'Licence', 'Link']}
        rows={pictureCredits.map(([source, use, licence, site, url]) => ({
          key: source,
          cells: [source, use, licence, <External href={url}>{site}</External>],
        }))}
      />
      <p>
        We made these smaller and adjusted their brightness and colour. Europa, Titan, Phobos,
        Deimos and Saturn’s rings are drawn by our own code.
      </p>
      <p>
        This is a non-commercial project, and several of these licences require that. The code is on{' '}
        <External href="https://github.com/VijaysinghPuwar/BreachScope">GitHub</External>.
      </p>
    </article>
  );
}

function RecordLinks({ event, site }: { event: Observation; site: string }) {
  const url = rawRecordUrl(event);
  return (
    <span className="row-links">
      <a href={`/?event=${encodeURIComponent(event.event_uid)}`}>
        Open
        <span className="sr-only"> in the console</span>
        <ArrowRight aria-hidden="true" />
      </a>
      {url && (
        <External href={url}>
          {site}
          <ExternalLink aria-hidden="true" />
        </External>
      )}
    </span>
  );
}

const tabs = {
  'Exploited CVEs': {
    code: 'KEV',
    lede: 'Vulnerabilities that CISA lists as exploited in the wild.',
    columns: ['CVE', 'Product', 'Vulnerability', 'Added', 'Links'],
  },
  Breaches: {
    code: 'BRCH',
    lede: 'Data breaches listed by Have I Been Pwned. Unverified ones may not be genuine.',
    columns: ['Organisation', 'Accounts', 'Checked', 'Breached', 'Added', 'Links'],
  },
} as const;
type Tab = keyof typeof tabs;

interface PageData {
  events: Observation[];
  sources: LiveSource[];
  now: number;
  /** Whether any snapshot has arrived. */
  loaded: boolean;
  error: LiveError | null;
  retry(): void;
}

/** A failure must never look like an empty feed, so it gets its own message and a way out. */
function LoadFailure({ what, error, retry }: { what: string; error: LiveError; retry(): void }) {
  return (
    <div className="load-failure" role="alert">
      <p>
        {what} could not be loaded. Retrying automatically. Request ID {error.requestId}.
      </p>
      <Button onClick={retry}>Retry</Button>
    </div>
  );
}

function Reports({ events, sources: feeds, now, loaded, error, retry }: PageData) {
  const [tab, setTab] = useState<Tab>('Exploited CVEs');
  const { code, lede, columns } = tabs[tab];
  const records = useMemo(
    () =>
      events.filter((event) => event.data_class === code).sort((a, b) => eventMs(b) - eventMs(a)),
    [events, code],
  );
  const feed = feeds.find((source) => classCodes[source.data_class] === code);
  const added = (event: Observation) => (
    <>
      <span className="nowrap">{utc(eventTime(event)).slice(0, 10)}</span>{' '}
      <span className="text-tertiary">{relativeTime(eventTime(event), now)}</span>
    </>
  );
  const rows = records.map((event) => {
    const a = event.attrs ?? {};
    return {
      key: event.event_uid,
      cells:
        code === 'KEV'
          ? [
              <span className="mono">{String(a.cve ?? event.src)}</span>,
              [a.vendor, a.product].filter(Boolean).join(' · '),
              <>
                {String(a.name ?? '')}
                {a.ransomware === 'Known' && (
                  <span className="text-tertiary"> Used by ransomware.</span>
                )}
              </>,
              added(event),
              <RecordLinks event={event} site="NVD" />,
            ]
          : [
              String(a.organisation ?? event.src),
              Number(a.records ?? 0).toLocaleString('en-US'),
              isVerified(event) ? 'Verified' : 'Unverified',
              String(a.breach_date ?? ''),
              added(event),
              <RecordLinks event={event} site="HIBP" />,
            ],
    };
  });
  return (
    <div className="page-container">
      <h1>Reports</h1>
      <SegmentedControl<Tab>
        label="Report type"
        value={tab}
        options={Object.keys(tabs) as Tab[]}
        onChange={setTab}
      />
      <p className="page-lede">{lede}</p>
      {!loaded ? (
        error ? (
          <LoadFailure what="Reports" error={error} retry={retry} />
        ) : (
          <Skeleton className="table-skeleton" />
        )
      ) : (
        <>
          {feed?.last_error && (
            <Banner>
              {feed.name} did not answer the last time it was asked ({feed.last_error}).{' '}
              {feed.last_success
                ? `These records are from ${relativeTime(feed.last_success, now)}.`
                : 'No records have been received from it yet.'}
            </Banner>
          )}
          {rows.length ? (
            <DataTable caption={tab} columns={columns} rows={rows} />
          ) : (
            !feed?.last_error && (
              <EmptyState>
                {feed?.name ?? 'The feed'}{' '}
                {feed && sourceState(feed, now) === 'Waiting'
                  ? 'is still loading.'
                  : 'has no records of this type right now.'}
              </EmptyState>
            )
          )}
        </>
      )}
    </div>
  );
}

function Status({ sources: feeds, now, loaded, error, retry }: PageData) {
  const active = feeds.filter((feed) => !feed.disabled);
  const healthy = active.filter((feed) => sourceState(feed, now) === 'Healthy').length;
  const off = feeds.length - active.length;
  return (
    <div className="page-container">
      <h1>Status</h1>
      {!loaded ? (
        error ? (
          <LoadFailure what="Feed status" error={error} retry={retry} />
        ) : (
          <Skeleton className="table-skeleton" />
        )
      ) : (
        <>
          <p className="page-lede status-summary">
            <strong>
              {healthy} of {active.length}
            </strong>{' '}
            feeds healthy{off > 0 && `, ${off} off`}
          </p>
          <DataTable
            caption="Feed status"
            columns={['Feed', 'State', 'Records', 'Last update', 'Checked every', 'Data type']}
            rows={feeds.map((feed) => {
              const state = sourceState(feed, now);
              const reason = feed.disabled || feed.last_error;
              return {
                key: feed.name,
                cells: [
                  <External href={feed.url}>{feed.name}</External>,
                  <>
                    <span className="state" data-state={state.toLowerCase()}>
                      {state}
                    </span>
                    {reason && <span className="state-reason">{reason}</span>}
                  </>,
                  feed.records.toLocaleString('en-US'),
                  feed.last_success ? relativeTime(feed.last_success, now) : 'Never',
                  `${Math.round(feed.min_interval_seconds / 60)} min`,
                  classNames[classCodes[feed.data_class]],
                ],
              };
            })}
          />
          <p className="page-note">
            A feed is stale when it has not updated for a day, or for twice its interval if that is
            longer.
            {!feeds.some((feed) => feed.data_class === 'telemetry') &&
              ' Our own honeypot is not running, so there are no telemetry records.'}
          </p>
        </>
      )}
    </div>
  );
}

export function Pages({ path, ...data }: PageData & { path: string }) {
  // The page is built after the address changes, so the browser cannot find
  // the target of a link such as /about#sources by itself.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [path]);
  const page =
    path === '/about' ? (
      <About />
    ) : path === '/reports' ? (
      <Reports {...data} />
    ) : path === '/status' ? (
      <Status {...data} />
    ) : null;
  return (
    <main id="main" key={path} tabIndex={-1} className={`page-main ${page ? '' : 'not-found'}`}>
      {page ?? (
        <div>
          <h1>This page does not exist.</h1>
          <a href="/" className="button button-secondary">
            Back to the map
          </a>
        </div>
      )}
    </main>
  );
}
