// Draws and samples off the main thread, so the space view never freezes the page.

import { sampleGalaxy } from './galaxy';
import { planetTexture, saturnRingTexture } from './textures';
import type { Work } from './work';

async function run(work: Work) {
  if (work.kind === 'milky-way') {
    const response = await fetch(work.url);
    if (!response.ok) throw new Error(`milky way: ${response.status}`);
    const image = await createImageBitmap(await response.blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const cloud = sampleGalaxy(data, image.width, work.count);
    return { result: cloud, transfer: [cloud.position.buffer, cloud.colour.buffer] };
  }
  const canvas = work.kind === 'ring' ? saturnRingTexture() : planetTexture(work.skin);
  const bitmap = await createImageBitmap(canvas, { imageOrientation: 'flipY' });
  return { result: bitmap, transfer: [bitmap] };
}

self.onmessage = async (event: MessageEvent<{ id: number; work: Work }>) => {
  const { id, work } = event.data;
  try {
    const { result, transfer } = await run(work);
    self.postMessage({ id, result }, { transfer });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};
