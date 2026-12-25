import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { homeView } from '../map/camera';
import { dot, length, normalize, sub } from '../space/astro';
import { computeWorld } from '../space/world';
import { split, type Picture } from './decode';
import { detailFor } from './imagery';
import { UNKNOWN_LY, unpackStars } from './stars';
import { siderealDeg, sunPoint, toLngLat, toUnit, type Vec3 } from './sun';
import { mapView, outlineRadius, project, radiusAt, zoomAt } from './view';

describe('where the Sun is', () => {
  it('stands over the tropics at the solstices and the equator at the equinox', () => {
    expect(sunPoint(Date.UTC(2026, 5, 21, 8, 24)).lat).toBeCloseTo(23.44, 1);
    expect(sunPoint(Date.UTC(2026, 11, 21, 20, 50)).lat).toBeCloseTo(-23.44, 1);
    expect(Math.abs(sunPoint(Date.UTC(2026, 2, 20, 14, 46)).lat)).toBeLessThan(0.05);
  });
  it('is over Greenwich near noon, within the equation of time', () => {
    for (let month = 0; month < 12; month++)
      expect(Math.abs(sunPoint(Date.UTC(2026, month, 15, 12)).lng)).toBeLessThan(4.2);
  });
  // The map and the space view must light the same side of the same Earth. The space
  // view keeps the axes of the year 2000. Precession turns them by up to 0.0153 degrees
  // a year, and nothing else may be left between the two.
  it('agrees with the space view', () => {
    for (const time of [
      Date.UTC(2000, 0, 1, 12),
      Date.UTC(2024, 1, 3, 4),
      Date.UTC(2026, 6, 8, 19),
      Date.UTC(2030, 10, 30),
    ]) {
      const world = computeWorld(new Date(time));
      const { x, y, z } = world.axes.get('earth')!;
      const sun = normalize(sub(world.positions.get('sun')!, world.positions.get('earth')!));
      const from = toLngLat([-dot(sun, z), dot(sun, y), dot(sun, x)] as Vec3);
      const { lng, lat } = sunPoint(time);
      const years = (time - Date.UTC(2000, 0, 1, 12)) / 31_557_600_000;
      const precession = 0.0153 * years + 0.02;
      expect(Math.abs(from.lat - lat)).toBeLessThan(precession);
      expect(Math.abs(((from.lng - lng + 540) % 360) - 180)).toBeLessThan(precession);
    }
  });
  it('turns a place into a direction and back', () => {
    for (const [lng, lat] of [
      [-122, 37],
      [179.9, -60],
      [0, 0],
      [90, 12],
    ] as const) {
      const back = toLngLat(toUnit(lng, lat));
      expect(back.lng).toBeCloseTo(lng, 9);
      expect(back.lat).toBeCloseTo(lat, 9);
    }
  });
  it('turns the stars once in a sidereal day', () => {
    const day = 86_164_090.5;
    const start = Date.UTC(2026, 0, 1);
    expect(siderealDeg(start + day)).toBeCloseTo(siderealDeg(start), 3);
  });
});

describe("the map's camera", () => {
  const camera = (width: number, height: number, sheet = 0) => ({
    ...homeView('Globe', width, height, sheet),
    fov: 36.87,
    width,
    height,
    padding: { bottom: sheet },
  });
  const at = (width: number, height: number, sheet = 0) => {
    const { center, ...rest } = camera(width, height, sheet);
    return mapView({ lng: center[0], lat: center[1], ...rest });
  };

  it('puts the place it looks at in the middle of the free area', () => {
    for (const [width, height, sheet] of [
      [1440, 860, 0],
      [390, 700, 136],
    ] as const) {
      const middle = project(at(width, height, sheet), toUnit(25, 28))!;
      expect(middle.x).toBeCloseTo(width / 2, 6);
      expect(middle.y).toBeCloseTo((height - sheet) / 2, 6);
    }
  });
  it('draws the globe as large as the opening view asks for', () => {
    expect(outlineRadius(at(1440, 860)) * 2).toBeCloseTo(0.92 * 860, 0);
    expect(outlineRadius(at(390, 700, 136)) * 2).toBeCloseTo(0.92 * 390, 0);
  });
  it('shows north up and east to the right', () => {
    const view = at(1440, 860);
    expect(project(view, toUnit(25, 40))!.y).toBeLessThan(view.y);
    expect(project(view, toUnit(40, 28))!.x).toBeGreaterThan(view.x);
  });
  it('converts between zoom and size', () => {
    for (const lat of [0, 28, -70]) expect(zoomAt(radiusAt(2.3, lat), lat)).toBeCloseTo(2.3, 12);
  });
});

