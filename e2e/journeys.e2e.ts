import { expect, type Page, type Response } from '@playwright/test';

import {
  chooseExperience,
  chooseStop,
  clearStop,
  departuresBoard,
  DESTINATION,
  detailsControl,
  escapeRegExp,
  expectNoSeriousViolations,
  expectStopShown,
  isApiRequest,
  itineraryItems,
  journeyCard,
  journeysList,
  ljubljanaParts,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  OTHER_STOP,
  STOP_IDS,
  stopField,
  stopFieldText,
  tabTo,
  test,
} from './support';

const JOURNEYS = '/api/v1/journeys';
/** The prompt the planner shows while "To" is empty. */
const CHOOSE_TO = 'Choose where the journey ends.';

interface Itinerary {
  id: string;
  scheduled_departure: string;
  expected_departure: string | null;
  scheduled_arrival: string;
  expected_arrival: string | null;
  legs: unknown[];
}

interface Journeys {
  itineraries: Itinerary[];
  earlier_cursor: string | null;
  later_cursor: string | null;
}

function journeysResponse(page: Page, match: (url: URL) => boolean = () => true): Promise<Response> {
  return page.waitForResponse((response) => {
    if (!isApiRequest(response.url(), JOURNEYS) || response.request().method() !== 'GET') return false;
    return match(new URL(response.url()));
  });
}

async function journeysFrom(response: Response): Promise<Journeys> {
  expect(response.status(), response.url()).toBe(200);
  return (await response.json()) as Journeys;
}

function isArriveBy(url: URL): boolean {
  return /^(true|1)$/i.test(url.searchParams.get('arrive_by') ?? '');
}

/** Chooses "To" and returns the first journeys answer. */
async function planToDestination(page: Page): Promise<Journeys> {
  const answer = journeysResponse(page, (url) => url.searchParams.get('to_stop_id') === STOP_IDS[DESTINATION]);
  await chooseStop(page, 'To', DESTINATION);
  const journeys = await journeysFrom(await answer);
  await expect(page.getByRole('heading', { name: 'Journeys', exact: true })).toBeVisible();
  return journeys;
}

/** Sets the time part of the "Depart at" / "Arrive by" field to the given moment's Ljubljana hour and minute. */
async function setTime(page: Page, mode: 'Depart at' | 'Arrive by', target: Date): Promise<void> {
  const field = timeInput(page, mode);
  await expect(field).toBeVisible();
  const { hour, minute } = ljubljanaParts(target);
  await field.fill(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
  await field.press('Tab');
}

/** The time part of the date and time field shown for `mode`. */
function timeInput(page: Page, mode: 'Depart at' | 'Arrive by') {
  return page.getByRole('combobox', { name: `${mode} Time`, exact: true });
}

/** A moment a few hours from now on the same Ljubljana day, or null late in the evening. */
function laterToday(hours: number): Date | null {
  const target = new Date(Date.now() + hours * 3_600_000);
  target.setSeconds(0, 0);
  return ljubljanaParts(target).day === ljubljanaParts(new Date()).day ? target : null;
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await page.goto('/plan');
  await chooseExperience(page);
  await expect(page.getByRole('heading', { name: 'Plan a journey', exact: true })).toBeVisible();
});

