import { expect, test } from '@playwright/test';
import { expectFits, fixture, map, openFeed, serve } from './helpers';

// The journeys that matter most, in every browser engine (see playwright.config.ts).

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`${width}x${height}: read a record, search, replay, reports, space and back`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await serve(page);
    const crashes: string[] = [];
    page.on('pageerror', (error) => crashes.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible();

    // The map draws wherever the browser offers WebGL, and says so where it does not.
    const webgl = await page.evaluate(
      () => !!document.createElement('canvas').getContext('webgl2'),
    );
    if (webgl) await expect(map(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    else await expect(page.getByText('The map cannot be drawn', { exact: false })).toBeVisible();

    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    await page.locator('[data-uid="fixture-00"]').click();
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeInViewport();
    await expectFits(page);
    await page.getByRole('button', { name: 'Close record' }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('button', { name: 'Search records' }).click();
    await page.getByRole('textbox').fill('CVE-2026-10000');
    await page.getByRole('textbox').press('Enter');
    await expect(page.locator('.feed-row')).toHaveCount(1);
    await page.getByRole('button', { name: 'Remove filter' }).click();

    await page
      .getByRole(width < 768 ? 'button' : 'radio', { name: 'Replay', exact: true })
      .first()
      .click();
    await expect(page.getByTestId('replay-time')).toContainText('UTC');
    await page.getByRole('button', { name: 'Back to live' }).click();

    await page.getByRole('link', { name: 'Reports' }).click();
    await expect(page.getByRole('cell', { name: 'CVE-2026-10000' })).toBeVisible();
    await expectFits(page);
    await page.goBack();

    await page.getByRole('button', { name: 'Zoom out to space' }).click();
    if (webgl)
      await expect(page.getByTestId('space-view')).toHaveAttribute('data-ready', 'true', {
        timeout: 60_000,
      });
    await page.getByRole('button', { name: 'Back to map' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(crashes).toEqual([]);
    expect(fixture.events).toHaveLength(18);
  });