describe('pictures', () => {
  it('keeps the brightness of every pixel and the colour of every block', () => {
    const [width, height] = [8, 4];
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++)
      rgba.set(i % width < 4 ? [200, 60, 20, 255] : [30, 90, 220, 255], i * 4);
    const out: Picture = {
      luma: { width, height, data: new Uint8Array(32) },
      chroma: { width: 2, height: 1, data: new Uint8Array(4) },
    };
    split(rgba, 0, width, out);
    // The same sums the shader does.
    const colour = (x: number, block: number) => {
      const y = out.luma.data[x]!;
      const b = y + 1.772 * (out.chroma!.data[block * 2]! - 128);
      const r = y + 1.402 * (out.chroma!.data[block * 2 + 1]! - 128);
      return [r, (y - 0.299 * r - 0.114 * b) / 0.587, b];
    };
    for (const [x, block, wanted] of [
      [0, 0, [200, 60, 20]],
      [7, 1, [30, 90, 220]],
    ] as const)
      colour(x, block).forEach((value, i) => expect(Math.abs(value - wanted[i]!)).toBeLessThan(3));
  });
  it('asks for no more detail than the screen shows or the device may have', () => {
    expect(detailFor(1500, 8192)).toBe(2048);
    expect(detailFor(4800, 8192)).toBe(4096);
    expect(detailFor(20_000, 8192)).toBe(8192);
    expect(detailFor(20_000, 2048)).toBe(2048);
  });
});

describe('the star catalogue', () => {
  const file = readFileSync('src/earth/assets/stars.bin');
  const stars = unpackStars(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  const nearest = (ra: number, dec: number) => {
    const wanted: Vec3 = [
      Math.cos((ra * Math.PI) / 180) * Math.cos((dec * Math.PI) / 180),
      Math.sin((ra * Math.PI) / 180) * Math.cos((dec * Math.PI) / 180),
      Math.sin((dec * Math.PI) / 180),
    ];
    let best = 0;
    let gap = Infinity;
    for (let i = 0; i < stars.count; i++) {
      const apart = length(
        sub([...stars.direction.slice(i * 3, i * 3 + 3)] as unknown as Vec3, wanted),
      );
      if (apart < gap) [gap, best] = [apart, i];
    }
    // The chord is as good as the angle this close, and keeps its digits.
    return { angle: (gap * 180) / Math.PI, star: best };
  };

  it('holds every star the eye can see, each in a real direction', () => {
    expect(stars.count).toBe(8_920);
    for (let i = 0; i < stars.count; i += 97)
      expect(length([...stars.direction.slice(i * 3, i * 3 + 3)] as unknown as Vec3)).toBeCloseTo(
        1,
        3,
      );
    expect(Math.max(...stars.distance)).toBeGreaterThanOrEqual(UNKNOWN_LY);
  });
  it('has Sirius, Vega and Betelgeuse where they belong', () => {
    for (const [ra, dec, far, magnitude] of [
      [101.287, -16.716, 8.6, -1.46],
      [279.235, 38.784, 25, 0.03],
      [88.793, 7.407, 498, 0.45],
    ] as const) {
      const { angle, star } = nearest(ra, dec);
      expect(angle).toBeLessThan(0.05);
      expect(Math.abs(stars.distance[star]! / far - 1)).toBeLessThan(0.02);
      expect(stars.magnitude[star]).toBeCloseTo(magnitude, 1);
    }
  });
  it('shows hot stars blue and cool stars orange', () => {
    const colour = (ra: number, dec: number) => {
      const { star } = nearest(ra, dec);
      return [...stars.colour.slice(star * 3, star * 3 + 3)] as [number, number, number];
    };
    const [rigelRed, , rigelBlue] = colour(78.634, -8.202);
    const [red, , blue] = colour(88.793, 7.407);
    expect(rigelBlue).toBeGreaterThan(rigelRed);
    expect(red).toBeGreaterThan(blue);
  });
});
