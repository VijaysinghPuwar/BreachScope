import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { dataClasses, initialClasses, type DataClass, type Observation } from './data/events';
import { navigation } from './data/navigation';
import { matchesFilters, useLiveFeed, useSample } from './lib/api';
import { softwareGraphics, sparing } from './lib/device';
import { firstAtOrBefore, sourceState } from './lib/live';
import { guideSeen, markGuideSeen } from './lib/guide';
import { followLink, goBack, navigate, useLocation } from './lib/router';
import { useReducedMotion, useViewport } from './lib/useViewport';
import { defaultLayers, type MapActions, type Pick, type Projection } from './map/types';
import { ArrivalToast } from './components/ArrivalToast';
import { ConsoleDialogs } from './components/ConsoleDialogs';
import { ConsoleView } from './components/ConsoleView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventPanel } from './components/EventPanel';
import { Feed, type Sort } from './components/Feed';
import { Hint, Tour, type GuideState } from './components/Onboarding';
import { Pages } from './components/Pages';
import { RecordPicker } from './components/RecordPicker';
import { download, DownloadError } from './lib/download';
import { SpaceFallback, SpaceLoading } from './components/SpaceFallback';
import { TimelineBar } from './components/TimelineBar';
import { TopBar } from './components/TopBar';
import type { SnapPoint } from './components/ui';

const loadSpace = download(() => import('./space/SpaceView'));
const SpaceView = lazy(loadSpace);
/** How long the space view takes to fade out over the map, as in app.css. */
const SPACE_FADE_MS = 220;
/** After the map is up, so the two never compete for the first seconds. */
const SPACE_WARM_MS = 2_500;

const typing = (target: HTMLElement) =>
  target.isContentEditable || target.matches('input, textarea, select');

