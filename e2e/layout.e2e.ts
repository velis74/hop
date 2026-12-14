import { expect, type Locator, type Page } from '@playwright/test';

import {
  changeSearch,
  chooseExperience,
  chooseStop,
  departureItems,
  departuresBoard,
  departuresList,
  BUSY_STOP,
  DESTINATION,
  detailsControl,
  expectNoSeriousViolations,
  expectViewAnnounced,
  focusedHeading,
  inServiceHours,
  itineraryItems,
  journeysList,
  mainNavigation,
  mapRegion,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  searchStop,
  STOP_IDS,
  stopField,
  tripResponse,
  test,
} from './support';

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, locator.toString()).not.toBeNull();
  return box!;
}

/** Bottom edge of the app bar in the viewport, 0 without one. */
async function appBarBottom(page: Page): Promise<number> {
  const banner = page.getByRole('banner').first();
  if ((await banner.count()) === 0 || !(await banner.isVisible())) return 0;
  const box = await banner.boundingBox();
  return box ? box.y + box.height : 0;
}

/** Top edge of the page footer in the viewport, the viewport height without one. */
async function footerTop(page: Page): Promise<number> {
  const footer = page.getByRole('contentinfo');
  const box = (await footer.count()) > 0 ? await footer.boundingBox() : null;
  return box ? box.y : page.viewportSize()!.height;
}

/** Asserts that the list and the map are side by side: the map right of the list, their heights overlapping. */
async function expectSideBySide(list: Locator, map: Locator): Promise<void> {
  const listBox = await boxOf(list);
  const mapBox = await boxOf(map);
  expect(mapBox.x, 'the map starts right of the list').toBeGreaterThanOrEqual(listBox.x + listBox.width - 1);
  expect(mapBox.y, 'the map is beside the list, not below it').toBeLessThan(listBox.y + listBox.height);
}

/** The planner's submit button opens the list on narrow screens. */
async function submitSearch(page: Page, label: 'Find journeys'): Promise<void> {
  await page.getByRole('button', { name: label, exact: true }).click();
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'no horizontal page scroll').toBeLessThanOrEqual(0);
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await chooseExperience(page);
});

async function openDepartures(page: Page): Promise<void> {
  await page.goto('/departures');
}

async function openPlan(page: Page): Promise<void> {
  await page.goto('/plan');
}

