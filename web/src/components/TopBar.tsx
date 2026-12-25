import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, CircleHelp, List, Menu, Search } from 'lucide-react';
import { classShortNames, type DataClass } from '../data/events';
import { navigation } from '../data/navigation';
import type { useViewport } from '../lib/useViewport';
import { FeedStatus, type FeedStatusProps } from './FeedStatus';
import { Logo } from './Logo';
import { ClassFilters } from './MapControls';
import { Button, PopoverPanel, SegmentedControl } from './ui';

/** Below this the five data types do not fit next to the other tools, so they move to a menu. */
const INLINE_FILTERS = 1400;

function NavigationMenu({ path }: { path: string }) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Button variant="ghost">
          <Menu aria-hidden="true" />
          Menu
        </Button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="popover nav-menu" align="start" sideOffset={6}>
          {navigation.map(([name, href]) => (
            <Dropdown.Item key={href} asChild>
              <a href={href} aria-current={href === path ? 'page' : undefined}>
                {name}
              </a>
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function TopBar({
  path,
  viewport,
  replay,
  onReplay,
  classes,
  onToggleClass,
  onSearch,
  feedOpen,
  onFeed,
  feedCount,
  status,
  counts,
  offered,
  onGuide,
}: {
  path: string;
  viewport: ReturnType<typeof useViewport>;
  replay: boolean;
  onReplay(value: boolean): void;
  classes: DataClass[];
  onToggleClass(code: DataClass): void;
  onSearch(): void;
  feedOpen: boolean;
  onFeed(): void;
  feedCount: number;
  status: FeedStatusProps;
  counts: Partial<Record<DataClass, number>>;
  offered: DataClass[];
  onGuide(): void;
}) {
  const { mobile, tablet } = viewport;
  const console = path === '/' || path === '/space';
  return (
    <header className="topbar">
      <a href="/" className="wordmark" aria-label="BreachScope, live console">
        <Logo size={22} />
        BreachScope
      </a>
      {tablet && <NavigationMenu path={path} />}
      {viewport.desktop && (
        <nav className="desktop-nav" aria-label="Primary">
          {navigation.map(([name, href]) => (
            <a key={href} href={href} aria-current={href === path ? 'page' : undefined}>
              {name}
            </a>
          ))}
        </nav>
      )}
      {console && !mobile && (
        <div className="topbar-tools" role="group" aria-label="Console tools">
          <div className="mode-control">
            <SegmentedControl
              label="Mode"
              value={replay ? 'Replay' : 'Live'}
              options={['Live', 'Replay']}
              onChange={(value) => onReplay(value === 'Replay')}
            />
          </div>
          <Button
            aria-label={feedOpen ? 'Close feed' : 'Open feed'}
            aria-expanded={feedOpen}
            onClick={onFeed}
            data-tour="feed"
          >
            <List aria-hidden="true" />
            Feed
            <span className="feed-count mono" data-testid="feed-count">
              {feedCount.toLocaleString('en-US')}
            </span>
          </Button>
          {viewport.width >= INLINE_FILTERS ? (
            <div className="class-toggles" role="group" aria-label="Data types" data-tour="filters">
              {offered.map((code) => (
                <button
                  key={code}
                  className="class-toggle"
                  type="button"
                  aria-pressed={classes.includes(code)}
                  onClick={() => onToggleClass(code)}
                >
                  <Check aria-hidden="true" />
                  {classShortNames[code]}
                </button>
              ))}
            </div>
          ) : (
            <PopoverPanel
              label="Data types"
              trigger={
                <Button data-tour="filters">
                  Data types {offered.filter((code) => classes.includes(code)).length}/
                  {offered.length}
                  <ChevronDown aria-hidden="true" />
                </Button>
              }
            >
              <ClassFilters
                codes={offered}
                classes={classes}
                counts={counts}
                onToggle={onToggleClass}
              />
            </PopoverPanel>
          )}
        </div>
      )}
      <div className="topbar-end">
        {classes.includes('SIM') && console && <span className="sim-label">Simulated data on</span>}
        <FeedStatus {...status} compact={viewport.width < 1024} />
        {console && (
          <>
            <Button
              iconOnly={!viewport.desktop}
              aria-label="Search records"
              onClick={onSearch}
              data-tour="search"
            >
              <Search aria-hidden="true" />
              {viewport.desktop && 'Search'}
            </Button>
            <Button
              variant="ghost"
              iconOnly={!viewport.desktop}
              aria-label="Guide"
              onClick={onGuide}
              data-tour="guide"
            >
              <CircleHelp aria-hidden="true" />
              {viewport.desktop && 'Guide'}
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
