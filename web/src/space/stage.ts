// One engine for the whole session. Building it costs a moment, so it is built
// once, early, while the visitor is still reading the map, and kept.

import { SpaceEngine } from './engine';

let engine: SpaceEngine | null = null;

/** Throws where WebGL is unavailable. */
export function stage(): SpaceEngine {
  engine ??= new SpaceEngine();
  return engine;
}

/** After a lost graphics context, or an error: the next visit starts afresh. */
export function strike() {
  engine?.dispose();
  engine = null;
}

/** Gets the space view ready before anyone asks for it. */
export function warm() {
  try {
    stage().warm();
  } catch {
    // It says so itself when someone opens it.
  }
}
