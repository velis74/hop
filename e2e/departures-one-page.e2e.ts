import { expect, type Locator, type Page } from '@playwright/test';

import {
  BUSY_STOP,
  changeSearch,
  chooseExperience,
  clearStop,
  closeNavigation,
  departureItems,
  departuresList,
  departuresOrNone,
  DESTINATION,
  detailsControl,
  escapeRegExp,
  expectNoSeriousViolations,
  focusedHeading,
  inServiceHours,
  itineraryItems,
  journeysList,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  openNavigation,
  OTHER_STOP,
  searchStop,
  STOP_IDS,
  stopField,
  tripResponse,
  test,
} from './support';

/** The heading of the departures board of `stop`. */
function boardHeading(page: Page, stop: string): Locator {
  return page.getByRole('heading', { level: 2, name: stop, exact: true });
}

function backToList(page: Page): Locator {
  return page.getByRole('button', { name: 'Back to the list', exact: true });
}

function pathOf(page: Page): string {
  return new URL(page.url()).pathname;
}

/** Opens a page of a new context and answers the experience dialog. */
async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await chooseExperience(page);
}

/** Opens the form when it is collapsed to its summary. */
async function openForm(page: Page): Promise<void> {
  const change = changeSearch(page);
  if (await change.isVisible()) await change.click();
}

/**
 * Chooses "To" and shows the journeys: at once on wide screens, after "Find journeys" with the form collapsed to its
 * summary on narrow ones.
 */
async function planTo(page: Page, isMobile: boolean, stop: string = DESTINATION): Promise<void> {
  await openForm(page);
  await searchStop(page, 'To', stop);
  if (isMobile) {
    await page.getByRole('button', { name: 'Find journeys', exact: true }).click();
    await expect(page.getByText(new RegExp(`→\\s*${escapeRegExp(stop)}\\b`, 'u')).first()).toBeVisible();
    await expect(changeSearch(page)).toBeVisible();
    await expect(stopField(page, 'To')).toBeHidden();
  }
  await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
  await expect(departuresList(page)).toHaveCount(0);
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('one page', () => {
  test('the navigation has "Departures" and no "Plan"', async ({ page }) => {
    await openPage(page, '/');
    const navigation = await openNavigation(page);
    await expect(navigation.getByRole('link', { name: 'Departures', exact: true })).toBeVisible();
    await expect(navigation.getByRole('link', { name: 'Plan', exact: true })).toHaveCount(0);
    await navigation.getByRole('link', { name: 'Departures', exact: true }).click();
    await closeNavigation(page);
    await expect.poll(() => pathOf(page)).toBe('/departures');
    await expect(stopField(page, 'From')).toBeVisible();
    await expect(stopField(page, 'To')).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('/plan opens /departures', async ({ page }) => {
    await openPage(page, '/plan');
    await expect.poll(() => pathOf(page)).toBe('/departures');
    await expect(stopField(page, 'From')).toBeVisible();
  });

  test('/plan/journey opens /departures/journey with the same query', async ({ page }) => {
    const visited: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname + new URL(frame.url()).search);
    });
    await page.goto('/plan/journey?e2e=1');
    await expect.poll(() => visited).toContain('/departures/journey?e2e=1');
    expect(pathOf(page)).not.toMatch(/^\/plan\b/u);
  });

  test('/plan/ride/<trip id> opens /departures/ride/<trip id> with the same query', async ({ page }) => {
    const query = `from=${STOP_IDS[NEAREST_STOP]}&to=${STOP_IDS[OTHER_STOP]}`;
    await page.goto(`/plan/ride/no-such-ride?${query}`);
    await expect(page).toHaveURL(new RegExp(`/departures/ride/no-such-ride\\?${escapeRegExp(query)}$`, 'u'));
  });
});

