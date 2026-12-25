import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { equatorialToEcliptic, equatorialUnit, toThree } from './astro';
import { PICTURE_LY, sampleGalaxy, unpackSurvey } from './galaxy';

describe('the surveyed universe', () => {
  it('places an object where the sky maths of the rest of the scene does', () => {
    const [ra, dec, distance] = [187.7, 12.4, 2_440];
    const direction = equatorialUnit(ra, dec);
    const bytes = new DataView(new ArrayBuffer(8));
    direction.forEach((v, i) => bytes.setInt16(i * 2, Math.round(v * 32767), true));
    bytes.setUint16(6, Math.round(Math.log10(distance) * 13_000), true);
    const { position } = unpackSurvey(bytes.buffer);
    toThree(equatorialToEcliptic(direction)).forEach((v, i) =>
      expect(Math.abs(position[i]! - v * distance)).toBeLessThan(1),
    );
  });
  it('holds 27,000 objects inside the observable universe, redder with distance', () => {
    const file = readFileSync('src/space/assets/survey.bin');
    const { position, colour } = unpackSurvey(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
    );
    expect(position.length).toBe(27_000 * 3);
    const warmth = { near: 0, far: 0 };
    const count = { near: 0, far: 0 };
    for (let i = 0; i < 27_000; i++) {
      const at = Math.hypot(position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!);
      expect(at).toBeLessThan(46_500);
      const side = at < 3_000 ? 'near' : 'far';
      warmth[side] += colour[i * 3]! - colour[i * 3 + 2]!;
      count[side]++;
    }
    expect(warmth.far / count.far).toBeGreaterThan(warmth.near / count.near + 50);
  });
});

describe('the Milky Way', () => {
  it('puts its stars where the picture is bright, and the same ones every time', () => {
    const size = 32;
    const picture = new Uint8ClampedArray(size * size * 4);
    // One bright block, up and to the left: towards the centre, at longitude 90.
    for (let v = 4; v < 8; v++)
      for (let u = 2; u < 6; u++) picture.set([255, 240, 220, 255], (v * size + u) * 4);
    const cloud = sampleGalaxy(picture, size, 500);
    for (let i = 0; i < 500; i++) {
      const [x, y, z] = cloud.position.subarray(i * 3, i * 3 + 3) as unknown as [
        number,
        number,
        number,
      ];
      expect(x / PICTURE_LY).toBeGreaterThanOrEqual(0.25);
      expect(x / PICTURE_LY).toBeLessThanOrEqual(0.375);
      expect(z / PICTURE_LY).toBeGreaterThanOrEqual(-0.4376);
      expect(z / PICTURE_LY).toBeLessThanOrEqual(-0.3124);
      expect(Math.abs(y)).toBeLessThan(1_500);
    }
    expect(sampleGalaxy(picture, size, 500)).toEqual(cloud);
  });
});
