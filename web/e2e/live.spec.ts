import { expect, test } from '@playwright/test';
import {
  expectFits,
  expectNoOverlap,
  expectNoViolations,
  fixture,
  map,
  mapReady,
  MAP,
  openFeed,
  serve,
  sizes,
  watchErrors,
} from './helpers';

for (const [width, height] of sizes)
  for (const projection of ['Flat', 'Globe'])
    for (const motion of ['no-preference', 'reduce'] as const) {
      test(`${width}x${height} ${projection} ${motion}: accessible live map and record panel`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: motion });
        await page.clock.setFixedTime(new Date(fixture.generated_at));
        await serve(page);
        const errors = watchErrors(page);
        await page.goto('/');
        await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible();
        await mapReady(page);
        await page.getByRole('radio', { name: projection, exact: true }).click();
        await expect(map(page)).toHaveAttribute('data-projection', projection);
        await expect(page.getByText('The map cannot be drawn', { exact: false })).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath('console.png'),
          fullPage: true,
          animations: 'disabled',
        });
        await expectNoViolations(page);
        await expectFits(page);
        await expectNoOverlap(page);

        await openFeed(page);
        await page.locator('[data-uid="fixture-00"]').click();
        await expect(page.getByRole('heading', { name: '192.0.2.1' })).toBeInViewport();
        await expect(
          page.getByText('Indicator, not an observed attack. Reported by URLhaus.'),
        ).toBeVisible();
        await expect(page.getByRole('link', { name: 'Open at URLhaus' })).toHaveAttribute(
          'href',
          'https://urlhaus.abuse.ch/url/1000/',
        );
        await expect(page.locator('a[href^="hxxp"], a[href*="malware.example"]')).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath('detail.png'),
          fullPage: true,
          animations: 'disabled',
        });
        await expectNoViolations(page);
        await expectFits(page);
        // However far the record is scrolled, it can be closed.
        await page.getByText('Record data').scrollIntoViewIfNeeded();
        await page.getByRole('button', { name: 'Close record' }).click();
        await expect(page.locator('.event-panel')).toHaveCount(0);
        expect(errors).toEqual([]);
      });
    }

test('the status button separates last contact, data age and a failing feed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date(fixture.generated_at));
  await serve(page);
  await page.goto('/');
  const status = page.getByRole('button', { name: 'Live 1 feed down' });
  await status.click();
  const panel = page.getByRole('dialog', { name: 'Feed status' });
  await expect(panel).toContainText('Last contactjust now, 19:20:00 UTC');
  await expect(panel).toContainText('Last feed updateURLhaus, 1m ago');
  await expect(panel).toContainText('5 of 6 healthy');
  await expect(panel).toContainText('Upstream temporarily unavailable');
  await panel.getByRole('link', { name: 'All feeds' }).click();
  await expect(page).toHaveURL(/\/status$/);
});

test('first-load error shows request ID and Retry recovers without sample data', async ({
  page,
}) => {
  const api = await serve(page);
  api.status = 503;
  api.headers = { 'X-Request-ID': 'live-request-503' };
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText(
    'The live feeds could not be loaded. Request ID live-request-503.',
  );
  await expect(page.getByRole('button', { name: 'Not connected' })).toBeVisible();
  await openFeed(page);
  await expect(page.getByText('The feed could not be loaded.', { exact: false })).toBeVisible();
  await expect(page.locator('.feed-row')).toHaveCount(0);
  await expect(page.getByText('Sample data', { exact: false })).toHaveCount(0);
  api.status = 200;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.feed-row')).toHaveCount(18);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('search, class filters, missing accuracy, KEV details and new UID accent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install({ time: new Date(fixture.generated_at) });
  const api = await serve(page);
  await page.goto('/');
  await openFeed(page);
  await expect(page.locator('.feed-row')).toHaveCount(18);
  await expect(page.locator('.feed-row.is-new')).toHaveCount(0);
  api.snapshot = {
    ...fixture,
    events: [{ ...fixture.events[0], event_uid: 'new-event' }, ...fixture.events],
  };
  await page.clock.fastForward(60000);
  await expect(page.locator('[data-uid="new-event"]')).toHaveClass(/is-new/);
  await expect(page.locator('.feed-row.is-new')).toHaveCount(1);
  const search = async (text: string) => {
    await page.getByRole('button', { name: 'Search records', exact: true }).click();
    await page.getByRole('textbox').fill(text);
    await page.getByRole('textbox').press('Enter');
  };
  await search('VShell');
  await expect(page.locator('.feed-row')).toHaveCount(3);
  await page.locator('[data-uid="fixture-04"]').click();
  await expect(page.getByText('Not published by DB-IP Lite')).toBeVisible();
  await page.getByRole('button', { name: 'Close record' }).click();
  await search('CVE-2026-10000');
  await expect(page.locator('.feed-row')).toHaveCount(1);
  await page.locator('.feed-row').click();
  await expect(page.getByText('Example vendor', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open at NVD' })).toHaveAttribute(
    'href',
    'https://nvd.nist.gov/vuln/detail/CVE-2026-10000',
  );
  await page.getByRole('button', { name: 'Remove filter' }).click();
  await expect(page.locator('.feed-row')).toHaveCount(19);
  await page.getByRole('button', { name: 'Exploited CVEs' }).click();
  await expect(page.locator('.feed-row')).toHaveCount(16);
});

test('a dead tile server does not hold back or take down the map', async ({ page }) => {
  await page.route('**/api/live', (route) => route.fulfill({ json: fixture }));
  // Tile index, tiles and glyphs all fail, as on a flaky connection.
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort('failed'));
  await page.goto('/');
  await expect(map(page)).toHaveAttribute('data-ready', 'true', MAP);
  await page.waitForTimeout(2_000);
  await expect(page.getByText('The map cannot be drawn', { exact: false })).toHaveCount(0);
});