test('"From" is the nearest stop and "To" is empty, with "Leave now" chosen', async ({ page }) => {
  await expectStopShown(page, 'From', NEAREST_STOP);
  const to = stopField(page, 'To');
  await expect(to).toBeVisible();
  await expect(to).toHaveValue('');
  expect(await stopFieldText(to)).not.toMatch(new RegExp(`${NEAREST_STOP}|${DESTINATION}`));

  const when = page.getByRole('radiogroup', { name: 'When', exact: true });
  await expect(when.getByRole('radio', { name: 'Leave now', exact: true })).toBeChecked();
  await expect(when.getByRole('radio', { name: 'Depart at', exact: true })).not.toBeChecked();
  await expect(when.getByRole('radio', { name: 'Arrive by', exact: true })).not.toBeChecked();
  await expect(page.locator('.journey-form-time')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Swap from and to', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change stop', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Destination', { exact: true })).toHaveCount(0);
  await expectNoSeriousViolations(page);
});

test('choosing "To" lists journeys, each a card with times, stops, time per mode and transfers', async ({ page }) => {
  await expectStopShown(page, 'From', NEAREST_STOP);
  const journeys = await planToDestination(page);
  expect(journeys.itineraries.length).toBeGreaterThan(0);

  const list = journeysList(page);
  await expect(list).toBeVisible();
  const items = itineraryItems(list);
  await expect(items.first()).toBeVisible();
  await expect(items).toHaveCount(journeys.itineraries.length);
  for (const text of await items.allInnerTexts()) {
    expect(text.match(/\b\d{1,2}:\d{2}\b/g)?.length ?? 0, `departure and arrival in "${text}"`).toBeGreaterThanOrEqual(
      2,
    );
    expect(text, 'time per mode').toMatch(/\d+\s*(min|h)/);
    expect(text, 'boarding and alighting stop').toContain('→');
  }
  await expect(journeyCard(items.first())).toHaveAttribute('aria-pressed', 'false');
  await expect(detailsControl(items.first())).toBeVisible();
  await expect(items.first().getByRole('list', { name: 'Legs', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Earlier', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Later', exact: true })).toBeVisible();
  await expectNoSeriousViolations(page);
});

test('"Later" and "Earlier" load the next and the previous page of journeys', async ({ page }) => {
  const first = await planToDestination(page);
  const list = journeysList(page);
  await expect(itineraryItems(list).first()).toBeVisible();
  const shown = await list.innerText();

  expect(first.later_cursor).not.toBeNull();
  const laterAnswer = journeysResponse(page, (url) => url.searchParams.get('page_cursor') === first.later_cursor);
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  const later = await journeysFrom(await laterAnswer);
  expect(later.itineraries.length).toBeGreaterThan(0);
  expect(later.itineraries.map((itinerary) => itinerary.id)).not.toEqual(
    first.itineraries.map((itinerary) => itinerary.id),
  );
  await expect.poll(() => list.innerText()).not.toBe(shown);
  const laterShown = await list.innerText();

  expect(later.earlier_cursor).not.toBeNull();
  const earlierAnswer = journeysResponse(page, (url) => url.searchParams.get('page_cursor') === later.earlier_cursor);
  await page.getByRole('button', { name: 'Earlier', exact: true }).click();
  const earlier = await journeysFrom(await earlierAnswer);
  expect(earlier.itineraries.length).toBeGreaterThan(0);
  await expect.poll(() => list.innerText()).not.toBe(laterShown);
  const firstLaterDeparture = Math.min(...later.itineraries.map((it) => Date.parse(it.scheduled_departure)));
  for (const itinerary of earlier.itineraries) {
    expect(Date.parse(itinerary.scheduled_departure), itinerary.id).toBeLessThanOrEqual(firstLaterDeparture);
  }
});

test('"Arrive by" with a time lists journeys arriving no later than that time', async ({ page }) => {
  const target = laterToday(3);
  test.skip(target === null, 'three hours from now is tomorrow');
  await planToDestination(page);

  await page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: 'Arrive by' }).check();
  const time = timeInput(page, 'Arrive by');
  await expect(time).toBeVisible();
  // The field starts at the current time.
  const shown = /^(\d{1,2}):(\d{2})/.exec(await time.inputValue());
  expect(shown, 'Time shows hours and minutes').not.toBeNull();
  const now = ljubljanaParts(new Date());
  expect(Math.abs(Number(shown![1]) * 60 + Number(shown![2]) - (now.hour * 60 + now.minute))).toBeLessThanOrEqual(2);
  await expectNoSeriousViolations(page);

  const { hour, minute } = ljubljanaParts(target!);
  const answer = journeysResponse(page, (url) => {
    const value = url.searchParams.get('time');
    return isArriveBy(url) && !!value && ljubljanaParts(new Date(value)).hour === hour;
  });
  await setTime(page, 'Arrive by', target!);
  const response = await answer;
  const requested = new Date(new URL(response.url()).searchParams.get('time')!);
  expect(ljubljanaParts(requested)).toEqual({
    day: ljubljanaParts(target!).day,
    hour,
    minute,
  });

  const journeys = await journeysFrom(response);
  expect(journeys.itineraries.length).toBeGreaterThan(0);
  for (const itinerary of journeys.itineraries) {
    const arrival = itinerary.expected_arrival ?? itinerary.scheduled_arrival;
    expect(Date.parse(arrival), itinerary.id).toBeLessThanOrEqual(target!.getTime() + 59_000);
  }
  await expect(itineraryItems(journeysList(page))).toHaveCount(journeys.itineraries.length);
});

