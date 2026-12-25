import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { Feature } from 'geojson';
import { eventMs, type Observation } from '../data/events';
import { circlePolygon, splitAntimeridian } from '../lib/geometry';

/** How long one ripple takes to spread and fade. */
const RIPPLE_MS = 2200;
/** How far it spreads over the Earth's surface before it is gone. */
const RIPPLE_KM = 500;
/** A poll can bring hundreds of records. The newest few show that something arrived. */
const MAX = 8;
const GAP_MS = 250;

interface Ripple {
  uid: string;
  coordinates: [number, number];
  severity: number;
  start: number;
}

/**
 * Draws one ripple where a record that just arrived is located. Nothing
 * ripples on first load or between polls, so movement always means news.
 */
export class Arrivals {
  private ripples: Ripple[] = [];
  private frame = 0;

  constructor(
    private map: Map,
    private quiet: () => boolean,
    /** Arrivals already shown before this map existed. */
    private seen: ReadonlySet<string>,
  ) {}

  /** Call after every poll with the records now shown and the ids that are new. */
  update(events: Observation[], newIds: ReadonlySet<string>) {
    // A record hidden by a filter takes its ripple with it.
    if (this.ripples.length) {
      const shown = new Set(events.map((event) => event.event_uid));
      this.ripples = this.ripples.filter((ripple) => shown.has(ripple.uid));
    }
    if (newIds === this.seen) return;
    this.seen = newIds;
    if (!newIds.size || this.quiet()) return;
    const now = performance.now();
    this.ripples = events
      .filter((event) => newIds.has(event.event_uid) && event.coordinates && !event.pair)
      .sort((a, b) => eventMs(b) - eventMs(a))
      .slice(0, MAX)
      .map((event, i) => ({
        uid: event.event_uid,
        coordinates: event.coordinates!,
        severity: event.severity,
        start: now + i * GAP_MS,
      }));
    if (this.ripples.length && !this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    if (this.quiet()) this.ripples = [];
    this.ripples = this.ripples.filter((ripple) => now - ripple.start < RIPPLE_MS);
    const features: Feature[] = [];
    for (const ripple of this.ripples) {
      if (now < ripple.start) continue;
      // 0 to 1 across its life, eased out so it slows as it spreads.
      const progress = 1 - (1 - (now - ripple.start) / RIPPLE_MS) ** 3;
      // Drawn in kilometres on the sphere, so it curves with the globe.
      const ring = circlePolygon(ripple.coordinates, Math.max(1, progress * RIPPLE_KM), 64);
      features.push({
        type: 'Feature',
        properties: { severity: ripple.severity, progress },
        geometry: splitAntimeridian(ring.coordinates[0] as [number, number][]),
      });
    }
    (this.map.getSource('arrivals') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features,
    });
    if (this.ripples.length) this.frame = requestAnimationFrame(this.tick);
  };

  destroy() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.ripples = [];
  }
}
