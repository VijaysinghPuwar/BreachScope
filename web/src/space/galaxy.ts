// The Milky Way and the distant universe as points. No three.js here, so the
// worker that builds the Milky Way stays small.

import { random } from './random';

export interface Cloud {
  /** x, y, z in the unit the caller names. */
  position: Float32Array<ArrayBuffer>;
  /** Red, green, blue, 0 to 255. */
  colour: Uint8Array<ArrayBuffer>;
}

/** Width of the picture in light-years. The Sun is 26,000 light-years below its centre. */
export const PICTURE_LY = 119_000;
const THIN_LY = 420;
const BULGE_LY = 3_200;

/**
 * Turns the picture of the Milky Way from above into stars with height: dense and
 * bright where the picture is. x points from the Sun to the centre, y to galactic
 * north, and the centre is the origin. The picture is an artist's impression
 * from survey data, and the page says so.
 */
export function sampleGalaxy(rgba: Uint8ClampedArray, size: number, count: number): Cloud {
  const next = random(20_131_002);
  const cloud: Cloud = {
    position: new Float32Array(count * 3),
    colour: new Uint8Array(count * 3),
  };
  const bell = () => (next() + next() + next() - 1.5) * 1.15;
  for (let n = 0; n < count;) {
    const u = next() * size;
    const v = next() * size;
    const i = (Math.floor(v) * size + Math.floor(u)) * 4;
    const light = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!) / 255;
    if (light < 0.03 || next() > light ** 1.5) continue;
    // Up in the picture is towards the centre from the Sun; left is longitude 90.
    const x = (0.5 - v / size) * PICTURE_LY;
    const z = (u / size - 0.5) * PICTURE_LY;
    const bulge = Math.exp(-((Math.hypot(x, z) / 7_500) ** 2));
    cloud.position.set([x, bell() * (THIN_LY + BULGE_LY * bulge), z], n * 3);
    // Mostly the picture's colour, with single stars standing out.
    const spark = next() < 0.06 ? 1.5 : 0.55 + 0.5 * next();
    for (let c = 0; c < 3; c++)
      cloud.colour[n * 3 + c] = Math.min(255, (rgba[i + c]! / light) * (0.3 + 0.7 * light) * spark);
    n++;
  }
  return cloud;
}

const TILT = (23.4392911 * Math.PI) / 180;

/**
 * Galaxies and quasars measured by the Sloan survey: real directions and
 * distances, in millions of light-years, in three.js space. Light from further
 * away is stretched more towards red, and the colours follow that.
 */
export function unpackSurvey(buffer: ArrayBuffer): Cloud {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / 8);
  const cloud: Cloud = {
    position: new Float32Array(count * 3),
    colour: new Uint8Array(count * 3),
  };
  const near = [176, 205, 255];
  const middle = [255, 226, 178];
  const far = [255, 112, 74];
  for (let n = 0; n < count; n++) {
    const [x, y, z] = [0, 2, 4].map((at) => view.getInt16(n * 8 + at, true) / 32767) as [
      number,
      number,
      number,
    ];
    const distance = 10 ** (view.getUint16(n * 8 + 6, true) / 13_000);
    // Equatorial to ecliptic, then to three.js, where the ecliptic's north is up.
    const flat = y * Math.cos(TILT) + z * Math.sin(TILT);
    const up = z * Math.cos(TILT) - y * Math.sin(TILT);
    cloud.position.set([x * distance, up * distance, -flat * distance], n * 3);
    const t = Math.min(1, distance / 22_000);
    const [from, to, k] = t < 0.35 ? [near, middle, t / 0.35] : [middle, far, (t - 0.35) / 0.65];
    for (let c = 0; c < 3; c++) cloud.colour[n * 3 + c] = from[c]! + (to[c]! - from[c]!) * k;
  }
  return cloud;
}
