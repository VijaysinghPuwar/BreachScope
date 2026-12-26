import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';

/** The line layer fed by each source that is empty most of the time. */
const LINES: Record<string, string> = {
  'arc-lines': 'arcs',
  'arc-heads': 'arc-heads',
  arrivals: 'arrival-ripple',
  focus: 'accuracy',
};

/**
 * Gives the map its records and hides line layers that have nothing to draw.
 * MapLibre outlines every tile twice a frame for each source with a visible line
 * layer, even an empty one. Four of those were a third of a whole frame.
 */
export class Drawing {
  private readonly wanted = new globalThis.Map<string, boolean>();
  private readonly filled = new Set<string>();

  constructor(private readonly map: Map) {}

  setData(source: string, data: FeatureCollection) {
    (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
    const line = LINES[source];
    if (!line) return;
    // The ring and the label of an open record share a source with its accuracy.
    const some = data.features.some(
      ({ properties }) => source !== 'focus' || properties?.kind === 'accuracy',
    );
    if (some) this.filled.add(line);
    else this.filled.delete(line);
    this.apply(line);
  }

  /** What the visitor has switched on. */
  show(visibility: Record<string, boolean>) {
    for (const [id, visible] of Object.entries(visibility)) {
      this.wanted.set(id, visible);
      this.apply(id);
    }
  }

  private apply(id: string) {
    if (!this.map.getLayer(id)) return;
    const empty = Object.values(LINES).includes(id) && !this.filled.has(id);
    const visible = (this.wanted.get(id) ?? true) && !empty;
    this.map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }
}
