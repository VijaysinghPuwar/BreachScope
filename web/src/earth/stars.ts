// The 8,920 stars a person can see without a telescope, from the HYG catalogue:
// real directions, distances, brightness and colour. scripts/build-imagery.mjs
// packs them ten bytes each.

import url from './assets/stars.bin?url';

export interface Stars {
  count: number;
  /** Unit vectors, J2000 equatorial: x to the March equinox, z to the north pole. */
  direction: Float32Array<ArrayBuffer>;
  /** Light-years. Stars with no measured distance sit at UNKNOWN_LY. */
  distance: Float32Array<ArrayBuffer>;
  /** As seen from Earth. Smaller is brighter. */
  magnitude: Float32Array<ArrayBuffer>;
  /** Red, green and blue from 0 to 1. */
  colour: Float32Array<ArrayBuffer>;
}

export const UNKNOWN_LY = 3_000;
const LY_PER_PARSEC = 3.26156;
const BYTES = 10;

/** B-V colour index to temperature (Ballesteros 2012), then to a screen colour. */
export function starColour(index: number): [number, number, number] {
  const kelvin = 4600 * (1 / (0.92 * index + 1.7) + 1 / (0.92 * index + 0.62));
  const t = Math.min(300, Math.max(26, kelvin / 100));
  const clamp = (x: number) => Math.min(1, Math.max(0, x / 255));
  // Tanner Helland's fit to the blackbody curve.
  return [
    t <= 66 ? 1 : clamp(329.7 * (t - 60) ** -0.1332),
    t <= 66 ? clamp(99.47 * Math.log(t) - 161.12) : clamp(288.12 * (t - 60) ** -0.0755),
    t >= 66 ? 1 : clamp(138.52 * Math.log(t - 10) - 305.04),
  ];
}

export function unpackStars(buffer: ArrayBuffer): Stars {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / BYTES);
  const stars: Stars = {
    count,
    direction: new Float32Array(count * 3),
    distance: new Float32Array(count),
    magnitude: new Float32Array(count),
    colour: new Float32Array(count * 3),
  };
  for (let i = 0; i < count; i++) {
    const at = i * BYTES;
    for (let axis = 0; axis < 3; axis++)
      stars.direction[i * 3 + axis] = view.getInt16(at + axis * 2, true) / 32767;
    const far = view.getUint16(at + 6, true);
    stars.distance[i] = far ? 10 ** ((far - 1) / 13_000) * LY_PER_PARSEC : UNKNOWN_LY;
    stars.magnitude[i] = view.getUint8(at + 8) / 31 - 1.5;
    stars.colour.set(starColour(view.getUint8(at + 9) / 106 - 0.4), i * 3);
  }
  return stars;
}

let loading: Promise<Stars> | undefined;
export function loadStars(): Promise<Stars> {
  loading ??= fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`stars: ${response.status}`);
      return response.arrayBuffer();
    })
    .then(unpackStars);
  loading.catch(() => (loading = undefined));
  return loading;
}