export default function App() {
  const { path, event: linked } = useLocation();
  const space = path === '/space';
  const isConsole = path === '/' || space;
  const viewport = useViewport();
  const reducedMotion = useReducedMotion();
  const live = useLiveFeed();

  const [classes, setClasses] = useState<DataClass[]>(
    new URLSearchParams(window.location.search).get('sim') === '1'
      ? [...dataClasses]
      : [...initialClasses],
  );
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('Newest');
  const [projection, setProjection] = useState<Projection>('Globe');
  const [layers, setLayers] = useState(defaultLayers);
  const [mapActions, setMapActions] = useState<MapActions | null>(null);
  // First view is the map alone; the feed and timeline open on request.
  const [feedOpen, setFeedOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  // On a phone the feed and the open record share one sheet, each with its own height.
  const [feedSnap, setFeedSnap] = useState<SnapPoint>('peek');
  const [recordSnap, setRecordSnap] = useState<SnapPoint>('half');
  const [replay, setReplay] = useState(false);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [pausedEvents, setPausedEvents] = useState<Observation[] | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [hud, setHud] = useState(false);

  // The map behind the space view is mounted only once the visitor has seen it,
  // so opening /space directly does not download and start a second WebGL scene.
  const [mapSeen, setMapSeen] = useState(!space);
  if (path === '/' && !mapSeen) setMapSeen(true);

  // The space view stays for a moment after the address has left it, to fade out
  // over the map. Each visit is a new one, even if the last is still fading.
  const [visit, setVisit] = useState({ open: space, shown: space, count: 0 });
  if (visit.open !== space)
    setVisit({ open: space, shown: true, count: visit.count + (space ? 1 : 0) });
  useEffect(() => {
    if (space || !visit.shown) return;
    const timer = setTimeout(
      () => setVisit((last) => ({ ...last, shown: last.open })),
      reducedMotion ? 0 : SPACE_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [space, visit.shown, reducedMotion]);

  // Zooming out leads straight into space, so that is fetched and built while the
  // visitor reads the map. Not on a slow or metered connection, or a slow device.
  useEffect(() => {
    if (!mapActions) return;
    const timer = setTimeout(() => {
      if (sparing() || softwareGraphics()) return;
      void loadSpace().catch(() => {});
      import('./space/stage').then(
        (stage) => stage.warm(),
        () => {},
      );
    }, SPACE_WARM_MS);
    return () => clearTimeout(timer);
  }, [mapActions]);

  // First visit: one line of help once the map is up, with an optional tour.
  // A visitor who followed a link to one record came for that record.
  const [firstVisit] = useState(() => !guideSeen() && !linked);
  const [guideChoice, setGuide] = useState<GuideState | undefined>(undefined);
  const guide = guideChoice !== undefined ? guideChoice : firstVisit && mapActions ? 'hint' : null;

  const closeGuide = useCallback(() => {
    markGuideSeen();
    setGuide(null);
  }, []);

  const events = pausedEvents ?? live.events;
  const queued = useMemo(() => {
    if (!pausedEvents) return 0;
    const known = new Set(pausedEvents.map((event) => event.event_uid));
    return live.events.reduce((n, event) => n + (known.has(event.event_uid) ? 0 : 1), 0);
  }, [live.events, pausedEvents]);
  const counts = useMemo(() => {
    const result: Partial<Record<DataClass, number>> = {};
    for (const event of events) result[event.data_class] = (result[event.data_class] ?? 0) + 1;
    return result;
  }, [events]);

  // A switch for data nobody has would only raise questions.
  const honeypot = !!counts.TEL || live.sources.some((source) => source.data_class === 'telemetry');
  const offered = dataClasses.filter(
    (code) => (code !== 'SIM' || classes.includes('SIM')) && (code !== 'TEL' || honeypot),
  );

  // Typing stays instant: the box updates first and the lists catch up.
  const query = useDeferredValue(search);
  const matching = useMemo(
    () => events.filter((event) => matchesFilters(event, { classes, search: query })),
    [events, classes, query],
  );
  // Events are newest first, so replay shows everything from one index onwards.
  // The list only changes when the playhead passes a record.
  const from = replay && playhead !== null ? firstAtOrBefore(matching, playhead) : 0;
  const visible = useMemo(() => (from ? matching.slice(from) : matching), [matching, from]);
  const ordered = useMemo(
    () => (sort === 'Severity' ? [...visible].sort((a, b) => b.severity - a.severity) : visible),
    [visible, sort],
  );

  // The address names the open record. It stays open if a filter hides it or it
  // ages out of the feed, and closes only when the visitor closes it.
  const found = useMemo(
    () => (linked ? (live.events.find((event) => event.event_uid === linked) ?? null) : null),
    [live.events, linked],
  );
  const [held, setHeld] = useState<Observation | null>(null);
  if (found && found !== held) setHeld(found);
  const selection = found ?? (linked && held?.event_uid === linked ? held : null);
  // A feed that is still loading may be the one that has it.
  const loadingFeeds = live.sources.some((source) => sourceState(source, live.now) === 'Waiting');
  const missing = !!linked && !selection && live.updatedAt !== null && !loadingFeeds;

  const returnFocus = useRef<HTMLElement | null>(null);
  const select = useCallback(
    (event: Observation) => {
      if (!linked) returnFocus.current = document.activeElement as HTMLElement | null;
      // Paused, or picked from a list a poll has since changed: it still opens.
      setHeld(event);
      setPick(null);
      setRecordSnap('half');
      navigate(`/?event=${encodeURIComponent(event.event_uid)}`, { replace: true });
    },
    [linked],
  );
  const closeRecord = useCallback(() => {
    const uid = linked;
    navigate('/', { replace: true });
    // Back to the row that opened it, wherever that is now, so keyboard users
    // do not start again from the top of the page.
    requestAnimationFrame(() => {
      const row = uid && document.querySelector<HTMLElement>(`[data-uid="${CSS.escape(uid)}"]`);
      const opener = returnFocus.current?.isConnected ? returnFocus.current : null;
      (row || opener || document.getElementById('main'))?.focus({ preventScroll: !row });
      returnFocus.current = null;
    });
  }, [linked]);
  const openFeed = () => {
    if (linked) navigate('/', { replace: true });
    if (viewport.mobile) setFeedSnap('half');
    else setFeedOpen(true);
  };
  const toggleClass = (code: DataClass) =>
    setClasses((previous) =>
      previous.includes(code) ? previous.filter((value) => value !== code) : [...previous, code],
    );
  const clearFilters = () => {
    setClasses([...initialClasses]);
    setSearch('');
    setReplay(false);
  };
  const startReplay = (on: boolean) => {
    if (path !== '/') navigate('/');
    setPlayhead(null);
    setReplay(on);
  };

  useEffect(() => {
    if (path !== '/') return;
    const keydown = (event: KeyboardEvent) => {
      // A dialog, menu or tooltip that closed on this Escape has already used it.
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (guide === 'tour') closeGuide();
        else if (selection || missing) closeRecord();
        else if (viewport.mobile && feedSnap !== 'peek') setFeedSnap('peek');
        else if (feedOpen) setFeedOpen(false);
        else if (guide === 'hint') closeGuide();
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typing(event.target as HTMLElement)) return;
      if (event.shiftKey && key === 'p') setHud((value) => !value);
      else if (key === 'g') setProjection((value) => (value === 'Flat' ? 'Globe' : 'Flat'));
      else if ((key === 'j' || key === 'k') && ordered.length) {
        const at = ordered.findIndex((item) => item.event_uid === linked);
        const step = key === 'j' ? 1 : -1;
        const next = ordered[at < 0 ? 0 : Math.max(0, Math.min(ordered.length - 1, at + step))]!;
        select(next);
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-uid="${CSS.escape(next.event_uid)}"]`)
            ?.scrollIntoView({ block: 'nearest' }),
        );
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [
    path,
    linked,
    selection,
    missing,
    ordered,
    select,
    closeRecord,
    feedOpen,
    feedSnap,
    viewport.mobile,
    guide,
    closeGuide,
  ]);
  useEffect(() => {
    const name = space
      ? 'Space'
      : path === '/'
        ? 'Live Console'
        : (navigation.find(([, route]) => route === path)?.[0] ?? 'Page not found');
    document.title = `BreachScope | ${name}`;
  }, [path, space]);

  // While the space view covers the console, nothing behind it can be reached
  // with the keyboard or a screen reader. Runs before the focus below, which an
  // inert page would ignore.
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    shell.current?.toggleAttribute('inert', space);
  }, [space]);

  // A new page starts at its top with the keyboard inside it, as a page load would.
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    if (!space) document.getElementById('main')?.focus({ preventScroll: true });
  }, [path, space]);

  const feedStatus = {
    sources: live.sources,
    now: live.now,
    updatedAt: live.updatedAt,
    error: live.error,
    attempt: live.attempt,
    retry: live.retry,
    sample: useSample,
  };
  const feed = (
    <Feed
      events={ordered}
      sort={sort}
      onSort={setSort}
      selected={linked}
      onSelect={select}
      onCollapse={viewport.mobile ? undefined : () => setFeedOpen(false)}
      clearFilters={clearFilters}
      loading={live.updatedAt === null && !live.error}
      noRecords={events.length === 0}
      failed={live.updatedAt === null && !!live.error}
      sample={useSample}
      paused={pausedEvents !== null}
      onPause={() => setPausedEvents((previous) => (previous ? null : live.events))}
      queued={queued}
      mini={viewport.mobile && feedSnap === 'peek'}
      newIds={live.newIds}
      now={live.now}
    />
  );
  const panel = selection && (
    <EventPanel
      key={selection.event_uid}
      event={selection}
      sourceUrl={live.sources.find((source) => source.name === selection.source)?.url}
      onClose={closeRecord}
      onShow={
        selection.coordinates && mapActions
          ? () => {
              setRecordSnap('half');
              mapActions.show(selection.coordinates!);
            }
          : undefined
      }
      takeFocus={!viewport.desktop}
      sample={useSample}
      now={live.now}
    />
  );
  return (
    <>
      {visit.shown && (
        <div
          key={visit.count}
          className="space-screen"
          data-leaving={!space || undefined}
          ref={(screen) => screen?.toggleAttribute('inert', !space)}
        >
          <ErrorBoundary
            fallback={(error) => (
              <SpaceFallback
                onBack={() => goBack('/')}
                message={
                  error instanceof DownloadError
                    ? undefined
                    : 'The space view stopped after an error.'
                }
              />
            )}
          >
            <Suspense fallback={<SpaceLoading onBack={() => goBack('/')} />}>
              <SpaceView
                reducedMotion={reducedMotion}
                leaving={!space}
                onReturnToEarth={() => goBack('/')}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      <div ref={shell} className="app" onClick={followLink}>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <TopBar
          path={path}
          viewport={viewport}
          replay={replay}
          onReplay={startReplay}
          classes={classes}
          onToggleClass={toggleClass}
          onSearch={() => setSearchOpen(true)}
          feedOpen={feedOpen}
          onFeed={() =>
            feedOpen && !(viewport.tablet && linked) ? setFeedOpen(false) : openFeed()
          }
          feedCount={visible.length}
          status={feedStatus}
          counts={counts}
          offered={offered}
          onGuide={() => setGuide('tour')}
        />
        {useSample && (
          <div className="sample-banner" role="status">
            Sample data. Live feeds are not connected.
          </div>
        )}
        {isConsole && mapSeen && (
          <>
            <ConsoleView
              viewport={viewport}
              covered={space}
              hasSelection={selection !== null}
              feedOpen={feedOpen}
              feed={feed}
              panel={panel}
              events={visible}
              newIds={live.newIds}
              moment={replay ? playhead : null}
              projection={projection}
              onProjection={setProjection}
              layers={layers}
              onLayers={setLayers}
              reducedMotion={reducedMotion}
              selection={selection}
              onPick={(next) =>
                next.events.length === 1 ? select(next.events[0]!) : setPick(next)
              }
              mapActions={mapActions}
              onReady={setMapActions}
              openFeed={openFeed}
              classes={classes}
              toggleClass={toggleClass}
              onSpace={() => navigate('/space')}
              search={search}
              clearSearch={() => setSearch('')}
              hud={hud}
              status={feedStatus}
              missing={missing}
              onDismissMissing={closeRecord}
              hint={
                guide === 'hint' && !selection ? (
                  <Hint onTour={() => setGuide('tour')} onSkip={closeGuide} />
                ) : null
              }
              toast={
                <ArrivalToast
                  events={visible}
                  newIds={live.newIds}
                  now={live.now}
                  // Quiet while someone reads something it would cover.
                  enabled={
                    !space &&
                    !replay &&
                    !pausedEvents &&
                    !selection &&
                    guide === null &&
                    !(viewport.mobile && feedSnap !== 'peek')
                  }
                  onSelect={select}
                />
              }
              snap={selection ? recordSnap : feedSnap}
              onSnap={selection ? setRecordSnap : setFeedSnap}
              closePanel={closeRecord}
              honeypot={honeypot}
              offered={offered}
            />
            <TimelineBar
              events={matching}
              now={live.now}
              sample={useSample}
              open={timelineOpen}
              onOpen={setTimelineOpen}
              replay={replay}
              mobile={viewport.mobile}
              onReplay={startReplay}
              onPlayhead={setPlayhead}
              onPick={(next) =>
                next.events.length === 1 ? select(next.events[0]!) : setPick(next)
              }
            />
          </>
        )}
        {!isConsole && (
          <Pages
            path={path}
            events={live.events}
            sources={live.sources}
            now={live.now}
            loaded={live.updatedAt !== null}
            error={live.error}
            retry={live.retry}
          />
        )}
        <ConsoleDialogs
          mobile={viewport.mobile}
          path={path}
          replay={replay}
          onReplay={startReplay}
          moreOpen={moreOpen}
          onMore={setMoreOpen}
          onGuide={() => {
            // The tour looks for its controls when it opens, so they come first.
            flushSync(() => {
              setMoreOpen(false);
              navigate('/');
            });
            setGuide('tour');
          }}
          searchOpen={searchOpen}
          onSearchOpen={setSearchOpen}
          search={search}
          onSearch={setSearch}
          classes={classes}
          offered={offered}
          toggleClass={toggleClass}
          clearFilters={clearFilters}
          events={visible}
          now={live.now}
          onSelect={select}
          openFeed={openFeed}
        />
        {pick && (
          <RecordPicker
            pick={pick}
            now={live.now}
            onSelect={select}
            onClose={() => setPick(null)}
          />
        )}
        {path === '/' && guide === 'tour' && <Tour onDone={closeGuide} />}
        <div className="sr-only" role="status" aria-live="polite">
          {live.newIds.size > 0 ? `${live.newIds.size} new records` : ''}
        </div>
      </div>
    </>
  );
}
