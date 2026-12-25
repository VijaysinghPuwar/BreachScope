// NASA's Blue Marble by day and Black Marble by night, in steps of detail.
// scripts/build-imagery.mjs makes the files. They are decoded in a worker.

import day2048 from './assets/day-2048.webp?url';
import day4096 from './assets/day-4096.webp?url';
import day8192 from './assets/day-8192.webp?url';
import night2048 from './assets/night-2048.webp?url';
import night4096 from './assets/night-4096.webp?url';
import sky2048 from './assets/sky-2048.webp?url';
import sky4096 from './assets/sky-4096.webp?url';
import { softwareGraphics, sparing } from '../lib/device';
import { decode, type Picture, type Plane } from './decode';

export const DETAILS = [2048, 4096, 8192] as const;
export type Detail = (typeof DETAILS)[number];

export interface Imagery {
  detail: Detail;
  luma: Plane;
  chroma: Plane;
  night: Plane;
}

const FILES: Record<Detail, [day: string, night: string]> = {
  2048: [day2048, night2048],
  4096: [day4096, night4096],
  8192: [day8192, night4096],
};

let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<
  number,
  { url: string; colour: boolean; resolve(picture: Picture): void; reject(error: Error): void }
>();

function start(): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const next = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
    next.onmessage = (event: MessageEvent<{ id: number; picture?: Picture; error?: string }>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.picture) job?.resolve(event.data.picture);
      else job?.reject(new Error(event.data.error));
    };
    // The worker itself could not start: do its work here and do not try again.
    next.onerror = () => {
      next.terminate();
      worker = null;
      for (const job of waiting.values()) decode(job.url, job.colour).then(job.resolve, job.reject);
      waiting.clear();
    };
    return next;
  } catch {
    return null;
  }
}

function picture(url: string, colour: boolean): Promise<Picture> {
  if (worker === undefined) worker = start();
  if (!worker) return decode(url, colour);
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { url, colour, resolve, reject });
    worker!.postMessage({ id, url, colour });
  });
}

const cache = new Map<Detail, Promise<Imagery>>();

export function loadImagery(detail: Detail): Promise<Imagery> {
  let promise = cache.get(detail);
  if (!promise) {
    const [day, night] = FILES[detail];
    promise = Promise.all([picture(day, true), picture(night, false)]).then(([d, n]) => ({
      detail,
      luma: d.luma,
      chroma: d.chroma!,
      night: n.luma,
    }));
    cache.set(detail, promise);
    // A failed download can be tried again. The sharpest one is too large to
    // keep once it is on the graphics card.
    const forget = () => cache.delete(detail);
    promise.then(() => detail === 8192 && forget(), forget);
  }
  return promise;
}

let sky: Promise<Picture> | undefined;
/** The Milky Way without its bright stars, which are drawn as points. */
export function loadSky(): Promise<Picture> {
  sky ??= picture(sparing() || softwareGraphics() ? sky2048 : sky4096, true);
  sky.catch(() => (sky = undefined));
  return sky;
}

/** The detail that `pixels` across the whole Earth can show, within what is allowed. */
export function detailFor(pixels: number, limit: Detail): Detail {
  // A little soft is fine; the next step costs four times the memory.
  const wanted = DETAILS.find((detail) => detail * 1.25 >= pixels) ?? 8192;
  return Math.min(wanted, limit) as Detail;
}

/** How fine the pictures may get here, by memory, screen and the visitor's wish to save data. */
export function finest(gl: WebGL2RenderingContext): Detail {
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  if (sparing() || softwareGraphics()) return 2048;
  const largest = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const phone = matchMedia('(pointer: coarse)').matches;
  if (phone || (deviceMemory ?? 8) < 8 || largest < 8192) return 4096;
  return 8192;
}
