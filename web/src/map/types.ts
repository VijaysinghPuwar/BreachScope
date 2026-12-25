import type { Observation, Position } from '../data/events';
export type Projection = 'Flat' | 'Globe';
/** Records found under one click, and where on the page it was. */
export interface Pick {
  events: Observation[];
  x: number;
  y: number;
}
export const layerDefinitions = [
  ['arcs', 'Arcs', 'Attacks on our own sensor'],
  ['points', 'Reported addresses', 'Dots at a city, shading for a whole country'],
  ['sensors', 'Sensors', 'Configured coordinates'],
  ['accuracy', 'Accuracy rings', 'When a source publishes a radius'],
  ['borders', 'Country borders', 'Natural Earth'],
  ['graticule', 'Graticule', 'Globe only'],
] as const;
/** Dot size on the map, by severity. Colour alone would not reach everyone. */
export const pointRadius = [3, 3.5, 4.25, 5.25, 6.25] as const;
/** Severity colours, the same as --sev-0 to --sev-4 in tokens.css. */
export const severityColours = ['#97a8bc', '#74c9a6', '#f1c453', '#f58d44', '#f7626c'] as const;
export type LayerKey = (typeof layerDefinitions)[number][0];
export type Layers = Record<LayerKey, boolean>;
export const defaultLayers: Layers = {
  arcs: true,
  points: true,
  sensors: true,
  accuracy: true,
  borders: true,
  // Off by default: seen from a pole the grid reads as a radar dish.
  graticule: false,
};
export interface MapActions {
  zoom(delta: number): void;
  reset(): void;
  /** Moves the camera to a record. Only ever called by the visitor's own click. */
  show(position: Position): void;
  /** Hands the camera to the space view. */
  space(): void;
}
