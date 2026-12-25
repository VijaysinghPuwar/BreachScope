import {
  ChevronRight,
  CircleHelp,
  FileText,
  History,
  MoreHorizontal,
  Radio,
  Search,
  X,
} from 'lucide-react';
import { eventTime, type DataClass, type Observation } from '../data/events';
import { navigation } from '../data/navigation';
import { subject } from '../lib/describe';
import { relativeTime } from '../lib/live';
import { ClassFilters } from './MapControls';
import { Button, Modal, SeverityGlyph } from './ui';

const RESULTS = 8;

export function ConsoleDialogs(p: {
  mobile: boolean;
  path: string;
  replay: boolean;
  onReplay(value: boolean): void;
  moreOpen: boolean;
  onMore(value: boolean): void;
  onGuide(): void;
  searchOpen: boolean;
  onSearchOpen(value: boolean): void;
  search: string;
  onSearch(value: string): void;
  classes: DataClass[];
  offered: DataClass[];
  toggleClass(code: DataClass): void;
  clearFilters(): void;
  events: Observation[];
  now: number;
  onSelect(event: Observation): void;
  openFeed(): void;
}) {
  const count = p.events.length;
  const showAll = () => {
    p.onSearchOpen(false);
    p.openFeed();
  };
  return (
    <>
      {p.mobile && (
        <nav className="tabbar" aria-label="Main">
          <a
            href="/"
            aria-current={p.path === '/' && !p.replay ? 'page' : undefined}
            onClick={() => p.replay && p.onReplay(false)}
          >
            <Radio aria-hidden="true" />
            Live
          </a>
          <button
            type="button"
            data-tour="timeline"
            aria-pressed={p.path === '/' && p.replay}
            onClick={() => p.onReplay(true)}
          >
            <History aria-hidden="true" />
            Replay
          </button>
          <a href="/reports" aria-current={p.path === '/reports' ? 'page' : undefined}>
            <FileText aria-hidden="true" />
            Reports
          </a>
          <button type="button" aria-expanded={p.moreOpen} onClick={() => p.onMore(true)}>
            <MoreHorizontal aria-hidden="true" />
            More
          </button>
        </nav>
      )}
      <Modal
        title="Search"
        open={p.searchOpen}
        onOpenChange={p.onSearchOpen}
        className="search-modal"
      >
        <label className="search-field">
          <Search aria-hidden="true" />
          <span className="sr-only">Search records</span>
          <input
            data-autofocus
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="IP, ASN, CVE, country, malware"
            value={p.search}
            onChange={(event) => p.onSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && count) showAll();
            }}
          />
          {p.search && (
            <Button
              iconOnly
              variant="ghost"
              aria-label="Clear search"
              onClick={() => p.onSearch('')}
            >
              <X aria-hidden="true" />
            </Button>
          )}
        </label>
        <details className="search-filters">
          <summary>Data types</summary>
          <ClassFilters codes={p.offered} classes={p.classes} onToggle={p.toggleClass} />
        </details>
        <p className="caption text-secondary" role="status">
          {count === 0
            ? p.search
              ? `Nothing matches “${p.search}”. Check the spelling or show more data types.`
              : 'No records match these filters.'
            : `${count.toLocaleString('en-US')} ${count === 1 ? 'record' : 'records'}${p.search ? ' found' : ', newest first'}`}
        </p>
        {count === 0 ? (
          <Button onClick={p.clearFilters}>Clear search and filters</Button>
        ) : (
          <>
            <ul className="search-results">
              {p.events.slice(0, RESULTS).map((event) => {
                const { title, detail, code } = subject(event);
                return (
                  <li key={event.event_uid}>
                    <button
                      type="button"
                      onClick={() => {
                        p.onSelect(event);
                        p.onSearchOpen(false);
                      }}
                    >
                      <SeverityGlyph level={event.severity} compact />
                      <span className={`search-title ${code ? 'mono' : ''}`}>{title}</span>
                      <span className="search-meta">
                        {event.source} · {relativeTime(eventTime(event), p.now)}
                      </span>
                      <span className="search-detail">{detail}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button variant="primary" onClick={showAll}>
              {count === 1 ? 'Show in feed' : `Show all ${count.toLocaleString('en-US')} in feed`}
            </Button>
          </>
        )}
      </Modal>
      <Modal title="More" open={p.moreOpen} onOpenChange={p.onMore}>
        <nav className="more-navigation" aria-label="More pages">
          {navigation.slice(2).map(([name, href]) => (
            <a key={href} href={href} onClick={() => p.onMore(false)}>
              {name}
              <ChevronRight aria-hidden="true" />
            </a>
          ))}
          <button type="button" onClick={p.onGuide}>
            Guide
            <CircleHelp aria-hidden="true" />
          </button>
        </nav>
      </Modal>
    </>
  );
}
