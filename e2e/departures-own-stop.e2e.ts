import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import type { Departure } from './routes-support';
import {
  chooseExperience,
  departureItems,
  departuresBoard,
  escapeRegExp,
  expectNoSeriousViolations,
  inServiceHours,
  isApiRequest,
  NEAR_LJUBLJANA,
  test,
} from './support';

/** The two bus stops "Lesce ŽP" on opposite sides of the road. */
const LESCE_NAME = 'Lesce ŽP';
/** Towards Bled. */
const LESCE_BLED_SIDE = 'ijpp_1126805';
/** Towards Radovljica. */
const LESCE_RADOVLJICA_SIDE = 'ijpp_1126806';
/** First stops of the rides towards Bled. */
const TOWARDS_BLED = /^(Bled Union|Vrba)\b/u;

const DEPARTURES = '/api/v1/departures';

function nearbyStops(page: Page): Locator {
  return page.getByRole('group', { name: 'Nearby stops', exact: true });
}

function chips(page: Page): Locator {
  return nearbyStops(page).getByRole('checkbox');
}

/** The chips named after the Lesce ŽP stops: the From stop first, then the other one. */
function lesceChips(page: Page): Locator {
  return nearbyStops(page).getByRole('checkbox', { name: new RegExp(`^${escapeRegExp(LESCE_NAME)}\\b`, 'u') });
}

/** Accessible name of a chip, read from its ARIA snapshot. */
async function chipName(chip: Locator): Promise<string> {
  const snapshot = await chip.ariaSnapshot();
  const name = /^- checkbox "((?:[^"\\]|\\.)*)"/mu.exec(snapshot);
  expect(name, `name of the chip in ${snapshot}`).not.toBeNull();
  return name![1].replace(/\\(.)/gu, '$1');
}

/** Same line, headsign and scheduled time: one departure. */
function departureKey(departure: Departure): string {
  return `${departure.line}|${departure.headsign}|${departure.scheduled_departure}`;
}

async function stopDepartures(request: APIRequestContext, stopId: string): Promise<Departure[]> {
  const response = await request.get(`${DEPARTURES}?${new URLSearchParams({ stop_id: stopId }).toString()}`);
  expect(response.status(), response.url()).toBe(200);
  return (await response.json()) as Departure[];
}

/** Waits for the answer of the board's departures request for exactly the given stops. */
function boardAnswer(page: Page, stopIds: string[]): Promise<Departure[]> {
  const expected = [...stopIds].sort().join();
  return page
    .waitForResponse((response) => {
      if (response.request().method() !== 'GET' || !isApiRequest(response.url(), DEPARTURES)) return false;
      return new URL(response.url()).searchParams.getAll('stop_id').sort().join() === expected;
    })
    .then(async (response) => {
      expect(response.status(), response.url()).toBe(200);
      return (await response.json()) as Departure[];
    });
}

