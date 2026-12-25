import { lazy, Suspense, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { DataClass, Observation } from '../data/events';
import { download, DownloadError } from '../lib/download';
import type { useViewport } from '../lib/useViewport';
import type { Layers, MapActions, Pick, Projection } from '../map/types';
import { ErrorBoundary } from './ErrorBoundary';
import type { FeedStatusProps } from './FeedStatus';
import { MapControls } from './MapControls';
import { MapLegend } from './MapLegend';
import { PerformanceHud } from './PerformanceHud';
import { BottomSheet, Button, Chip, Drawer, type SnapPoint } from './ui';

/** Height of the closed sheet on a phone: --sheet-peek in tokens.css. */
const SHEET_PEEK = 136;

const MapCanvas = lazy(download(() => import('../map/MapCanvas')));

export function ConsoleView(p: {
  viewport: ReturnType<typeof useViewport>;
  /** True while the space view is on top. */
  covered: boolean;
  hasSelection: boolean;
  feedOpen: boolean;
  feed: ReactNode;
  panel: ReactNode;
  events: Observation[];
  newIds: ReadonlySet<string>;
  /** The replayed moment, or null while live. */
  moment: number | null;
  projection: Projection;
  onProjection(value: Projection): void;
  layers: Layers;
  onLayers(value: Layers): void;
  reducedMotion: boolean;
  selection: Observation | null;
  onPick(value: Pick): void;
  mapActions: MapActions | null;
  onReady(value: MapActions | null): void;
  openFeed(): void;
  classes: DataClass[];
  toggleClass(code: DataClass): void;
  onSpace(): void;
  search: string;
  clearSearch(): void;
  hud: boolean;
  status: FeedStatusProps;
  missing: boolean;
  onDismissMissing(): void;
  hint: ReactNode;
  toast: ReactNode;
  snap: SnapPoint;
  onSnap(value: SnapPoint): void;
  closePanel(): void;
  honeypot: boolean;
  offered: DataClass[];
}) {
  const { viewport, hasSelection, status } = p;
  const { mobile, tablet, desktop, portrait } = viewport;
  // On a tablet there is room for one of the two, and the open record wins.
  const feedShown = p.feedOpen && !mobile && !(tablet && hasSelection);
  const mapFallback = (
    <div className="map-failure" role="status">
      <p>The map cannot be drawn on this device. The feed, search and Reports still work.</p>
      <Button onClick={p.openFeed}>Open the feed</Button>
    </div>
  );
  return (
    <main
      id="main"
      tabIndex={-1}
      className={`console ${desktop && feedShown ? 'with-feed' : ''} ${desktop && hasSelection ? 'with-panel' : ''}`}
      aria-label="Live console"
    >
      {desktop && feedShown && (
        <aside className="desktop-feed" aria-label="Feed">
          {p.feed}
        </aside>
      )}
      <section
        className={`map-area ${tablet && hasSelection && !portrait ? 'map-with-drawer' : ''}`}
        aria-label="Map of reported records"
        data-tour="map"
      >
        <h1 className="sr-only">Live console</h1>
        <ErrorBoundary
          fallback={(error) =>
            error instanceof DownloadError ? (
              <div className="map-failure" role="status">
                <p>The map could not be loaded. Check your connection, then reload.</p>
                <Button onClick={() => window.location.reload()}>Reload</Button>
              </div>
            ) : (
              mapFallback
            )
          }
        >
          <Suspense
            fallback={
              <div className="map-loading" role="status">
                Loading map…
              </div>
            }
          >
            <MapCanvas
              projection={p.projection}
              events={p.events}
              newIds={p.newIds}
              selection={p.selection}
              layers={p.layers}
              covered={p.covered}
              restingSheet={mobile ? SHEET_PEEK : 0}
              recordSheet={mobile ? 0.5 : portrait ? 0.6 : 0}
              reducedMotion={p.reducedMotion}
              onPick={p.onPick}
              onReady={p.onReady}
              onSpace={p.onSpace}
              fallback={mapFallback}
              now={status.now}
              moment={p.moment}
              summary={`Map of ${p.events.length.toLocaleString('en-US')} records. The feed lists the same records.`}
            />
          </Suspense>
        </ErrorBoundary>
        <div className="notices">
          {status.error && (
            <div className="notice" role="alert">
              <p>
                {status.updatedAt === null
                  ? `The live feeds could not be loaded. Request ID ${status.error.requestId}.`
                  : `Connection lost. Showing records from ${new Date(status.updatedAt).toISOString().slice(11, 16)} UTC while it reconnects.`}
              </p>
              <Button onClick={status.retry}>Retry</Button>
            </div>
          )}
          {p.missing && (
            <div className="notice" role="status">
              <p>That record is no longer in the live feeds.</p>
              <Button variant="ghost" iconOnly aria-label="Dismiss" onClick={p.onDismissMissing}>
                <X aria-hidden="true" />
              </Button>
            </div>
          )}
          {p.search && (
            <div>
              <Chip onRemove={p.clearSearch}>Search: {p.search}</Chip>
            </div>
          )}
          {p.hint}
          {p.hud && <PerformanceHud />}
        </div>
        <MapControls
          projection={p.projection}
          onProjection={p.onProjection}
          layers={p.layers}
          onLayers={p.onLayers}
          actions={p.mapActions}
          mobile={mobile}
          classes={p.classes}
          onToggleClass={p.toggleClass}
          // The map hands its camera over first. Without a map there is none to hand.
          onSpace={p.mapActions?.space ?? p.onSpace}
          honeypot={p.honeypot}
          offered={p.offered}
        />
        {!mobile && <MapLegend honeypot={p.honeypot} />}
        {p.toast}
        <p className="map-attribution">
          <a href="https://openfreemap.org" target="_blank" rel="noreferrer">
            OpenFreeMap
          </a>{' '}
          <a href="https://www.openmaptiles.org" target="_blank" rel="noreferrer">
            © OpenMapTiles
          </a>{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap
          </a>{' '}
          ·{' '}
          <a href="https://nasa-gibs.github.io/gibs-api-docs/" target="_blank" rel="noreferrer">
            Imagery: NASA
          </a>{' '}
          ·{' '}
          <a href="https://db-ip.com" target="_blank" rel="noreferrer">
            IP geolocation by DB-IP
          </a>{' '}
          · <a href="/about#sources">All sources</a>
        </p>
      </section>
      {desktop && hasSelection && (
        <aside className="desktop-panel" aria-label="Record">
          {p.panel}
        </aside>
      )}
      {tablet && feedShown && (
        <Drawer side="left" label="Feed">
          {p.feed}
        </Drawer>
      )}
      {tablet &&
        hasSelection &&
        (portrait ? (
          <aside className="portrait-panel" aria-label="Record">
            {p.panel}
          </aside>
        ) : (
          <Drawer side="right" label="Record">
            {p.panel}
          </Drawer>
        ))}
      {mobile && (
        <BottomSheet
          tour="feed"
          snap={p.snap}
          // Pulling an open record all the way down closes it.
          onSnap={(next) => (hasSelection && next === 'peek' ? p.closePanel() : p.onSnap(next))}
          label={hasSelection ? 'Record' : 'Feed'}
        >
          {p.panel || p.feed}
        </BottomSheet>
      )}
    </main>
  );
}