test('"Depart at" with a time lists journeys leaving from that time', async ({ page }) => {
  const target = laterToday(2);
  test.skip(target === null, 'two hours from now is tomorrow');
  await planToDestination(page);

  await page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: 'Depart at' }).check();
  const { hour } = ljubljanaParts(target!);
  const answer = journeysResponse(page, (url) => {
    const value = url.searchParams.get('time');
    return !isArriveBy(url) && !!value && ljubljanaParts(new Date(value)).hour === hour;
  });
  await setTime(page, 'Depart at', target!);
  const journeys = await journeysFrom(await answer);
  expect(journeys.itineraries.length).toBeGreaterThan(0);
  for (const itinerary of journeys.itineraries) {
    const departure = itinerary.expected_departure ?? itinerary.scheduled_departure;
    expect(Date.parse(departure), itinerary.id).toBeGreaterThanOrEqual(target!.getTime() - 60_000);
  }

  // "Leave now" plans from the current time again, without a time field.
  const nowAnswer = journeysResponse(page, (url) => {
    const value = url.searchParams.get('time');
    return !isArriveBy(url) && (!value || Math.abs(Date.parse(value) - Date.now()) < 5 * 60_000);
  });
  await page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: 'Leave now' }).check();
  await expect(page.locator('.journey-form-time')).toHaveCount(0);
  const current = await journeysFrom(await nowAnswer);
  // A sparse timetable can reach past the target with later journeys; the first one leaves before it.
  expect(current.itineraries.length).toBeGreaterThan(0);
  expect(Date.parse(current.itineraries[0].scheduled_departure)).toBeLessThan(target!.getTime());
});

test('"Swap from and to" swaps the stops and plans the way back', async ({ page }) => {
  await planToDestination(page);
  const back = journeysResponse(
    page,
    (url) =>
      url.searchParams.get('from_stop_id') === STOP_IDS[DESTINATION] &&
      url.searchParams.get('to_stop_id') === STOP_IDS[NEAREST_STOP],
  );
  await page.getByRole('button', { name: 'Swap from and to', exact: true }).click();
  await expectStopShown(page, 'From', DESTINATION);
  await expectStopShown(page, 'To', NEAREST_STOP);
  const journeys = await journeysFrom(await back);
  expect(journeys.itineraries.length).toBeGreaterThan(0);
  await expect(itineraryItems(journeysList(page)).first()).toBeVisible();
});