test.describe('wide screen', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'two columns only on wide screens');
  });

  test('the stop search is on top, the departures board and the map below it side by side', async ({ page }) => {
    test.skip(!inServiceHours(), 'the departures list is empty at this hour');
    await openDepartures(page);
    const list = departuresList(page);
    const map = mapRegion(page);
    await expectSideBySide(list, map);

    const stop = await boxOf(stopField(page, 'Stop'));
    const listBox = await boxOf(list);
    const mapBox = await boxOf(map);
    expect(listBox.y, 'the list is below the stop search').toBeGreaterThanOrEqual(stop.y + stop.height);
    expect(mapBox.y, 'the map is below the stop search').toBeGreaterThanOrEqual(stop.y + stop.height);
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  });

  test('the list scrolls its rows inside its table while the map stays in view beside it', async ({ page }) => {
    test.skip(!inServiceHours(), 'the departures list is empty at this hour');
    await openDepartures(page);
    const list = departuresList(page);
    await expect(departureItems(list).first()).toBeVisible();
    const map = mapRegion(page);
    await expect(map).toBeVisible();
    const rows = list.getByRole('rowgroup');
    const overflow = await rows.evaluate((element) => element.scrollHeight - element.clientHeight);
    test.skip(overflow < 200, 'the list is too short to scroll');

    // The page scrolls the list column up to the app bar: the list and the map fill the viewport between it and the
    // footer.
    const top = await appBarBottom(page);
    const bottom = await footerTop(page);
    const distance = Math.round((await boxOf(map)).y - top);
    await page.evaluate((by) => window.scrollBy(0, by), distance);
    await expect
      .poll(async () => Math.round((await boxOf(map)).y), {
        message: 'map sticks below the app bar',
      })
      .toBeLessThanOrEqual(Math.round(top) + 2);
    const mapBox = await boxOf(map);
    expect(mapBox.y, 'the map is not under the app bar').toBeGreaterThanOrEqual(top - 2);
    expect(mapBox.y + mapBox.height, 'the map reaches the footer').toBeGreaterThanOrEqual(bottom - 2);
    expect(mapBox.y + mapBox.height, 'the map is not under the footer').toBeLessThanOrEqual(bottom + 2);
    const listBox = await boxOf(list);
    expect(listBox.y + listBox.height, 'the whole table is above the footer').toBeLessThanOrEqual(bottom + 2);

    // The wheel over the rows scrolls the rows; the page and the map stay where they are.
    const scrollY = await page.evaluate(() => window.scrollY);
    const rowsBox = await boxOf(rows);
    await page.mouse.move(rowsBox.x + rowsBox.width / 2, rowsBox.y + Math.min(rowsBox.height / 2, 100));
    await page.mouse.wheel(0, 150);
    await expect.poll(() => rows.evaluate((element) => element.scrollTop)).toBeGreaterThan(50);
    expect(await page.evaluate(() => window.scrollY), 'the page does not scroll with the rows').toBe(scrollY);
    expect(Math.round((await boxOf(map)).y), 'the map stays in view').toBe(Math.round(mapBox.y));
  });

  test('journeys and the map are side by side', async ({ page }) => {
    await openPlan(page);
    await chooseStop(page, 'To', DESTINATION);
    const list = journeysList(page);
    await expect(itineraryItems(list).first()).toBeVisible();
    await expectSideBySide(list, mapRegion(page));
    const rail = await boxOf(mainNavigation(page));
    const listBox = await boxOf(list);
    expect(listBox.x, 'the list starts right of the navigation rail').toBeGreaterThanOrEqual(rail.x + rail.width - 1);
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  });

  test('ride details open in the list column, the map draws the ride, "Back to the list" returns', async ({ page }) => {
    test.skip(!inServiceHours(), 'no departures expected at the fixture stop at this hour');
    await openDepartures(page);
    const item = departureItems(departuresList(page)).first();
    await expect(item).toBeVisible();
    const listBox = await boxOf(departuresList(page));

    const answer = tripResponse(page);
    await detailsControl(item).first().click();
    await answer;
    await expect(page).toHaveURL(/\/departures\/ride\//u);
    const heading = await focusedHeading(page);
    await expectViewAnnounced(page, heading);

    const back = page.getByRole('button', {
      name: 'Back to the list',
      exact: true,
    });
    await expect(back).toBeVisible();
    const timeline = page.getByRole('list', { name: /^Stops\b/u });
    const timelineBox = await boxOf(timeline);
    expect(Math.abs(timelineBox.x - listBox.x), 'details are in the list column').toBeLessThanOrEqual(24);
    const map = mapRegion(page);
    await expectSideBySide(timeline, map);
    await expect(map.getByText('Map of the selected ride.', { exact: false })).toBeAttached();
    await expectNoSeriousViolations(page);

    await back.click();
    await expect(departuresList(page)).toBeVisible();
    await expect(back).toHaveCount(0);
    const listHeading = await focusedHeading(page);
    expect(listHeading).toContain(NEAREST_STOP);
    await expectViewAnnounced(page, listHeading);
  });

  test('journey details open in the list column with "Back to the list"', async ({ page }) => {
    await openPlan(page);
    await chooseStop(page, 'To', DESTINATION);
    const items = itineraryItems(journeysList(page));
    await expect(items.first()).toBeVisible();
    await detailsControl(items.first()).first().click();
    await expect(page).toHaveURL(/\/plan\/journey\b/u);
    await focusedHeading(page);
    await expect(
      mapRegion(page).getByText('Map of the selected journey.', {
        exact: false,
      }),
    ).toBeAttached();
    await expectNoSeriousViolations(page);

    await page.getByRole('button', { name: 'Back to the list', exact: true }).click();
    await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
    expect(await focusedHeading(page)).toBe('Journeys');
  });
});

