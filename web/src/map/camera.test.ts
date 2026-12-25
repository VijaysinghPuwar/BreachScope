import { describe, expect, it } from 'vitest';
import { homeView, MIN_ZOOM } from './camera';

/** The radius in pixels of the globe's outline, from MapLibre's own geometry. */
function outline({ center, zoom }: ReturnType<typeof homeView>, height: number) {
  const latitude = Math.cos((center[1] * Math.PI) / 180);
  const r = (512 * 2 ** zoom) / (2 * Math.PI * latitude);
  const away = 1.5 * height;
  return (away * r) / Math.sqrt((away + r) ** 2 - r ** 2);
}

describe('opening view', () => {
  for (const [width, height, covered] of [
    [1440, 820, 0],
    [2560, 1100, 0],
    [1024, 680, 0],
    [820, 1090, 0],
    [390, 740, 136],
    [390, 740, 0],
    [844, 300, 0],
  ] as const)
    it(`fits the globe into ${width}x${height} with ${covered}px covered`, () => {
      const radius = outline(homeView('Globe', width, height, covered), height);
      expect(radius * 2).toBeCloseTo(0.92 * Math.min(width, height - covered), 0);
    });

  it('shows one flat world across, never two, and never a speck', () => {
    for (const width of [1024, 1440, 2560])
      expect(512 * 2 ** homeView('Flat', width, 800).zoom).toBeCloseTo(width, 5);
    expect(homeView('Flat', 320, 500).zoom).toBe(MIN_ZOOM);
    expect(homeView('Globe', 40, 40).zoom).toBe(MIN_ZOOM);
  });

  it('opens on land, not on the middle of an ocean', () => {
    for (const projection of ['Globe', 'Flat'] as const) {
      const [lon, lat] = homeView(projection, 390, 700).center;
      expect(lon).toBeGreaterThan(0);
      expect(lon).toBeLessThan(80);
      expect(lat).toBeGreaterThan(15);
      expect(lat).toBeLessThan(45);
    }
  });
});