test('selecting a journey draws it on the map and shows its legs, a second press removes it', async ({ page }) => {
  await planToDestination(page);
  const items = itineraryItems(journeysList(page));
  await expect(items.first()).toBeVisible();
  const map = page.getByRole('region', { name: 'Map', exact: true });
  await expect(map).toBeVisible();
  // The map draws on a WebGL canvas; its text equivalent and the marker at the journey's end are in the DOM.
  const journeyShown = map.getByText('Map of the selected journey.', { exact: false });
  const endMarker = map.locator('.stop-map-marker--end');
  // No journey is drawn until one is selected.
  await expect(journeyShown).toHaveCount(0);
  await expect(journeyCard(items).and(page.locator('[aria-pressed="true"]'))).toHaveCount(0);

  const chosen = (await items.count()) > 1 ? items.nth(1) : items.first();
  await journeyCard(chosen).click();
  await expect(journeyCard(chosen)).toHaveAttribute('aria-pressed', 'true');
  await expect(journeyCard(items).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
  await expect(chosen.getByRole('list', { name: 'Legs', exact: true })).toBeVisible();
  await expect(journeyShown).toBeAttached();
  await expect(endMarker).toBeVisible();
  await expectNoSeriousViolations(page);

  await journeyCard(chosen).click();
  await expect(journeyCard(chosen)).toHaveAttribute('aria-pressed', 'false');
  await expect(journeyShown).toHaveCount(0);
});

test('clearing "To" removes the journeys and asks where the journey ends, keeping "From"', async ({ page }) => {
  await planToDestination(page);

  await clearStop(page, 'To');
  await expect(page.getByRole('heading', { name: 'Journeys', exact: true })).toHaveCount(0);
  await expect(page.getByText(CHOOSE_TO, { exact: true })).toBeVisible();
  await expectStopShown(page, 'From', NEAREST_STOP);
  await expect(departuresBoard(page)).toHaveCount(0);
});

test('"Clear To" is reached with Tab and empties "To", removing the journeys', async ({ page }) => {
  await planToDestination(page);
  // One clear control per field.
  await expect(page.getByRole('button', { name: /^clear\b.*\bTo$/i })).toHaveCount(1);
  const clear = page.getByRole('button', { name: 'Clear To', exact: true });

  await stopField(page, 'From').focus();
  await tabTo(page, clear);
  await expect(clear).toBeFocused();
  await page.keyboard.press('Enter');

  const to = stopField(page, 'To');
  await expect(to).toHaveValue('');
  await expect.poll(() => stopFieldText(to)).not.toContain(DESTINATION);
  await expect(page.getByRole('heading', { name: 'Journeys', exact: true })).toHaveCount(0);
  await expect(page.getByText(CHOOSE_TO, { exact: true })).toBeVisible();
  await expectStopShown(page, 'From', NEAREST_STOP);
});

test('the stop chosen in "From" and in "To" describes its field', async ({ page }) => {
  const contains = (name: string) => new RegExp(escapeRegExp(name));
  await expectStopShown(page, 'From', NEAREST_STOP);
  await expect(stopField(page, 'From')).toHaveAccessibleDescription(contains(NEAREST_STOP));

  await chooseStop(page, 'From', OTHER_STOP);
  await expect(stopField(page, 'From')).toHaveAccessibleDescription(contains(OTHER_STOP));

  await planToDestination(page);
  await expect(stopField(page, 'To')).toHaveAccessibleDescription(contains(DESTINATION));
});

const STOP_ZONE = 'Europe/Ljubljana';

/** UTC offset of `zone` at `at`, in minutes. */
function offsetMinutes(zone: string, at: Date): number {
  const name =
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      timeZoneName: 'longOffset',
    })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

/** Offset of an ISO 8601 time with offset, in minutes; null without one. */
function isoOffsetMinutes(iso: string): number | null {
  if (iso.endsWith('Z')) return 0;
  const match = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  if (!match) return null;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

function zoneParts(zone: string, at: Date): { day: string; hour: number; minute: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    day: `${value('year')}-${value('month')}-${value('day')}`,
    hour: Number(value('hour')),
    minute: Number(value('minute')),
    weekday: value('weekday'),
  };
}

/** Pattern of a 24-hour clock time, with or without a leading zero. */
function clockPattern(hour: number, minute: number): string {
  return `0?${hour}:${String(minute).padStart(2, '0')}`;
}