test.describe('narrow screen', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, 'the succession of views is for narrow screens');
  });

  test('one column: the map is below the list and nothing scrolls sideways', async ({ page }) => {
    test.skip(!inServiceHours(), 'the departures list is empty at this hour');
    await openDepartures(page);
    const list = departuresBoard(page);
    const listBox = await boxOf(list);
    const map = mapRegion(page);
    if ((await map.count()) > 0 && (await map.isVisible())) {
      const mapBox = (await map.boundingBox())!;
      expect(mapBox.y, 'the map is below the list').toBeGreaterThanOrEqual(listBox.y + listBox.height - 1);
    }
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  });

  test('stop search, departures, ride details and back: the browser Back returns to the board', async ({ page }) => {
    test.skip(!inServiceHours(), 'no departures expected at this hour');
    await openDepartures(page);

    // Choosing a stop shows its board below the stop search, kept in the address.
    await searchStop(page, 'Stop', BUSY_STOP);
    await expect(page).toHaveURL(new RegExp(`[?&]stop=${STOP_IDS[BUSY_STOP]}\\b`, 'u'));
    const list = departuresList(page, BUSY_STOP);
    const item = departureItems(list).first();
    await expect(item).toBeVisible();
    await expect(stopField(page, 'Stop')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);

    // Board → ride details: the details alone.
    const answer = tripResponse(page);
    await detailsControl(item).first().click();
    await answer;
    await expect(page).toHaveURL(/\/departures\/ride\//u);
    const rideHeading = await focusedHeading(page);
    await expectViewAnnounced(page, rideHeading);
    await expect(page.getByRole('list', { name: /^Stops\b/u })).toBeVisible();
    await expect(list).toBeHidden();
    await expect(stopField(page, 'Stop')).toBeHidden();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);

    // Back → the board of the chosen stop with the stop search above it.
    await page.goBack();
    await expect(departuresList(page, BUSY_STOP)).toBeVisible();
    await expect(stopField(page, 'Stop')).toBeVisible();
    const listHeading = await focusedHeading(page);
    expect(listHeading).toContain(BUSY_STOP);
    await expectViewAnnounced(page, listHeading);
    await expectNoSeriousViolations(page);
  });

  test('filter, journeys, journey details and back', async ({ page }) => {
    await openPlan(page);
    if (await changeSearch(page).isVisible()) await changeSearch(page).click();
    await searchStop(page, 'To', DESTINATION);
    await submitSearch(page, 'Find journeys');

    await expect(
      page.getByText(new RegExp(`${NEAREST_STOP}\\s*→\\s*${DESTINATION}, leave now`, 'iu')).first(),
    ).toBeVisible();
    const change = changeSearch(page);
    await expect(change).toBeVisible();
    await expect(stopField(page, 'To')).toBeHidden();
    expect(await focusedHeading(page)).toBe('Journeys');
    const items = itineraryItems(journeysList(page));
    await expect(items.first()).toBeVisible();
    await expectNoSeriousViolations(page);

    await detailsControl(items.first()).first().click();
    await expect(page).toHaveURL(/\/plan\/journey\b/u);
    const heading = await focusedHeading(page);
    await expectViewAnnounced(page, heading);
    await expect(journeysList(page)).toBeHidden();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousViolations(page);

    await page.goBack();
    await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
    expect(await focusedHeading(page)).toBe('Journeys');

    await page.goBack();
    await expect(stopField(page, 'To')).toBeVisible();
    await expect(change).toBeHidden();
  });

  test('"Change" opens the form again with the chosen stops', async ({ page }) => {
    await openPlan(page);
    if (await changeSearch(page).isVisible()) await changeSearch(page).click();
    await searchStop(page, 'To', DESTINATION);
    await submitSearch(page, 'Find journeys');
    await changeSearch(page).click();
    await expect(stopField(page, 'From')).toBeVisible();
    await expect(stopField(page, 'To')).toBeVisible();
    await expectNoSeriousViolations(page);
  });
});