/** Opens the board of a Lesce ŽP stop and waits for its nearby stops. */
async function openLesce(page: Page, stopId: string): Promise<Departure[]> {
  const answer = boardAnswer(page, [stopId]);
  await page.goto(`/departures?stop=${stopId}`);
  await chooseExperience(page);
  await expect(page.getByRole('heading', { level: 2, name: LESCE_NAME, exact: true })).toBeVisible();
  await expect(chips(page).first()).toBeVisible();
  return answer;
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test('each Lesce ŽP stop lists only the departures from its own side of the road', async ({ page, request }) => {
  test.skip(!inServiceHours(), 'no departures expected at this hour');
  const radovljicaSide = await openLesce(page, LESCE_RADOVLJICA_SIDE);
  const bledSide = await stopDepartures(request, LESCE_BLED_SIDE);
  test.skip(radovljicaSide.length === 0 && bledSide.length === 0, 'no departures from Lesce ŽP at this hour');

  for (const departure of radovljicaSide) {
    expect(departure.stop_id, departureKey(departure)).toBe(LESCE_RADOVLJICA_SIDE);
    expect(departure.next_stops[0] ?? '', `${departureKey(departure)} leaves towards Radovljica`).not.toMatch(
      TOWARDS_BLED,
    );
  }
  for (const departure of bledSide) expect(departure.stop_id, departureKey(departure)).toBe(LESCE_BLED_SIDE);

  const radovljicaKeys = new Set(radovljicaSide.map(departureKey));
  const bledKeys = new Set(bledSide.map(departureKey));
  expect([...radovljicaKeys].sort(), 'the two stops list different departures').not.toEqual([...bledKeys].sort());
  expect(
    [...radovljicaKeys].filter((key) => bledKeys.has(key)),
    'departures listed under both stops',
  ).toEqual([]);

  if (radovljicaSide.length > 0) await expect(departureItems(departuresBoard(page)).first()).toBeVisible();
});

test('with both Lesce ŽP stops on the board no departure is listed twice', async ({ page }) => {
  test.skip(!inServiceHours(), 'no departures expected at this hour');
  await openLesce(page, LESCE_BLED_SIDE);
  const other = lesceChips(page).nth(1);
  await expect(other).not.toBeChecked();

  const merged = boardAnswer(page, [LESCE_BLED_SIDE, LESCE_RADOVLJICA_SIDE]);
  await other.click();
  await expect(other).toBeChecked();
  const departures = await merged;
  test.skip(departures.length === 0, 'no departures from Lesce ŽP at this hour');

  const keys = departures.map(departureKey);
  expect(
    keys.filter((key, index) => keys.indexOf(key) !== index),
    'departures in the answer twice',
  ).toEqual([]);

  const items = departureItems(departuresBoard(page));
  await expect(items.first()).toBeVisible();
  const rows = (await items.allInnerTexts()).map((text) => text.replace(/\s+/gu, ' ').trim());
  expect(
    rows.filter((row, index) => rows.indexOf(row) !== index),
    'rows shown twice',
  ).toEqual([]);
  await expectNoSeriousViolations(page);
});

test('"Nearby stops" starts with the From stop, checked; the last checked chip cannot be unchecked', async ({
  page,
}) => {
  await openLesce(page, LESCE_BLED_SIDE);
  const from = chips(page).first();
  const other = lesceChips(page).nth(1);
  await expect(from).toHaveAccessibleName(new RegExp(`^${escapeRegExp(LESCE_NAME)}\\b`, 'u'));
  await expect(from).toBeChecked();
  await expect(from).toHaveAttribute('aria-checked', 'true');
  await expect(other).not.toBeChecked();

  // The only checked chip.
  await expect(from).toHaveAttribute('aria-disabled', 'true');
  await from.click({ force: true });
  await expect(from).toBeChecked();
  await expectNoSeriousViolations(page);

  const merged = boardAnswer(page, [LESCE_BLED_SIDE, LESCE_RADOVLJICA_SIDE]);
  await other.click();
  await expect(other).toBeChecked();
  await merged;
  await expect(from).not.toHaveAttribute('aria-disabled', 'true');

  const otherOnly = boardAnswer(page, [LESCE_RADOVLJICA_SIDE]);
  await from.click();
  await expect(from).not.toBeChecked();
  const departures = await otherOnly;
  for (const departure of departures) expect(departure.stop_id, departureKey(departure)).toBe(LESCE_RADOVLJICA_SIDE);
  await expect(other).toHaveAttribute('aria-disabled', 'true');
  await other.click({ force: true });
  await expect(other).toBeChecked();
});

test('nearby stop chips show no distance', async ({ page }) => {
  await openLesce(page, LESCE_BLED_SIDE);
  const all = chips(page);
  expect(await all.count()).toBeGreaterThan(1);
  for (const chip of await all.all()) {
    const name = await chipName(chip);
    expect(name).not.toMatch(/\d\s*k?m\b/u);
    expect(await chip.innerText()).not.toMatch(/\d\s*k?m\b/u);
  }
});

test('the Lesce ŽP chips name the directions the API gives, different ones', async ({ page }) => {
  const nearby = page.waitForResponse(
    (response) => response.request().method() === 'GET' && isApiRequest(response.url(), '/api/v1/stops/nearby'),
  );
  await openLesce(page, LESCE_BLED_SIDE);
  const answer = (await (await nearby).json()) as { id: string; name: string; direction: string | null }[];
  // A direction needs enough departures in the next hours, so the API may leave it out at some times of the day.
  const directions = answer.filter((stop) => stop.name === LESCE_NAME).map((stop) => stop.direction);
  expect(directions).toHaveLength(2);

  const lesce = lesceChips(page);
  await expect(lesce).toHaveCount(2);
  const names = [await chipName(lesce.nth(0)), await chipName(lesce.nth(1))];
  const shown = names.map((name) => /\btowards (.+?)(?:,|$)/u.exec(name)?.[1] ?? null);
  expect([...shown].sort(), names.join(' / ')).toEqual([...directions].sort());
  if (shown[0] && shown[1]) expect(shown[0], names.join(' / ')).not.toBe(shown[1]);
});

test('a chip toggles with Space and with Enter', async ({ page }) => {
  await openLesce(page, LESCE_BLED_SIDE);
  const other = lesceChips(page).nth(1);
  await expect(other).not.toBeChecked();
  await other.focus();
  await expect(other).toBeFocused();

  await page.keyboard.press('Space');
  await expect(other).toBeChecked();
  await page.keyboard.press('Space');
  await expect(other).not.toBeChecked();

  await page.keyboard.press('Enter');
  await expect(other).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(other).not.toBeChecked();
});