/** "1 h", "30 min", "5 h 30 min". */
function differenceText(minutes: number): string {
  const absolute = Math.abs(minutes);
  const hours = Math.floor(absolute / 60);
  const rest = absolute % 60;
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/** The hint under the time field that compares the stop's time with the browser's. */
function timeHint(page: Page) {
  return page.getByText(/^\s*Time at /);
}

/** Asserts the hint for a stop in Europe/Ljubljana and the time `at`, with the browser in `browserZone`. */
async function expectTimeHint(page: Page, stop: string, at: Date, browserZone: string): Promise<void> {
  const difference = offsetMinutes(STOP_ZONE, at) - offsetMinutes(browserZone, at);
  expect(difference, 'the browser zone has another offset than the stop').not.toBe(0);
  const there = zoneParts(STOP_ZONE, at);
  const here = zoneParts(browserZone, at);
  const pattern = new RegExp(
    `^\\s*Time at ${escapeRegExp(stop)}: ${differenceText(difference)} ${difference > 0 ? 'ahead of' : 'behind'} ` +
      `yours\\. ${clockPattern(there.hour, there.minute)} there is (.+) for you\\.\\s*$`,
  );
  const hint = timeHint(page);
  await expect(hint).toHaveCount(1);
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(pattern);

  const local = pattern.exec(await hint.innerText())![1];
  const localClock = clockPattern(here.hour, here.minute);
  expect(local, 'the time for the browser').toMatch(new RegExp(`(^|\\D)${localClock}($|\\D)`));
  if (here.day === there.day) {
    expect(local, 'the same day shows only the time').toMatch(new RegExp(`^${localClock}$`));
  } else {
    const dayOfMonth = String(Number(here.day.slice(8)));
    expect(local, 'another day shows the weekday or the date').toMatch(
      new RegExp(`${here.weekday}|(^|\\D)0?${dayOfMonth}(\\D|$)`),
    );
  }
}

async function chooseWhen(page: Page, mode: 'Leave now' | 'Depart at' | 'Arrive by'): Promise<void> {
  await page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: mode }).check();
}

test('with the browser in the stop\'s time zone "Depart at" and "Arrive by" show no time hint', async ({ page }) => {
  // "From" is in Europe/Belgrade, the browser in Europe/Ljubljana: other zone name, same offset.
  await planToDestination(page);
  await chooseWhen(page, 'Depart at');
  await expect(timeInput(page, 'Depart at')).toBeVisible();
  await expect(timeHint(page)).toHaveCount(0);
  await chooseWhen(page, 'Arrive by');
  await expect(timeInput(page, 'Arrive by')).toBeVisible();
  await expect(timeHint(page)).toHaveCount(0);
});

test.describe('with the browser in Europe/Belgrade', () => {
  test.use({ timezoneId: 'Europe/Belgrade' });

  test('"Arrive by" in the time of "To" (Europe/Ljubljana) shows no time hint, the offsets being equal', async ({
    page,
  }) => {
    await planToDestination(page);
    await chooseWhen(page, 'Arrive by');
    await expect(timeInput(page, 'Arrive by')).toBeVisible();
    await expect(timeHint(page)).toHaveCount(0);
  });
});

