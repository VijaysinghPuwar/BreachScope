import { expect, test } from '@playwright/test';
import {
  expectFits,
  expectNoOverlap,
  expectNoViolations,
  fixture,
  mapReady,
  serve,
  sizes,
  watchErrors,
} from './helpers';

// A first visit: nothing in storage, so the hint shows.
test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixture.generated_at));
  await serve(page);
});

for (const [width, height] of [...sizes, [320, 640]] as const)
  test(`${width}x${height}: hint, full tour, and it stays dismissed`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = watchErrors(page);
    await page.goto('/');
    await mapReady(page);
    const hint = page.getByRole('region', { name: 'Getting started' });
    await expect(hint).toHaveText(/^Select a point to see its source and time\./);
    // One small card that covers little of the map and none of the controls.
    const box = (await hint.boundingBox())!;
    expect(box.width * box.height).toBeLessThan(width * height * 0.15);
    await expectNoOverlap(page);
    await expectFits(page);
    await expectNoViolations(page);

    await hint.getByRole('button', { name: 'Tour' }).click();
    const card = page.getByRole('dialog');
    await expect(card.getByRole('heading', { name: 'The map' })).toBeFocused();
    const total = Number((await card.locator('.mono').textContent())!.split(' of ')[1]);
    expect(total).toBeGreaterThanOrEqual(5);
    for (let step = 1; step < total; step++) {
      await expect(card.locator('.mono')).toHaveText(`${step} of ${total}`);
      await expect(card).toBeInViewport({ ratio: 1 });
      await card.getByRole('button', { name: 'Next' }).click();
    }
    await expect(card.getByRole('heading', { name: 'That is all' })).toBeVisible();
    await expectNoViolations(page);
    await card.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.reload();
    await mapReady(page);
    await expect(hint).toHaveCount(0);
    expect(errors).toEqual([]);
  });

test('the console works before the hint is answered', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open feed' }).click();
  await page.locator('[data-uid="fixture-00"]').click();
  await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
  // An open record has the screen to itself.
  await expect(page.locator('.hint')).toHaveCount(0);
});

test('Skip dismisses the hint, and Guide opens the tour', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('.hint')).toHaveCount(0);
  await page.getByRole('button', { name: 'Guide' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'The map' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Guide' })).toBeFocused();
});

test('Guide on a phone shows the whole tour from any page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/about');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guide' }).click();
  await expect(page).toHaveURL(/\/$/);
  const card = page.getByRole('dialog');
  await expect(card.getByRole('heading', { name: 'The map' })).toBeVisible();
  await expect(card.locator('.mono')).toHaveText(/^1 of [56]$/);
});

test('the tour keeps pointing at its control when the window changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Tour' }).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('heading', { name: 'Search' })).toBeVisible();
  // At this step the outline surrounds the search button, wherever that is.
  const gap = () =>
    page.evaluate(() => {
      const target = document.querySelector('[data-tour="search"]')!.getBoundingClientRect();
      const outline = document.querySelector('.tour-spotlight')!.getBoundingClientRect();
      return [target.left - outline.left, outline.right - target.right].map(Math.round);
    });
  await expect.poll(gap).toEqual([4, 4]);
  for (const [width, height] of [
    [1300, 700],
    [900, 700],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(gap).toEqual([4, 4]);
    await expect(page.getByRole('dialog')).toBeInViewport({ ratio: 1 });
  }
});

test('a browser that refuses storage still gets a working page', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Denied', 'SecurityError');
      },
    });
  });
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('.hint')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a report row opens its record, with nothing on top of it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/reports');
  await page.getByRole('link', { name: 'Open in the console' }).first().click();
  await expect(page).toHaveURL(/\?event=fixture-12/);
  await expect(page.getByText('Example vendor', { exact: true })).toBeVisible();
  // A record that was linked to is the reason for the visit.
  await mapReady(page);
  await page.goto('/?event=fixture-12');
  await mapReady(page);
  await expect(page.getByRole('heading', { name: 'CVE-2026-10000' })).toBeVisible();
  await expect(page.locator('.hint')).toHaveCount(0);
  await expect(page.locator('.arrival-toast')).toHaveCount(0);
});
