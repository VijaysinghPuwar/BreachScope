// Real pictures of the planets, moons and galaxies, made ready for WebGL. Each is
// downloaded the first time its subject comes into view and then kept.
// scripts/build-imagery.mjs makes the files; src/data/credits.ts says whose they are.

import * as THREE from 'three';

const FILES = import.meta.glob<string>('./assets/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** The address of a picture, or undefined where nobody has photographed one. */
export const pictureOf = (name: string): string | undefined => FILES[`./assets/${name}.webp`];

const cache = new Map<string, Promise<ImageBitmap>>();

export function loadPicture(url: string): Promise<ImageBitmap> {
  let promise = cache.get(url);
  if (!promise) {
    promise = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return response.blob();
      })
      // Decoded off the main thread, and flipped there because WebGL reads upwards.
      .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }));
    cache.set(url, promise);
    promise.catch(() => cache.delete(url));
  }
  return promise;
}

export function toTexture(image: TexImageSource & { width: number }): THREE.Texture {
  const texture = new THREE.Texture(image as HTMLCanvasElement);
  // An ImageBitmap was flipped when it was made; a canvas still needs it.
  texture.flipY = !(typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