test('a Cloudflare Radar country pair shows as a pair, never as points', async ({ page }) => {
  const pair = {
    seq: 0,
    event_uid: 'radar-us-de',
    source: 'Cloudflare Radar',
    data_class: 'aggregate_telemetry',
    licence: 'CC BY-NC 4.0',
    category: 'l7_attack_pair',
    category_label: 'L7 attacks (country pair)',
    severity: 3,
    confidence_basis:
      'Cloudflare Radar: 12.50% of mitigated layer 7 attack traffic in the last 24 h',
    reported_at: fixture.generated_at,
    ingested_at: fixture.generated_at,
    geo_method: 'country_centroid',
    src_country: 'US',
    dst_country: 'DE',
    src_lat: 39.887,
    src_lon: -98.807,
    dst_lat: 51.038,
    dst_lon: 10.351,
    attrs: { origin_name: 'United States', target_name: 'Germany', share_percent: 12.5 },
  };
  const errors = watchErrors(page);
  await serve(page, { ...fixture, events: [pair, ...fixture.events] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await mapReady(page);
  await openFeed(page);
  const row = page.locator('[data-uid="radar-us-de"]');
  await expect(row).toContainText('United States → Germany');
  await expect(row).toContainText('12.5% of attack traffic');
  // A country pair has no exact ends, so the map draws no arc for it.
  await expect(map(page)).toHaveAttribute('data-arcs', '0');
  await row.click();
  await expect(page.getByText('this pair is not drawn on the map', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show on map' })).toHaveCount(0);
  await expect(page.getByText('approx · city')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('honeypot telemetry renders with its provenance', async ({ page }) => {
  const hit = {
    seq: 0,
    event_uid: 'sensor-hit',
    source: 'Cowrie (sensor-eus1)',
    data_class: 'telemetry',
    licence: 'Own data',
    category: 'ssh_bruteforce',
    category_label: 'SSH brute force',
    severity: 3,
    confidence: 100,
    confidence_basis: 'Direct observation on owned sensor',
    observed_at: fixture.generated_at,
    reported_at: fixture.generated_at,
    ingested_at: fixture.generated_at,
    geo_method: 'dbip_city_lite',
    src_ip: '198.51.100.23',
    src_country: 'NL',
    src_lat: 52.37,
    src_lon: 4.89,
    dst_sensor: 'sensor-eus1',
    dst_lat: 37.3719,
    dst_lon: -79.8164,
    attrs: { city: 'Amsterdam', protocol: 'ssh', login_attempts: 42 },
  };
  const errors = watchErrors(page);
  await serve(page, { ...fixture, events: [hit, ...fixture.events] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await mapReady(page);
  await openFeed(page);
  await page.locator('[data-uid="sensor-hit"]').click();
  await expect(page.getByText('Direct observation on owned sensor')).toBeVisible();
  await expect(page.getByText('Own data')).toBeVisible();
  // Both ends are exact, so the arc is drawn without any opt-in.
  await expect(map(page)).toHaveAttribute('data-arcs', '1');
  // The data type appears once there is data for it.
  await page.getByRole('button', { name: 'Honeypot' }).click();
  await expect(map(page)).toHaveAttribute('data-arcs', '0');
  expect(errors).toEqual([]);
});