test.describe('with the browser in America/New_York', () => {
  const BROWSER_ZONE = 'America/New_York';
  test.use({ timezoneId: BROWSER_ZONE });

  test('"Depart at" starts at the current time of "From" and shows how it differs from the browser\'s', async ({
    page,
  }) => {
    await planToDestination(page);
    await chooseWhen(page, 'Depart at');
    const time = timeInput(page, 'Depart at');
    await expect(time).toBeVisible();
    const shown = /^(\d{1,2}):(\d{2})/.exec(await time.inputValue());
    expect(shown, 'Time shows hours and minutes').not.toBeNull();
    const now = ljubljanaParts(new Date());
    expect(
      Math.abs(Number(shown![1]) * 60 + Number(shown![2]) - (now.hour * 60 + now.minute)),
      "the time is Ljubljana's current time",
    ).toBeLessThanOrEqual(2);
    await expect(timeHint(page)).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('"Depart at" with a time typed in the time of "From" asks for journeys from that time, with the hint', async ({
    page,
  }) => {
    const target = laterToday(2);
    test.skip(target === null, 'two hours from now is tomorrow in Ljubljana');
    await planToDestination(page);
    await chooseWhen(page, 'Depart at');

    const { hour } = ljubljanaParts(target!);
    const answer = journeysResponse(page, (url) => {
      const value = url.searchParams.get('time');
      return !isArriveBy(url) && !!value && ljubljanaParts(new Date(value)).hour === hour;
    });
    await setTime(page, 'Depart at', target!);
    const response = await answer;
    const requested = new URL(response.url()).searchParams.get('time')!;
    expect(ljubljanaParts(new Date(requested))).toEqual(ljubljanaParts(target!));
    expect(isoOffsetMinutes(requested), `offset of ${requested}`).toBe(offsetMinutes(STOP_ZONE, target!));
    await expect(timeInput(page, 'Depart at')).toHaveValue(
      new RegExp(`^${clockPattern(ljubljanaParts(target!).hour, ljubljanaParts(target!).minute)}`),
    );

    // The hint stays after the field loses focus.
    await expect(timeInput(page, 'Depart at')).not.toBeFocused();
    await expectTimeHint(page, NEAREST_STOP, target!, BROWSER_ZONE);
    await expectNoSeriousViolations(page);
  });

  test('switching from "Depart at" to "Arrive by" keeps the chosen time', async ({ page }) => {
    const target = laterToday(3);
    test.skip(target === null, 'three hours from now is tomorrow in Ljubljana');
    await planToDestination(page);
    await chooseWhen(page, 'Depart at');
    await setTime(page, 'Depart at', target!);
    await expectTimeHint(page, NEAREST_STOP, target!, BROWSER_ZONE);

    const answer = journeysResponse(page, (url) => {
      const value = url.searchParams.get('time');
      return isArriveBy(url) && !!value;
    });
    await chooseWhen(page, 'Arrive by');
    const requested = new URL((await answer).url()).searchParams.get('time')!;
    expect(ljubljanaParts(new Date(requested))).toEqual(ljubljanaParts(target!));

    const { hour, minute } = ljubljanaParts(target!);
    await expect(timeInput(page, 'Arrive by')).toHaveValue(new RegExp(`^${clockPattern(hour, minute)}`));
    await expectTimeHint(page, DESTINATION, target!, BROWSER_ZONE);
  });
});

test.describe('with the browser in Asia/Kolkata', () => {
  const BROWSER_ZONE = 'Asia/Kolkata';
  test.use({ timezoneId: BROWSER_ZONE });

  test('"Arrive by" edits the time of "To" and the hint gives the difference in hours and minutes', async ({
    page,
  }) => {
    const target = laterToday(3);
    test.skip(target === null, 'three hours from now is tomorrow in Ljubljana');
    await planToDestination(page);
    await chooseWhen(page, 'Arrive by');

    const { hour } = ljubljanaParts(target!);
    const answer = journeysResponse(page, (url) => {
      const value = url.searchParams.get('time');
      return isArriveBy(url) && !!value && ljubljanaParts(new Date(value)).hour === hour;
    });
    await setTime(page, 'Arrive by', target!);
    const response = await answer;
    const requested = new URL(response.url()).searchParams.get('time')!;
    expect(ljubljanaParts(new Date(requested))).toEqual(ljubljanaParts(target!));
    expect(isoOffsetMinutes(requested), `offset of ${requested}`).toBe(offsetMinutes(STOP_ZONE, target!));
    await expect(timeInput(page, 'Arrive by')).toHaveValue(
      new RegExp(`^${clockPattern(ljubljanaParts(target!).hour, ljubljanaParts(target!).minute)}`),
    );
    await expectTimeHint(page, DESTINATION, target!, BROWSER_ZONE);
    await expectNoSeriousViolations(page);
  });
});