test.describe('From only', () => {
  test('a stop in the address shows its board and nearby stops, no journeys', async ({ page }) => {
    await openPage(page, `/departures?stop=${STOP_IDS[NEAREST_STOP]}`);
    await expect(stopField(page, 'From')).toBeVisible();
    await expect(stopField(page, 'To')).toBeVisible();
    await expect(stopField(page, 'To')).toHaveValue('');
    await expect(page.getByRole('radiogroup', { name: 'When', exact: true })).toBeVisible();
    await expect(boardHeading(page, NEAREST_STOP)).toBeVisible();
    await expect(page.getByRole('group', { name: 'Nearby stops', exact: true })).toBeVisible();
    await expect(journeysList(page)).toHaveCount(0);
    if (inServiceHours()) await expect(departuresOrNone(page, NEAREST_STOP)).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('a stop chosen in "From" shows its board, kept in the address', async ({ page }) => {
    await openPage(page, '/departures');
    await expect(boardHeading(page, NEAREST_STOP)).toBeVisible();
    await searchStop(page, 'From', OTHER_STOP);
    await expect(page).toHaveURL(new RegExp(`[?&]stop=${STOP_IDS[OTHER_STOP]}\\b`, 'u'));
    await expect(boardHeading(page, OTHER_STOP)).toBeVisible();
    await expect(journeysList(page)).toHaveCount(0);
    if (inServiceHours()) await expect(departuresOrNone(page, OTHER_STOP)).toBeVisible();
    await expectNoSeriousViolations(page);
  });
});

test.describe('From and To', () => {
  test('choosing "To" shows journeys in place of the board; clearing "To" shows the board again', async ({
    page,
    isMobile,
  }) => {
    await openPage(page, '/departures');
    await expect(boardHeading(page, NEAREST_STOP)).toBeVisible();

    await planTo(page, isMobile);
    await expect(boardHeading(page, NEAREST_STOP)).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await openForm(page);
    await clearStop(page, 'To');
    await expect(stopField(page, 'To')).toHaveValue('');
    await expect(journeysList(page)).toHaveCount(0);
    await expect(boardHeading(page, NEAREST_STOP)).toBeVisible();
    if (inServiceHours()) await expect(departuresOrNone(page, NEAREST_STOP)).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('a journey opens its details in place of the list; "Back to the list" returns', async ({ page, isMobile }) => {
    await openPage(page, '/departures');
    await planTo(page, isMobile);

    await detailsControl(itineraryItems(journeysList(page)).first())
      .first()
      .click();
    await expect(page).toHaveURL(/\/departures\/journey\b/u);
    await focusedHeading(page);
    await expect(journeysList(page)).toBeHidden();
    await expectNoSeriousViolations(page);

    await backToList(page).click();
    await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
    await expect(backToList(page)).toHaveCount(0);
    expect(await focusedHeading(page)).toBe('Journeys');
  });

  test('the browser Back returns from journey details to the journey list', async ({ page, isMobile }) => {
    await openPage(page, '/departures');
    await planTo(page, isMobile);

    await detailsControl(itineraryItems(journeysList(page)).first())
      .first()
      .click();
    await expect(page).toHaveURL(/\/departures\/journey\b/u);
    await focusedHeading(page);

    await page.goBack();
    await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
    await expect(departuresList(page)).toHaveCount(0);
    expect(await focusedHeading(page)).toBe('Journeys');
  });
});

test.describe('departures and ride details', () => {
  test.beforeEach(() => {
    test.skip(!inServiceHours(), 'no departures expected at this hour');
  });

  test('a departure opens its ride details in place of the board; "Back to the list" returns', async ({ page }) => {
    await openPage(page, `/departures?stop=${STOP_IDS[BUSY_STOP]}`);
    const list = departuresList(page, BUSY_STOP);
    await expect(departureItems(list).first()).toBeVisible();

    const answer = tripResponse(page);
    await detailsControl(departureItems(list).first()).first().click();
    await answer;
    await expect(page).toHaveURL(/\/departures\/ride\//u);
    await focusedHeading(page);
    await expect(page.getByRole('list', { name: /^Stops\b/u })).toBeVisible();
    await expect(list).toBeHidden();
    await expect(page.getByRole('main')).not.toContainText('Platform not known');
    await expectNoSeriousViolations(page);

    await backToList(page).click();
    await expect(departureItems(departuresList(page, BUSY_STOP)).first()).toBeVisible();
    await expect(boardHeading(page, BUSY_STOP)).toBeVisible();
    expect(await focusedHeading(page)).toContain(BUSY_STOP);
  });

  test('the browser Back returns from ride details to the board', async ({ page }) => {
    await openPage(page, `/departures?stop=${STOP_IDS[NEAREST_STOP]}`);
    const list = departuresList(page);
    await expect(departureItems(list).first()).toBeVisible();

    const answer = tripResponse(page);
    await detailsControl(departureItems(list).first()).first().click();
    await answer;
    await expect(page).toHaveURL(/\/departures\/ride\//u);
    await focusedHeading(page);
    await expect(page.getByRole('main')).not.toContainText('Platform not known');

    await page.goBack();
    await expect(departureItems(departuresList(page)).first()).toBeVisible();
    await expect(boardHeading(page, NEAREST_STOP)).toBeVisible();
    await expect(journeysList(page)).toHaveCount(0);
  });

  test('departure rows have no operator column; the ride details name the operator', async ({ page }) => {
    await openPage(page, `/departures?stop=${STOP_IDS[BUSY_STOP]}`);
    const list = departuresList(page, BUSY_STOP);
    const item = departureItems(list).first();
    await expect(item).toBeVisible();
    await expect(list.getByRole('columnheader', { name: 'Operator', exact: true })).toHaveCount(0);
    const rowText = await item.innerText();

    const answer = tripResponse(page);
    await detailsControl(item).first().click();
    const trip = await answer;
    test.skip(!trip.operator, 'the first departure has no operator');
    const operator = trip.operator!.name;
    await expect(page.getByRole('main')).toContainText(operator);
    await expect(page.getByRole('main')).not.toContainText('Platform not known');

    // The headsign of a ride may itself contain the operator's name.
    if (!trip.headsign.includes(operator))
      expect(rowText, 'the row does not name the operator').not.toContain(operator);
  });
});
