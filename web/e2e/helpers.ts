import { expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fixture from '../src/test/fixtures/live.json' with { type: 'json' };

export { fixture };
export type Snapshot = typeof fixture;

export const sizes = [
  [1440, 900],
  [1024, 768],
  [820, 1180],
  [390, 844],
] as const;

/** CI renders WebGL in software, so the first frame can take a while. */
export const MAP = { timeout: 30_000 };

/** Collects everything that should never happen; assert it is empty at the end. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Serves a snapshot. `reply` can be changed between polls. */
export async function serve(page: Page, snapshot: unknown = fixture) {
  const api = { snapshot, status: 200, headers: {} as Record<string, string>, polls: 0 };
  await page.route('**/api/live', (route) => {
    api.polls++;
    return route.fulfill({
      status: api.status,
      headers: { 'X-Request-ID': 'e2e-request', ...api.headers },
      ...(api.status === 304 ? {} : { json: api.status === 200 ? api.snapshot : {} }),
    });
  });
  return api;
}

/** Street tiles that are empty, so a journey does not depend on the tile server. */
export async function emptyTiles(page: Page) {
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.request().url().endsWith('/planet')
      ? route.fulfill({
          json: { tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'] },
        })
      : route.fulfill({ status: 200, body: '' }),
  );
}

export const map = (page: Page) => page.getByTestId('map-canvas');

export async function mapReady(page: Page) {
  await expect(map(page)).toHaveAttribute('data-ready', 'true', MAP);
}

/** The app polls at once when its tab becomes visible, which stands in for the 60 s wait. */
export async function poll(page: Page) {
  const response = page.waitForResponse('**/api/live');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await response;
}

export async function openFeed(page: Page) {
  const button = page.getByRole('button', { name: 'Open feed', exact: true });
  if (await button.isVisible()) await button.click();
  else await page.getByRole('button', { name: 'Resize sheet, peek' }).click();
}

export async function expectNoViolations(page: Page) {
  const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
  const { violations } = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
}

/** Nothing scrolls sideways and nothing in the header is cut off. */
export async function expectFits(page: Page) {
  const wide = await page.evaluate(() =>
    [
      'html',
      '.topbar',
      '.topbar-end',
      '.topbar-tools',
      '.tabbar',
      '.timeline',
      '.feed',
      '.event-panel',
    ]
      .flatMap((selector) =>
        [...document.querySelectorAll(selector)].map((el) => ({ selector, el })),
      )
      .filter(({ el }) => el.scrollWidth > el.clientWidth + 1)
      .map(({ selector, el }) => `${selector} ${el.scrollWidth} > ${el.clientWidth}`),
  );
  expect(wide).toEqual([]);
}

/** The controls floating over the map never sit on top of each other. */
export async function expectNoOverlap(page: Page) {
  const overlaps = await page.evaluate(() => {
    const boxes = [
      '.wordmark',
      '.topbar-tools',
      '.topbar-end',
      '.map-controls-top',
      '.map-zoom',
      '.notices > *',
      '.map-legend',
      '.map-attribution',
      '.arrival-toast',
      '.bottom-sheet',
      '.drawer',
      '.portrait-panel',
      '.timeline',
      '.timeline-toggle',
      '.tabbar',
    ].flatMap((selector) =>
      [...document.querySelectorAll(selector)]
        .map((el) => ({ selector, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.height > 0),
    );
    // An open record or feed is meant to cover what is under it.
    const covers = /drawer|portrait-panel|bottom-sheet/;
    return boxes.flatMap((a, i) =>
      boxes.slice(i + 1).flatMap((b) => {
        if (covers.test(a.selector) || covers.test(b.selector)) return [];
        const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        return x > 1 && y > 1 ? [`${a.selector} over ${b.selector}`] : [];
      }),
    );
  });
  expect(overlaps).toEqual([]);
}
