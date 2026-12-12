import { expect } from '@playwright/test';

import {
  chooseExperience,
  chooseStop,
  departureItems,
  departuresOrNone,
  departuresList,
  expectHeadingsInOrder,
  expectNoSeriousViolations,
  inServiceHours,
  ljubljanaMinutesNow,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  OTHER_STOP,
  test,
} from './support';

test.describe('with location', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  test.beforeEach(async ({ page }) => {
    // The dev server serves each module as its own resource; the default buffer of 250 entries fills before the tiles.
    await page.addInitScript(() => performance.setResourceTimingBufferSize(10_000));
    await page.goto('/departures');
    await chooseExperience(page);
    await expect(page.getByRole('heading', { name: 'Departures', exact: true })).toBeVisible();
  });

  test('lists departures from the nearest stop in the next 60 minutes', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: NEAREST_STOP, exact: true })).toBeVisible();
    await expectHeadingsInOrder(page);
    test.skip(!inServiceHours(), 'no departures expected at the fixture stop at this hour');

    const list = departuresList(page);
    await expect(list).toBeVisible();
    const items = departureItems(list);
    await expect(items.first()).toBeVisible();

    const now = ljubljanaMinutesNow();
    for (const text of await items.allInnerTexts()) {
      const time = /\b(\d{1,2}):(\d{2})\b/.exec(text);
      expect(time, `scheduled time in "${text}"`).not.toBeNull();
      const minutes = Number(time![1]) * 60 + Number(time![2]);
      // A delayed departure keeps its scheduled time, which can be in the past.
      expect(minutes, text).toBeGreaterThanOrEqual(now - 60);
      expect(minutes, text).toBeLessThanOrEqual(now + 61);
      if (/[+−-]\s?\d+ min/.test(text)) expect(text, 'delay names its source').toMatch(/official|riders|estimate/i);
    }
    await expectNoSeriousViolations(page);
  });

  test('choosing another stop shows its departures', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 2, name: NEAREST_STOP, exact: true })).toBeVisible();
    await chooseStop(page, 'Stop', OTHER_STOP);
    await expect(page.getByRole('heading', { level: 2, name: OTHER_STOP, exact: true })).toBeVisible();
    if (inServiceHours()) await expect(departuresOrNone(page, OTHER_STOP)).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('the map is a secondary region attributing OpenMapTiles and OpenStreetMap', async ({ page }) => {
    const map = page.getByRole('region', { name: 'Map', exact: true });
    await expect(map).toBeVisible();
    const attribution = map.locator('.maplibregl-ctrl-attrib');
    await expect(attribution.getByRole('link', { name: '© OpenMapTiles', exact: true })).toBeVisible();
    await expect(attribution.getByRole('link', { name: '© OpenStreetMap', exact: true })).toBeVisible();
    // Tiles are requested only after the tile source's TileJSON, which carries the source's own attribution.
    await expect
      .poll(() =>
        page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.endsWith('.pbf'))),
      )
      .toBe(true);
    await expect(attribution.getByRole('link')).toHaveCount(2);
    await expect(attribution).not.toContainText('OpenFreeMap');

    test.skip(!inServiceHours(), 'the departures list is empty at this hour');
    const list = departuresList(page);
    await expect(list).toBeVisible();
    const listFirst = await list.evaluate(
      (element, mapElement) => !!(element.compareDocumentPosition(mapElement!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await map.elementHandle(),
    );
    expect(listFirst, 'the departures list precedes the map').toBe(true);
  });

  test('delay changes have a polite live region and the list refreshes every 30 seconds', async ({ page }) => {
    test.setTimeout(90_000);
    const apiPaths = new Set<string>();
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/api/')) apiPaths.add(pathname);
    });

    await page.reload();
    await expect(page.getByRole('heading', { level: 2, name: NEAREST_STOP, exact: true })).toBeVisible();
    if (inServiceHours()) await expect(departureItems(departuresList(page)).first()).toBeVisible();

    const live = page.locator('[aria-live="polite"]:not([role="alert"])');
    await expect(live).not.toHaveCount(0);

    await page.waitForTimeout(2000);
    const loaded = [...apiPaths];
    expect(loaded.length, 'departures are loaded from /api/').toBeGreaterThan(0);
    // The 30-second refresh repeats one of the initial requests.
    await page.waitForRequest((request) => loaded.includes(new URL(request.url()).pathname), { timeout: 40_000 });
  });
});

test.describe('without location', () => {
  test.use({ permissions: [] });

  test('a stop search replaces the nearest stop', async ({ page }) => {
    await page.goto('/departures');
    await chooseExperience(page);
    await expect(page.getByRole('heading', { name: 'Departures', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    await chooseStop(page, 'Stop', NEAREST_STOP);
    await expect(page.getByRole('heading', { level: 2, name: NEAREST_STOP, exact: true })).toBeVisible();
    if (inServiceHours()) await expect(departureItems(departuresList(page)).first()).toBeVisible();
  });

  test('an unknown stop in the address says that the stop is not known', async ({ page }) => {
    const answer = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/v1/stops/no-such-stop',
    );
    await page.goto('/departures?stop=no-such-stop');
    await chooseExperience(page);
    expect((await answer).status(), 'GET /api/v1/stops/{id} answers 404 for a stop MOTIS does not know').toBe(404);
    await expect(page.getByText('This stop is not known. Find a stop by name.', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Stop', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    // An unknown stop of a known timetable.
    const known = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/v1/stops/ijpp_no-such-stop',
    );
    await page.goto('/departures?stop=ijpp_no-such-stop');
    expect((await known).status(), 'GET /api/v1/stops/{id} answers 404 for an unknown stop of a known timetable').toBe(
      404,
    );
    await expect(page.getByText('This stop is not known. Find a stop by name.', { exact: true })).toBeVisible();
  });
});
