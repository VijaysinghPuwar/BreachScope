// Hands work to the space view's worker, or does it here in idle time where the
// browser has none. Results are kept for the whole session.

import { sampleGalaxy, type Cloud } from './galaxy';
import { planetTexture, saturnRingTexture, type DrawnSkin } from './textures';

export type Work =
  | { kind: 'planet'; skin: DrawnSkin }
  | { kind: 'ring' }
  | { kind: 'milky-way'; url: string; count: number };

type Drawn = ImageBitmap | HTMLCanvasElement;
interface Job {
  work: Work;
  resolve(result: unknown): void;
  reject(error: Error): void;
}

let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, Job>();
const done = new Map<string, Promise<unknown>>();

function start(): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const next = new Worker(new URL('./textures.worker.ts', import.meta.url), { type: 'module' });
    next.onmessage = (event: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.result) job?.resolve(event.data.result);
      else job?.reject(new Error(event.data.error ?? 'the worker failed'));
    };
    // The worker's own file could not be loaded or run. Do its work here and do
    // not try it again.
    next.onerror = () => {
      next.terminate();
      worker = null;
      for (const job of waiting.values()) here(job.work).then(job.resolve, job.reject);
      waiting.clear();
    };
    return next;
  } catch {
    return null;
  }
}

async function here(work: Work): Promise<unknown> {
  await new Promise<void>((resolve) =>
    typeof requestIdleCallback === 'function'
      ? requestIdleCallback(() => resolve())
      : setTimeout(resolve, 30),
  );
  if (work.kind === 'ring') return saturnRingTexture();
  if (work.kind === 'planet') return planetTexture(work.skin);
  const image = await createImageBitmap(await (await fetch(work.url)).blob());
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  return sampleGalaxy(data, image.width, Math.min(work.count, 20_000));
}

export function request(work: Work & { kind: 'milky-way' }): Promise<Cloud>;
export function request(work: Work & { kind: 'planet' | 'ring' }): Promise<Drawn>;
export function request(work: Work): Promise<unknown> {
  const key = JSON.stringify(work);
  let promise = done.get(key);
  if (!promise) {
    if (worker === undefined) worker = start();
    const target = worker;
    promise = target
      ? new Promise((resolve, reject) => {
          const id = nextId++;
          waiting.set(id, { work, resolve, reject });
          target.postMessage({ id, work });
        })
      : here(work);
    done.set(key, promise);
    // A failure can be tried again next time.
    promise.catch(() => done.delete(key));
  }
  return promise;
}
