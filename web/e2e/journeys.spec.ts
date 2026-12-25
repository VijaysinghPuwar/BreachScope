import { expect, test, type Page } from '@playwright/test';
import {
  emptyTiles,
  expectFits,
  expectNoOverlap,
  expectNoViolations,
  fixture,
  map,
  mapReady,
  openFeed,
  poll,
  serve,
  watchErrors,
} from './helpers';

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
/** Software WebGL takes its time over a first frame. */
const MAP = { timeout: 30_000 };
const row = (page: Page, uid: string) => page.locator(`.feed-row[data-uid="${uid}"]`);
const record = (page: Page) => page.locator('.event-panel');

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(fixture.generated_at));
  await emptyTiles(page);
});

test.describe('addresses and history', () => {
  test('back and forward move between pages and records', async ({ page }) => {
    await serve(page);
    const errors = watchErrors(page);
    await page.goto('/');
    await page.getByRole('link', { name: 'Reports' }).click();
    await expect(page).toHaveTitle('BreachScope | Reports');
    await expect(page.locator('main')).toBeFocused();
    await page.getByRole('link', { name: 'Open in the console' }).nth(1).click();
    await expect(page.getByRole('heading', { name: 'CVE-2026-10001' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: 'CVE-2026-10001' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'CVE-2026-10001' })).toBeVisible();
    // Closing it clears the address, so a refresh does not bring it back.
    await page.getByRole('button', { name: 'Close record' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(errors).toEqual([]);
  });

  test('moving between pages does not reload the app or lose the feed', async ({ page }) => {
    const api = await serve(page);
    await page.goto('/');
    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    for (const name of ['Reports', 'Status', 'About', 'Console'])
      await page.getByRole('link', { name, exact: true }).click();
    await expect(page.locator('.feed-row')).toHaveCount(18);
    expect(api.polls).toBe(1);
  });

  test('an unknown page and a record that is gone both say so', async ({ page }) => {
    await serve(page);
    await page.goto('/investigations');
    await expect(page.getByRole('heading', { name: 'This page does not exist.' })).toBeVisible();
    await expect(page).toHaveTitle('BreachScope | Page not found');
    await expectNoViolations(page);
    await page.goto('/?event=no-such-record');
    const notice = page.getByText('That record is no longer in the live feeds.');
    await expect(notice).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test('an open record survives a filter and a poll that drops it', async ({ page }) => {
    const api = await serve(page);
    await page.goto('/?event=fixture-00');
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
    await page.getByRole('button', { name: 'Indicators' }).click();
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
    api.snapshot = { ...fixture, events: fixture.events.slice(1) };
    await poll(page);
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
  });

  test('Replay on a phone works from any page', async ({ page }) => {
    await page.setViewportSize(phone);
    await serve(page);
    await page.goto('/reports');
    await page.getByRole('button', { name: 'Replay' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('region', { name: 'Replay of the last 24 hours' })).toBeVisible();
    // Live means live, also after a look at another page.
    await page.getByRole('link', { name: 'Reports' }).click();
    await page.getByRole('link', { name: 'Live', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('region', { name: /Replay/ })).toHaveCount(0);
  });
});

test.describe('keyboard', () => {
  test('Escape closes one layer at a time', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await openFeed(page);
    await row(page, 'fixture-00').click();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible();
    await expect(page.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Back to where it was before the search.
    await expect(row(page, 'fixture-00')).toBeFocused();
    await expect(record(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(record(page)).toHaveCount(0);
    await expect(page.locator('.feed')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.feed')).toHaveCount(0);
  });

  test('shortcuts work on the console and nowhere else', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await expect(map(page)).toHaveAttribute('data-projection', 'Globe');
    await page.keyboard.press('g');
    await expect(map(page)).toHaveAttribute('data-projection', 'Flat');
    await page.keyboard.press('Control+k');
    await page.keyboard.type('gjk');
    await expect(page.getByRole('textbox')).toHaveValue('gjk');
    await expect(map(page)).toHaveAttribute('data-projection', 'Flat');
    await expect(record(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.goto('/about');
    await page.keyboard.press('j');
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/about$/);
  });

  test('J and K follow the order on screen and stop at its ends', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await openFeed(page);
    await page.getByRole('combobox', { name: 'Sort records' }).selectOption('Severity');
    const order = await page
      .locator('.feed-row')
      .evaluateAll((rows) => rows.map((el) => (el as HTMLElement).dataset.uid!));
    const severity = new Map(fixture.events.map((e) => [e.event_uid, e.severity]));
    const levels = order.map((uid) => severity.get(uid)!);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
    // The select keeps J for itself, as any form field should.
    await page.getByRole('heading', { name: 'Feed' }).click();
    await page.getByRole('combobox', { name: 'Sort records' }).blur();
    const selected = page.locator('.feed-row.selected');
    await page.keyboard.press('k');
    await expect(selected).toHaveAttribute('data-uid', order[0]!);
    await page.keyboard.press('j');
    await expect(selected).toHaveAttribute('data-uid', order[1]!);
    for (let i = 0; i < order.length + 3; i++) await page.keyboard.press('j');
    await expect(selected).toHaveAttribute('data-uid', order.at(-1)!);
    await expect(selected).toBeInViewport();
  });

  test('closing a record returns focus to the row that opened it', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await openFeed(page);
    await row(page, 'fixture-09').focus();
    await page.keyboard.press('Enter');
    await expect(record(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row(page, 'fixture-09')).toBeFocused();
  });

  test('the whole console can be used without a mouse', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    const tabTo = async (name: string) => {
      const target = page.getByRole('button', { name, exact: true });
      for (let i = 0; i < 40; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) return;
        await page.keyboard.press('Tab');
      }
      throw new Error(`${name} is not reachable with Tab`);
    };
    await tabTo('Open feed');
    await page.keyboard.press('Enter');
    await tabTo('Pause feed');
    for (let i = 0; i < 10 && !(await page.locator('.feed-row:focus').count()); i++)
      await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(record(page)).toBeVisible();
    await expect(page.locator('.feed-row.selected')).toHaveCount(1);
  });
});

test.describe('map', () => {
  /** Puts São Paulo, where four records share one point, in the middle of the free map. */
  async function centreOnStack(page: Page) {
    await serve(page);
    await page.goto('/?event=fixture-00');
    await mapReady(page);
    await page.getByRole('button', { name: 'Show on map' }).click();
    await page.getByRole('button', { name: 'Close record' }).click();
    const box = (await map(page).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  }
  /** Clicks until the records there are drawn, which takes software WebGL a while. */
  async function clickStack(page: Page, [x, y]: readonly [number, number]) {
    const picker = page.getByRole('dialog', { name: '4 records here' });
    await expect(async () => {
      await page.mouse.click(x, y);
      await expect(picker).toBeVisible({ timeout: 1_000 });
    }).toPass();
    return picker;
  }

  for (const projection of ['Globe', 'Flat'] as const)
    test(`${projection}: every record under a crowded point can be reached`, async ({ page }) => {
      const at = await centreOnStack(page);
      if (projection === 'Flat') await page.keyboard.press('g');
      const hover = page.locator('.map-hover');
      await expect(async () => {
        await page.mouse.move(at[0] - 60, at[1] - 60);
        await page.mouse.move(...at);
        await expect(hover).toContainText('3 more here', { timeout: 1_000 });
      }).toPass();
      await expect(hover).toContainText('São Paulo');
      const picker = await clickStack(page, at);
      await expect(picker.getByRole('button')).toHaveCount(4);
      await expectNoViolations(page);
      await picker.getByRole('button', { name: /192\.0\.2\.7/ }).click();
      await expect(page.getByRole('heading', { name: '192.0.2.7' })).toBeVisible();
      await expect(picker).toHaveCount(0);
    });

  test('a lost graphics context shows the way out, then comes back with its records', async ({
    page,
  }) => {
    const at = await centreOnStack(page);
    await page.evaluate(() => {
      const gl = document
        .querySelector<HTMLCanvasElement>('.maplibregl-canvas')!
        .getContext('webgl2')!;
      const lose = gl.getExtension('WEBGL_lose_context')!;
      (window as unknown as { lose: WEBGL_lose_context }).lose = lose;
      lose.loseContext();
    });
    const failure = page.getByText('The map cannot be drawn on this device.', { exact: false });
    await expect(failure).toBeVisible();
    await page.evaluate(() =>
      (window as unknown as { lose: WEBGL_lose_context }).lose.restoreContext(),
    );
    await expect(failure).toHaveCount(0);
    await clickStack(page, at);
  });

  test('without WebGL the feed, search and Space still give a way forward', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
        return type.startsWith('webgl') ? null : original.call(this, type as '2d');
      } as typeof original;
    });
    const crashes: string[] = [];
    page.on('pageerror', (error) => crashes.push(error.message));
    await serve(page);
    await page.goto('/');
    await expect(
      page.getByText('The map cannot be drawn on this device.', { exact: false }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Open the feed' }).click();
    await row(page, 'fixture-00').click();
    await expect(record(page)).toBeVisible();
    await expectNoViolations(page);
    await page.goto('/space');
    await expect(page.getByRole('alert')).toContainText(
      "This device can't draw the 3D space view.",
    );
    await expectNoViolations(page);
    await page.getByRole('button', { name: 'Back to map' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(crashes).toEqual([]);
  });

  test('a map that cannot be downloaded says so, and Reload brings it back', async ({ page }) => {
    await serve(page);
    await page.route('**/assets/MapCanvas-*.js', (route) => route.abort('failed'));
    await page.goto('/');
    await expect(page.getByText('The map could not be loaded.', { exact: false })).toBeVisible();
    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    await page.unroute('**/assets/MapCanvas-*.js');
    await page.getByRole('button', { name: 'Reload' }).click();
    await mapReady(page);
  });

  test('opening a record or the feed does not move the camera', async ({ page }) => {
    const at = await centreOnStack(page);
    await openFeed(page);
    await row(page, 'fixture-01').click();
    await page.getByRole('button', { name: 'Close record' }).click();
    await page.getByRole('button', { name: 'Collapse feed' }).click();
    await clickStack(page, at);
    // Nor does a visit to another page.
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Status' }).click();
    await page.getByRole('link', { name: 'Console', exact: true }).click();
    await mapReady(page);
    await clickStack(page, at);
  });
});

test.describe('touch', () => {
  test.use({ viewport: phone, hasTouch: true, isMobile: true });

  test('a tap finds the record, and the sheet opens and closes', async ({ page }) => {
    await page.setViewportSize(phone);
    await serve(page);
    await page.goto('/?event=fixture-00');
    await mapReady(page);
    await page.getByRole('button', { name: 'Show on map' }).tap();
    const box = (await map(page).boundingBox())!;
    const picker = page.getByRole('dialog', { name: '4 records here' });
    // The record sits in the middle of what its own sheet leaves visible. A
    // fingertip 10 px off still finds it.
    await expect(async () => {
      await page.touchscreen.tap(box.x + box.width / 2 + 10, box.y + box.height / 4);
      await expect(picker).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await picker.getByRole('button', { name: /192\.0\.2\.4/ }).tap();
    await expect(page.getByRole('heading', { name: '192.0.2.4' })).toBeInViewport();
    await page.getByRole('button', { name: 'Close record' }).tap();
    await page.getByRole('button', { name: 'Resize sheet, peek' }).tap();
    await expect(page.getByRole('heading', { name: 'Feed' })).toBeVisible();
    await expect(page.locator('.feed-row')).toHaveCount(18);
    // Every control a finger uses is big enough.
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('button, .tabbar a, select, summary')]
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 24 || box.height < 24))
        .map(({ el }) => el.outerHTML.slice(0, 80)),
    );
    expect(small).toEqual([]);
  });
});

test.describe('search', () => {
  test('says when nothing matches and offers a way back', async ({ page }) => {
    await serve(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Search records' }).click();
    const dialog = page.getByRole('dialog', { name: 'Search' });
    await page.getByRole('textbox').fill('192.0.2.4');
    await expect(dialog.getByRole('status')).toHaveText('1 record found');
    await expectNoViolations(page);
    await page.getByRole('textbox').fill('no such thing');
    await expect(dialog).toContainText('Nothing matches “no such thing”');
    await page.keyboard.press('Enter'); // nothing to show, so it stays open
    await dialog.getByRole('button', { name: 'Clear search and filters' }).click();
    await expect(dialog.getByRole('status')).toHaveText('18 records, newest first');
    await dialog.getByRole('button', { name: /CVE-2026-10000/ }).click();
    await expect(page.getByRole('heading', { name: 'CVE-2026-10000' })).toBeVisible();
  });
});

test.describe('live updates', () => {
  const extra = { ...fixture.events[0]!, event_uid: 'later', src_ip: '203.0.113.9' };

  test('pause holds new records back until Resume', async ({ page }) => {
    const api = await serve(page);
    await page.goto('/');
    await openFeed(page);
    await page.getByRole('button', { name: 'Pause feed' }).click();
    api.snapshot = { ...fixture, events: [extra, ...fixture.events] };
    await poll(page);
    await expect(page.getByText('Paused · 1 new · Resume')).toBeVisible();
    await expect(row(page, 'later')).toHaveCount(0);
    await expect(page.locator('.arrival-toast')).toHaveCount(0);
    // The list on screen is older than the live one, and still opens its records.
    api.snapshot = {
      ...fixture,
      events: [
        extra,
        ...fixture.events
          .filter((event) => event.source !== 'DShield')
          .concat({ ...fixture.events[3]!, event_uid: 'next-ranking' }),
      ],
    };
    await poll(page);
    await row(page, 'fixture-09').click();
    await expect(page.getByRole('heading', { name: '192.0.2.10' })).toBeVisible();
    await page.getByRole('button', { name: 'Close record' }).click();
    await page.getByText('Paused · 2 new · Resume').click();
    await expect(row(page, 'later')).toBeVisible();
  });

  test('an outage keeps the records on screen, says so, and recovers', async ({ page }) => {
    const api = await serve(page);
    await page.goto('/');
    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    for (const status of [503, 429]) {
      api.status = status;
      await poll(page);
      await expect(page.getByRole('alert')).toContainText(
        'Connection lost. Showing records from 19:20 UTC',
      );
      await expect(page.getByRole('button', { name: 'Reconnecting' })).toBeVisible();
      await expect(page.locator('.feed-row')).toHaveCount(18);
      await expectNoOverlap(page);
      api.status = 200;
      await page.getByRole('button', { name: 'Retry' }).click();
      await expect(page.getByRole('alert')).toHaveCount(0);
    }
    // Nonsense from the server is an outage too, not an empty feed.
    api.snapshot = { hello: 'world' };
    await poll(page);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.feed-row')).toHaveCount(18);
  });

  test('an unchanged snapshot costs a 304 and changes nothing', async ({ page }) => {
    const api = await serve(page);
    api.headers = { ETag: '"v1"' };
    await page.goto('/');
    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    api.status = 304;
    const request = page.waitForRequest('**/api/live');
    await poll(page);
    expect((await request).headers()['if-none-match']).toBe('"v1"');
    await expect(page.locator('.feed-row')).toHaveCount(18);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('an empty snapshot is not an error', async ({ page }) => {
    await serve(page, { ...fixture, events: [] });
    await page.goto('/');
    await openFeed(page);
    await expect(page.getByText('No feed has sent any records yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a feed that is still loading is not called missing, nor news when it arrives', async ({
    page,
  }) => {
    const isKev = (event: { source: string }) => event.source === 'CISA KEV';
    const api = await serve(page, {
      ...fixture,
      sources: fixture.sources.map((source) =>
        source.name === 'CISA KEV' ? { ...source, last_success: undefined } : source,
      ),
      events: fixture.events.filter((event) => !isKev(event)),
    });
    await page.goto('/?event=fixture-12');
    await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible();
    await expect(page.getByText('That record is no longer in the live feeds.')).toHaveCount(0);
    api.snapshot = fixture;
    await poll(page);
    await expect(page.getByRole('heading', { name: 'CVE-2026-10000' })).toBeVisible();
    await page.getByRole('button', { name: 'Close record' }).click();
    await openFeed(page);
    await expect(page.locator('.feed-row')).toHaveCount(18);
    await expect(page.locator('.feed-row.is-new')).toHaveCount(0);
    await expect(page.locator('.arrival-toast')).toHaveCount(0);
  });

  test('a new record is announced once, and not on first load', async ({ page }) => {
    const api = await serve(page);
    await page.goto('/');
    await mapReady(page);
    await expect(page.locator('.arrival-toast')).toHaveCount(0);
    api.snapshot = { ...fixture, events: [extra, ...fixture.events] };
    await poll(page);
    const toast = page.locator('.arrival-toast');
    await expect(toast).toContainText('203.0.113.9');
    await expectNoOverlap(page);
    await expectNoViolations(page);
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await poll(page);
    await expect(toast).toHaveCount(0);
  });
});

test('replay plays the day, can be moved by hand, and returns to live', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await serve(page);
  await page.goto('/');
  await openFeed(page);
  const count = page.getByTestId('feed-count');
  await expect(count).toHaveText('18');
  await page.getByRole('radio', { name: 'Replay' }).click();
  // Only the one record older than a day is there at the start.
  await expect(count).toHaveText('1');
  const time = page.getByTestId('replay-time');
  await expect(time).not.toHaveText('2026-10-13 19:20 UTC');
  await page.getByRole('button', { name: 'Pause replay' }).click();
  await expectNoViolations(page);
  const held = await time.textContent();
  await page.waitForTimeout(500);
  await expect(time).toHaveText(held!);
  await page.getByRole('slider').press('End');
  await expect(time).toHaveText('2026-10-14 19:20 UTC');
  await expect(count).toHaveText('18');
  // Back to 19:05: the records from 19:11 and 19:19 have not happened yet.
  await page.getByRole('button', { name: 'Back 15 minutes' }).click();
  await expect(count).toHaveText('6');
  await page.getByRole('button', { name: 'Back to live' }).click();
  await expect(count).toHaveText('18');
});

test('replay waits to be played when motion is reduced', async ({ page }) => {
  await serve(page);
  await page.goto('/');
  await page.getByRole('radio', { name: 'Replay' }).click();
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible();
  await expect(page.getByTestId('replay-time')).toHaveText('2026-10-13 19:20 UTC');
});

test('Reports and Status tell a failure from an empty result', async ({ page }) => {
  const api = await serve(page);
  api.status = 503;
  await page.goto('/reports');
  await expect(page.getByRole('alert')).toContainText('Reports could not be loaded.');
  await page.getByRole('link', { name: 'Status', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Feed status could not be loaded.');
  api.status = 200;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.status-summary')).toHaveText('5 of 6 feeds healthy');
});

test.describe('layout', () => {
  // Both sides of every breakpoint, a sideways phone, 200% zoom and a wide screen.
  for (const [width, height] of [
    [320, 640],
    [767, 900],
    [768, 900],
    [844, 390],
    [720, 450],
    [1023, 768],
    [1024, 768],
    [1279, 800],
    [1280, 800],
    [1299, 800],
    [1300, 800],
    [1399, 800],
    [1400, 800],
    [2560, 1200],
  ] as const)
    test(`${width}x${height}: nothing overflows or overlaps, with everything open`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await serve(page);
      await page.goto('/');
      await mapReady(page);
      await expectFits(page);
      await expectNoOverlap(page);
      const timeline = page.getByRole('button', { name: 'Show timeline' });
      if (await timeline.isVisible()) await timeline.click();
      await openFeed(page);
      await expectFits(page);
      await row(page, 'fixture-00').click();
      await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeInViewport();
      await expectFits(page);
      await expectNoOverlap(page);
      if (width >= 1280) {
        // The feed stays open beside the record, with a useful map between them.
        await expect(row(page, 'fixture-00')).toBeVisible();
        expect((await map(page).boundingBox())!.width).toBeGreaterThan(500);
      }
      await page.getByRole('button', { name: 'Close record' }).click();
      const replay = width < 768 ? 'button' : 'radio';
      const start = page.getByRole(replay, { name: 'Replay', exact: true }).first();
      if (await start.isVisible()) {
        await start.click();
        await expectFits(page);
        await expectNoOverlap(page);
      }
      for (const path of ['/reports', '/status', '/about']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectFits(page);
        if (width < 1024)
          // Long values wrap inside their card instead of being cut off.
          expect(
            await page
              .locator('.data-table')
              .evaluateAll((tables) =>
                tables.every((t) => innerWidth >= 768 || t.scrollWidth <= t.clientWidth),
              ),
          ).toBe(true);
      }
    });
});

test('every page and overlay passes axe', async ({ page }) => {
  await serve(page);
  for (const path of ['/reports', '/status', '/about']) {
    await page.goto(path);
    await expect(page.locator('main')).not.toContainText('Loading');
    await expectNoViolations(page);
  }
  await page.goto('/');
  await mapReady(page);
  for (const [open, name] of [
    ['Layers', 'Map layers'],
    [/^Live/, 'Feed status'],
  ] as const) {
    await page.getByRole('button', { name: open }).click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Legend' }).click();
  await page.getByRole('button', { name: 'Show timeline' }).click();
  await expectNoOverlap(page);
  await expectNoViolations(page);
  await openFeed(page);
  await row(page, 'fixture-00').click();
  await page.getByText('Record data').click();
  await page.getByRole('button', { name: 'View JSON' }).click();
  await expect(page.getByRole('dialog', { name: 'Record JSON' })).toBeVisible();
  await expectNoViolations(page);
  await page.keyboard.press('Escape');
  await page.setViewportSize(phone);
  await page.getByRole('button', { name: 'More' }).click();
  await expectNoViolations(page);
});

test.describe('leaving Earth for the space view', () => {
  test.beforeEach(async ({ page }) => {
    // Every wheel step draws the globe, which software WebGL does slowly at full size.
    await page.setViewportSize({ width: 800, height: 600 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await serve(page);
    await page.goto('/');
    await mapReady(page);
    await page.mouse.move(400, 330);
  });

  test('one fast flick from the default view stays on Earth', async ({ page }) => {
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/$/);
  });

  test('scrolling on at the smallest globe opens space', async ({ page }) => {
    test.setTimeout(180_000);
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
      await page.waitForTimeout(600);
    }
    await expect(page).toHaveURL(/\/$/); // the buttons alone never leave Earth
    await page.mouse.move(400, 330);
    for (let i = 0; i < 30 && !page.url().endsWith('/space'); i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(150);
    }
    await expect(page).toHaveURL(/\/space$/);
    await expect(page.getByTestId('space-view')).toBeVisible();
  });

  test('one long scroll goes from the map into space and back, record still open', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    await openFeed(page);
    await row(page, 'fixture-00').click();
    await page.mouse.move(400, 330);
    const view = page.getByTestId('space-view');
    const outer = async () => Number(await view.getAttribute('data-outer'));
    // Not one pause: every notch of the wheel moves something.
    let notches = 0;
    while (!page.url().endsWith('/space') && notches++ < 30) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(100);
    }
    await expect(page).toHaveURL(/\/space$/);
    // The globe has little room left to shrink on the map, and no waiting after it.
    expect(notches).toBeLessThan(12);
    await expect(view).toHaveAttribute('data-ready', 'true', MAP);
    // It begins beside the Earth, where the map ended, not at its own first view.
    expect(await outer()).toBeLessThan(8);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 120);
    await expect.poll(outer, MAP).toBeGreaterThan(8);
    for (let i = 0; i < 60 && page.url().endsWith('/space'); i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(100);
    }
    await expect(page).toHaveURL(/\?event=fixture-00$/);
    await expect(view).toHaveCount(0);
    await expect(page.locator('.app')).not.toHaveAttribute('inert');
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
    // The map has its wheel back: it leaves again just as easily.
    for (let i = 0; i < 40 && !page.url().endsWith('/space'); i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(100);
    }
    await expect(page).toHaveURL(/\/space$/);
    expect(errors).toEqual([]);
  });

  test('a pinch leaves Earth too', async ({ page }) => {
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await page.waitForTimeout(800);
    const pinch = (spread: number) =>
      page.evaluate((spread) => {
        const surface = document.querySelector('.maplibregl-canvas-container')!;
        const touches = [-1, 1].map(
          (side, identifier) =>
            new Touch({ identifier, target: surface, clientX: 400 + side * spread, clientY: 330 }),
        );
        surface.dispatchEvent(
          new TouchEvent('touchmove', { touches, targetTouches: touches, bubbles: true }),
        );
      }, spread);
    for (const spread of [160, 140, 120, 100]) await pinch(spread);
    await expect(page.getByTestId('space-view')).toBeVisible(MAP);
  });

  test('without motion the button and Escape switch at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Zoom out to space' }).click();
    const view = page.getByTestId('space-view');
    await expect(view).toHaveAttribute('data-ready', 'true', MAP);
    await expect(view).toHaveAttribute('data-outer', '8.05');
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test('returns to the same record, by button and by the back key', async ({ page }) => {
    await openFeed(page);
    await row(page, 'fixture-00').click();
    for (const back of ['button', 'history'] as const) {
      await page.getByRole('button', { name: 'Zoom out to space' }).click();
      await expect(page.getByTestId('space-view')).toBeVisible();
      await expect(page).toHaveTitle('BreachScope | Space');
      await expect(page.getByTestId('space-view')).toBeFocused();
      // Nothing behind the view can take the keyboard.
      await expect(page.locator('.app')).toHaveAttribute('inert', '');
      if (back === 'button') await page.getByRole('button', { name: 'Back to map' }).click();
      else await page.goBack();
      await expect(page).toHaveURL(/\?event=fixture-00$/);
      await expect(page.getByTestId('space-view')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
      await expect(page.locator('main')).toBeFocused();
      await mapReady(page);
    }
  });

  test('the map and space work without their pictures', async ({ page }) => {
    await page.route('**/assets/*.{webp,bin}', (route) => route.abort('failed'));
    await page.reload();
    await mapReady(page);
    await openFeed(page);
    await row(page, 'fixture-00').click();
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
    await page.getByRole('button', { name: 'Zoom out to space' }).click();
    const view = page.getByTestId('space-view');
    await expect(view).toHaveAttribute('data-ready', 'true', MAP);
    await view.focus();
    await page.keyboard.press('End');
    await expect(view).toHaveAttribute('data-scale', 'universe', MAP);
    await page.getByRole('button', { name: 'Back to map' }).click();
    await expect(view).toHaveCount(0);
  });

  test('a graphics driver that refuses the Earth leaves a working map', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Breaks only the shader of the Earth's surface, as a faulty driver would.
    await page.addInitScript(() => {
      const { shaderSource } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
        shaderSource.call(this, shader, source.includes('uLuma') ? 'broken' : source);
      };
    });
    const refused = page.waitForEvent('console', {
      ...MAP,
      predicate: (message) => message.text().includes('The Earth could not be drawn'),
    });
    await page.reload();
    await refused;
    await mapReady(page);
    await openFeed(page);
    await row(page, 'fixture-00').click();
    await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeVisible();
    await page.getByRole('button', { name: 'Zoom out to space' }).click();
    await expect(page.getByText("This device can't draw the 3D space view.")).toBeVisible(MAP);
    await page.getByRole('button', { name: 'Back to map' }).click();
    await expect(page).toHaveURL(/\?event=fixture-00$/);
    await mapReady(page);
    expect(errors).toEqual([]);
  });

  test('a space view that cannot be downloaded still has a way back', async ({ page }) => {
    await page.route('**/assets/SpaceView-*.js', (route) => route.abort('failed'));
    await page.goto('/space');
    await expect(page.getByRole('alert')).toContainText('The space view could not be loaded.');
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to map' }).click();
    await mapReady(page);
  });
});
