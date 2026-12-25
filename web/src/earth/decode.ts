// Splits a picture into what the shader needs. Kept as three bytes of colour a
// pixel, the sharpest day image would take 180 MB of graphics memory. Eyes see
// detail in brightness, not in colour, so brightness is kept at full size and
// colour at a quarter of it: a third of the memory, and no visible difference.

export interface Plane {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
}
export interface Picture {
  /** Brightness, one byte a pixel. */
  luma: Plane;
  /** Colour difference (blue, red), two bytes a pixel, a quarter of the size. */
  chroma: Plane | null;
}

/** Rows read at a time, so a large image never needs one large buffer. */
const STRIP = 256;
export const CHROMA_STEP = 4;

type Canvas = OffscreenCanvas | HTMLCanvasElement;

function canvasOf(width: number, height: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

/** Adds one strip of RGBA pixels to the planes. */
export function split(rgba: Uint8ClampedArray, top: number, width: number, out: Picture): void {
  const { luma, chroma } = out;
  const rows = rgba.length / 4 / width;
  for (let y = 0; y < rows; y++) {
    const row = (top + y) * width;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      luma.data[row + x] = chroma
        ? 0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]! + 0.5
        : rgba[i]!;
    }
  }
  if (!chroma) return;
  const cells = CHROMA_STEP * CHROMA_STEP;
  for (let y = 0; y < rows; y += CHROMA_STEP)
    for (let x = 0; x < width; x += CHROMA_STEP) {
      let [r, g, b] = [0, 0, 0];
      for (let v = 0; v < CHROMA_STEP; v++)
        for (let u = 0; u < CHROMA_STEP; u++) {
          const i = ((y + v) * width + x + u) * 4;
          r += rgba[i]!;
          g += rgba[i + 1]!;
          b += rgba[i + 2]!;
        }
      const light = (0.299 * r + 0.587 * g + 0.114 * b) / cells;
      const at = (((top + y) / CHROMA_STEP) * chroma.width + x / CHROMA_STEP) * 2;
      chroma.data[at] = 128.5 + 0.564 * (b / cells - light);
      chroma.data[at + 1] = 128.5 + 0.713 * (r / cells - light);
    }
}

export async function decode(url: string, colour: boolean): Promise<Picture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const image = await createImageBitmap(await response.blob());
  const { width, height } = image;
  const plane = (w: number, h: number, bytes: number): Plane => ({
    width: w,
    height: h,
    data: new Uint8Array(w * h * bytes),
  });
  const out: Picture = {
    luma: plane(width, height, 1),
    chroma: colour ? plane(width / CHROMA_STEP, height / CHROMA_STEP, 2) : null,
  };
  const context = canvasOf(width, STRIP).getContext('2d', { willReadFrequently: true }) as
    OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!context) throw new Error('no 2D canvas');
  for (let top = 0; top < height; top += STRIP) {
    context.drawImage(image, 0, -top);
    split(context.getImageData(0, 0, width, STRIP).data, top, width, out);
  }
  image.close();
  return out;
}
