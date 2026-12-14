import { expect, type Locator, type Page } from '@playwright/test';

import { at, openAt, replay, type Replayed } from './my-journeys-support';
import { type Itinerary, type Journeys, openForm } from './routes-support';
import {
  chooseOption,
  chooseStop,
  expectStopShown,
  itineraryItem,
  journeyCard,
  NEAR_LJUBLJANA,
  stopFieldText,
  stopNamePattern,
  test,
} from './support';

// Journeys from Ljubljana to Kranj on 2026-12-01, answered by a replayed /api/v1/journeys (MOTIS is not needed).

/** The clock of the page: 20 minutes before the first departure. */
const NOW = at('07:40');

interface StopPoint {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
}

const POINTS = {
  ljubljana: { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.05851, lon: 14.51292 },
  ljubljanaAp: { id: 'ijpp_1168813', name: 'Ljubljana AP', lat: 46.05794, lon: 14.5147 },
  kranj: { id: 'ijpp_1122811', name: 'Kranj', lat: 46.23614, lon: 14.35536 },
  medvode: { id: 'e2e_medvode', name: 'Medvode', lat: 46.1417, lon: 14.4114 },
  skofjaLoka: { id: 'e2e_skofja_loka', name: 'Škofja Loka', lat: 46.1655, lon: 14.3066 },
  vizmarje: { id: 'e2e_vizmarje', name: 'Vižmarje', lat: 46.0985, lon: 14.465 },
} satisfies Record<string, StopPoint>;

type Point = keyof typeof POINTS;

const OPERATORS = {
  sz: { id: 'e2e_sz', name: 'Slovenske železnice', url: null },
  arriva: { id: 'e2e_arriva', name: 'Arriva', url: null },
  alpetour: { id: 'e2e_alpetour', name: 'Alpetour', url: null },
  lpp: { id: 'e2e_lpp', name: 'LPP', url: null },
};

type Operator = keyof typeof OPERATORS;

function iso(hhmm: string, plusMinutes = 0): string {
  return new Date(Date.parse(at(hhmm)) + plusMinutes * 60_000).toISOString();
}

function legStop(point: Point, hhmm: string, delay: number | null) {
  return {
    ...POINTS[point],
    scheduled: iso(hhmm),
    expected: delay === null ? null : iso(hhmm, delay),
    time_zone: 'Europe/Ljubljana',
    platform: null,
  };
}

/** A ride with real-time data: `delay` minutes late at both ends. */
function rideLeg(
  mode: 'rail' | 'bus',
  line: string,
  operator: Operator,
  from: Point,
  departure: string,
  to: Point,
  arrival: string,
  delay = 0,
) {
  return {
    mode,
    line,
    headsign: POINTS.kranj.name,
    operator: OPERATORS[operator],
    trip_id: `e2e_${line.replace(/\s+/g, '_')}`,
    from: legStop(from, departure, delay),
    to: legStop(to, arrival, delay),
    delay_minutes: delay,
    delay_source: 'official',
    intermediate_stops: [],
    geometry: [
      [POINTS[from].lat, POINTS[from].lon],
      [POINTS[to].lat, POINTS[to].lon],
    ],
    distance_m: null,
    ticket_url: null,
  };
}

function walkLeg(from: Point, departure: string, to: Point, arrival: string) {
  return {
    mode: 'walk',
    line: null,
    headsign: null,
    operator: null,
    trip_id: null,
    from: legStop(from, departure, null),
    to: legStop(to, arrival, null),
    delay_minutes: null,
    delay_source: null,
    intermediate_stops: [],
    geometry: [
      [POINTS[from].lat, POINTS[from].lon],
      [POINTS[to].lat, POINTS[to].lon],
    ],
    distance_m: 400,
    ticket_url: null,
  };
}

type AnyLeg = ReturnType<typeof rideLeg> | ReturnType<typeof walkLeg>;

function itinerary(id: string, transfers: number, legs: AnyLeg[]): Itinerary {
  const first = legs[0];
  const last = legs[legs.length - 1];
  const departure = first.from.expected ?? first.from.scheduled;
  const arrival = last.to.expected ?? last.to.scheduled;
  return {
    id,
    scheduled_departure: first.from.scheduled,
    expected_departure: first.from.expected,
    scheduled_arrival: last.to.scheduled,
    expected_arrival: last.to.expected,
    duration_minutes: Math.round((Date.parse(arrival) - Date.parse(departure)) / 60_000),
    transfers,
    legs: legs as unknown as Itinerary['legs'],
  };
}

/**
 * The six journeys of the fixture:
 *
 * | Key | Departure | Arrival | Duration | Transfers | Rail | Bus | Walk | Delay | Recommended |
 * | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
 * | A | 08:05 | 08:35 | 30 min | 0 | 30 min | 0 | 0 | 0 | 30 |
 * | B | 08:10 (08:17) | 09:25 (09:32) | 75 min | 0 | 0 | 75 min | 0 | 7 min | 75 |
 * | C | 08:02 | 08:40 | 38 min | 2 | 20 min | 10 min | 0 | 0 | 58 |
 * | D | 08:00 | 08:30 | 30 min | 1 | 12 min | 10 min | 6 min | 0 | 40 |
 * | E | 08:20 | 08:45 | 25 min | 1 | 20 min | 0 | 0 | 0 | 35 |
 * | F | 08:30 (08:33) | 09:00 (09:03) | 30 min | 0 | 30 min | 0 | 0 | 3 min | 30 |
 *
 * Recommended is the duration plus 10 minutes per transfer; A and F tie and A departs earlier.
 * Transfer stops: C at Medvode and Škofja Loka, D at Ljubljana AP, E at Vižmarje. Only B is run by Arriva (line N7).
 */
const ITINERARIES = {
  A: itinerary('e2e-a', 0, [rideLeg('rail', 'LPV 2410', 'sz', 'ljubljana', '08:05', 'kranj', '08:35')]),
  B: itinerary('e2e-b', 0, [rideLeg('bus', 'N7', 'arriva', 'ljubljana', '08:10', 'kranj', '09:25', 7)]),
  C: itinerary('e2e-c', 2, [
    rideLeg('rail', 'LPV 2420', 'sz', 'ljubljana', '08:02', 'medvode', '08:12'),
    rideLeg('bus', '30', 'alpetour', 'medvode', '08:16', 'skofjaLoka', '08:26'),
    rideLeg('rail', 'LPV 2422', 'sz', 'skofjaLoka', '08:30', 'kranj', '08:40'),
  ]),
  D: itinerary('e2e-d', 1, [
    rideLeg('rail', 'LPV 2430', 'sz', 'ljubljana', '08:00', 'ljubljana', '08:12'),
    walkLeg('ljubljana', '08:12', 'ljubljanaAp', '08:18'),
    rideLeg('bus', '1', 'lpp', 'ljubljanaAp', '08:20', 'kranj', '08:30'),
  ]),
  E: itinerary('e2e-e', 1, [
    rideLeg('rail', 'LPV 2440', 'sz', 'ljubljana', '08:20', 'vizmarje', '08:30'),
    rideLeg('rail', 'LPV 2442', 'sz', 'vizmarje', '08:35', 'kranj', '08:45'),
  ]),
  F: itinerary('e2e-f', 0, [rideLeg('rail', 'LPV 2450', 'sz', 'ljubljana', '08:30', 'kranj', '09:00', 3)]),
};

type Key = keyof typeof ITINERARIES;

const ALL: Key[] = ['A', 'B', 'C', 'D', 'E', 'F'];
const RECOMMENDED: Key[] = ['A', 'F', 'E', 'D', 'C', 'B'];
const BY_DEPARTURE: Key[] = ['D', 'C', 'A', 'B', 'E', 'F'];
const BY_ARRIVAL: Key[] = ['D', 'A', 'C', 'E', 'F', 'B'];

/** Hours and minutes of a UTC ISO time in Ljubljana (UTC+1 in December). */
function clock(isoTime: string): string {
  const date = new Date(Date.parse(isoTime) + 3_600_000);
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
}

/** The journey of a card's text: its first time of day is the scheduled or the expected departure. */
function keyOf(text: string): Key | string {
  const first = /\b(\d{1,2}):(\d{2})\b/.exec(text);
  if (!first) return text;
  const shown = `${first[1].padStart(2, '0')}:${first[2]}`;
  const key = ALL.find((candidate) => {
    const { scheduled_departure: scheduled, expected_departure: expected } = ITINERARIES[candidate];
    return clock(scheduled) === shown || (expected !== null && clock(expected) === shown);
  });
  return key ?? text;
}

/** The answer of the replayed API; `max_transfers` keeps only the journeys with at most that many transfers. */
function answer(url: URL): Journeys {
  const max = url.searchParams.get('max_transfers');
  const itineraries = BY_DEPARTURE.map((key) => ITINERARIES[key]).filter(
    (candidate) => max === null || candidate.transfers <= Number(max),
  );
  const journeys = { itineraries, walk: null, earlier_cursor: 'e2e-earlier', later_cursor: 'e2e-later' };
  return journeys;
}

function journeysTable(page: Page, name = 'Journeys'): Locator {
  return page.getByRole('table', { name, exact: true });
}

/** The journey rows of the table: rows with a time of day (the header row has none). */
function journeyRows(page: Page, table = 'Journeys'): Locator {
  return journeysTable(page, table)
    .getByRole('row')
    .filter({ hasText: /\b\d{1,2}:\d{2}\b/ });
}

async function shownKeys(page: Page, table = 'Journeys'): Promise<(Key | string)[]> {
  return (await journeyRows(page, table).allInnerTexts()).map(keyOf);
}

/** Asserts the shown journeys and their order. */
async function expectShown(page: Page, keys: Key[], table = 'Journeys'): Promise<void> {
  await expect.poll(() => shownKeys(page, table), { message: `journeys ${keys.join(', ')}` }).toEqual(keys);
}

function filterField(page: Page): Locator {
  return page.getByRole('textbox', { name: /search|filt(e)?r|iskanje/i });
}

function sortField(page: Page): Locator {
  return page.getByRole('combobox', { name: /sort|order|razvrsti|vrstni red/i });
}

/** Types the filter text and applies it with Enter. */
async function applyFilter(page: Page, text: string): Promise<void> {
  const field = filterField(page);
  await expect(field).toBeVisible();
  await field.fill(text);
  await field.press('Enter');
}

/** Texts of the page's live regions. */
async function liveTexts(page: Page): Promise<string[]> {
  return (await page.locator('[aria-live="polite"], [role="status"]').allTextContents()).map((text) =>
    text.replace(/\s+/g, ' ').trim(),
  );
}

async function expectAnnounced(page: Page, text: RegExp): Promise<void> {
  await expect
    .poll(async () => (await liveTexts(page)).some((live) => text.test(live)), {
      message: `a polite live region says ${text.toString()}`,
    })
    .toBe(true);
}

/** Opens the planner at NOW and plans from the nearest stop (Ljubljana) to Kranj. */
async function planJourneys(page: Page): Promise<Replayed> {
  const replayed = await replay(page, { journeys: answer });
  await openAt(page, '/departures', NOW);
  await showJourneys(page);
  return replayed;
}

/** Shows the journey list: after a reload it may already be there, else "To" is chosen again. */
async function showJourneys(page: Page): Promise<void> {
  await expect(
    journeysTable(page)
      .or(page.getByRole('combobox', { name: 'To', exact: true }))
      .or(page.getByRole('button', { name: 'Change', exact: true }))
      .first(),
  ).toBeVisible();
  if (!(await journeysTable(page).isVisible())) {
    await openForm(page);
    await expectStopShown(page, 'From', 'Ljubljana');
    await chooseStop(page, 'To', 'Kranj');
  }
  await expect(journeysTable(page)).toBeVisible();
  await expect(journeyRows(page).first()).toBeVisible();
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('the journey filter', () => {
  test('a filter field and a sort choice are above the list, the sort is "Recommended" first', async ({ page }) => {
    await planJourneys(page);
    const field = filterField(page);
    const sort = sortField(page);
    await expect(field).toBeVisible();
    await expect(sort).toBeVisible();
    await expect(field).toHaveValue('');
    await expect.poll(() => stopFieldText(sort)).toMatch(/recommended/i);
    await expectShown(page, RECOMMENDED);

    const table = await journeysTable(page).boundingBox();
    for (const control of [field, sort]) {
      const box = await control.boundingBox();
      expect(box!.y, 'the control is above the list').toBeLessThan(table!.y);
    }
  });

  test('time per mode: walk, rail and bus durations', async ({ page }) => {
    await planJourneys(page);

    await applyFilter(page, 'walk:>=5min');
    await expectShown(page, ['D']);

    await applyFilter(page, 'rail:>25min');
    await expectShown(page, ['A', 'F']);

    await applyFilter(page, 'bus:0');
    await expectShown(page, ['A', 'F', 'E']);

    await applyFilter(page, 'rail:>1h');
    await expectShown(page, []);
  });

  test('transfers, departure, arrival and delay', async ({ page }) => {
    await planJourneys(page);

    await applyFilter(page, 'transfers:<=1');
    await expectShown(page, ['A', 'F', 'E', 'D', 'B']);
    await expect(filterField(page)).toHaveAccessibleDescription(/≤ 1/u);

    await applyFilter(page, 'transfers:0');
    await expectShown(page, ['A', 'F', 'B']);

    await applyFilter(page, 'departure:>=8:20');
    await expectShown(page, ['F', 'E']);

    await applyFilter(page, 'arrival:<8:40');
    await expectShown(page, ['A', 'D']);

    await applyFilter(page, 'delay:<5min');
    await expectShown(page, ['A', 'F', 'E', 'D', 'C']);

    await applyFilter(page, 'transfers:<=1 bus:0 departure:<8:30');
    await expectShown(page, ['A', 'E']);
  });

  test('words search the stops, lines and operators, without regard to case and diacritics', async ({ page }) => {
    await planJourneys(page);

    await applyFilter(page, 'medvode');
    await expectShown(page, ['C']);

    await applyFilter(page, 'skofja');
    await expectShown(page, ['C']);

    await applyFilter(page, 'Vižmarje');
    await expectShown(page, ['E']);

    await applyFilter(page, 'arriva');
    await expectShown(page, ['B']);

    await applyFilter(page, 'n7');
    await expectShown(page, ['B']);

    await applyFilter(page, 'alpetour');
    await expectShown(page, ['C']);

    await applyFilter(page, '"LPV 2440"');
    await expectShown(page, ['E']);

    await applyFilter(page, '');
    await expectShown(page, RECOMMENDED);
  });

  test('a filter that hides every journey says so and keeps "Earlier" and "Later"', async ({ page }) => {
    await planJourneys(page);
    await applyFilter(page, 'zzzz');
    await expect(journeyRows(page)).toHaveCount(0);
    await expect(page.getByText(/\bno\b[^.]*\bjourneys?\b|\bnone\b|\bmatch/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Earlier', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Later', exact: true })).toBeVisible();
    await expectAnnounced(page, /\b0 of 6\b/);

    await applyFilter(page, '');
    await expectShown(page, RECOMMENDED);
  });

  test('a selected journey that the filter hides is no longer selected nor drawn on the map', async ({ page }) => {
    await planJourneys(page);
    const map = page.getByRole('region', { name: 'Map', exact: true });
    const journeyShown = map.getByText('Map of the selected journey.', { exact: false });
    const cardA = journeyCard(itineraryItem(journeysTable(page), ITINERARIES.A.id));
    await cardA.click();
    await expect(cardA).toHaveAttribute('aria-pressed', 'true');
    await expect(journeyShown).toBeAttached();

    await applyFilter(page, 'arriva');
    await expectShown(page, ['B']);
    await expect(journeyShown).toHaveCount(0);
    await expect(journeysTable(page).locator('[aria-pressed="true"]')).toHaveCount(0);

    await applyFilter(page, '');
    await expectShown(page, RECOMMENDED);
    await expect(cardA).toHaveAttribute('aria-pressed', 'false');
    await expect(journeyShown).toHaveCount(0);
  });

  test('transfers:<=1 asks the API for at most one transfer, an empty filter no longer does', async ({ page }) => {
    const replayed = await planJourneys(page);
    expect(replayed.journeysRequests.length).toBeGreaterThan(0);
    expect(replayed.journeysRequests.every((url) => !url.searchParams.has('max_transfers'))).toBe(true);

    await applyFilter(page, 'transfers:<=1');
    await expect
      .poll(() => replayed.journeysRequests.some((url) => url.searchParams.get('max_transfers') === '1'), {
        message: 'a journeys request with max_transfers=1',
      })
      .toBe(true);
    const filtered = replayed.journeysRequests.find((url) => url.searchParams.get('max_transfers') === '1')!;
    expect(filtered.searchParams.get('to_stop_id')).toBe(POINTS.kranj.id);
    await expectShown(page, ['A', 'F', 'E', 'D', 'B']);

    const sent = replayed.journeysRequests.length;
    await applyFilter(page, '');
    await expect
      .poll(() => replayed.journeysRequests.slice(sent).some((url) => !url.searchParams.has('max_transfers')), {
        message: 'a journeys request without max_transfers',
      })
      .toBe(true);
    await expectShown(page, RECOMMENDED);
  });

  test('a polite live region tells how many journeys are shown', async ({ page }) => {
    await planJourneys(page);
    await applyFilter(page, 'bus:0');
    await expectShown(page, ['A', 'F', 'E']);
    await expectAnnounced(page, /\b3 of 6\b/);

    await applyFilter(page, 'walk:>=5min');
    await expectShown(page, ['D']);
    await expectAnnounced(page, /\b1 of 6\b/);
  });

  test('the field is described by the understood filter, or by the error, which keeps the applied filter', async ({
    page,
  }) => {
    await planJourneys(page);
    const field = filterField(page);

    await applyFilter(page, 'walk:>=5min');
    await expectShown(page, ['D']);
    await expect(field).toHaveAccessibleDescription(/≥ 5 min/u);
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');

    await applyFilter(page, 'walk:soon');
    await expect(field).toHaveAccessibleDescription(/“soon” is not a valid value for/u);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(/“soon” is not a valid value for/u).first()).toBeVisible();
    // keepRecordOnError (the default of DfFilterInput): the record applied before the error stays.
    await expectShown(page, ['D']);

    await applyFilter(page, 'transfers:>');
    await expect(field).toHaveAccessibleDescription(/The comparison at character \d+ has no value\./u);
    await expectShown(page, ['D']);

    await applyFilter(page, 'walk:>=5min');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await expectShown(page, ['D']);
  });

  test('a relative time counts from when the filter is applied, Enter applies the same text again', async ({
    page,
  }) => {
    await planJourneys(page);
    // 07:40 and the seconds the page took: arrivals before about 08:37.
    await applyFilter(page, 'arrival:<+57min');
    await expectShown(page, ['A', 'D']);

    await page.clock.fastForward(10 * 60_000);
    // 10 minutes later Enter on the unchanged text gives arrivals before about 08:47.
    await filterField(page).press('Enter');
    await expectShown(page, ['A', 'E', 'D', 'C']);
  });

  test('the search button applies the text as Enter does, and the applied filter is announced', async ({ page }) => {
    await planJourneys(page);
    const field = filterField(page);
    await field.fill('walk:>=5 min');
    const search = page.getByRole('button', { name: 'Search', exact: true });
    await expect(search).toBeVisible();
    await search.click();
    await expectShown(page, ['D']);
    await expect(field).toHaveAccessibleDescription(/≥ 5 min/u);
    await expectAnnounced(page, /≥ 5 min/u);
  });

  test('the help button opens the named help dialog', async ({ page }) => {
    await planJourneys(page);
    const help = page.getByRole('button', { name: 'Search help', exact: true });
    await expect(help).toBeVisible();
    await help.click();
    const dialog = page.getByRole('dialog', { name: 'Searching', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Columns', exact: true })).toBeVisible();
    await expect(dialog.getByText(/transfers/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(filterField(page)).toHaveValue('');
  });
});

test.describe('the journey sort', () => {
  test('departure, arrival and transfers order the list', async ({ page }) => {
    await planJourneys(page);
    const sort = sortField(page);

    await chooseOption(page, sort, /^departure/i);
    await expectShown(page, BY_DEPARTURE);

    await chooseOption(page, sort, /^arrival/i);
    await expectShown(page, BY_ARRIVAL);

    await chooseOption(page, sort, /^transfers/i);
    await expect
      .poll(async () => {
        const keys = await shownKeys(page);
        const counts = keys.map((key) => (key in ITINERARIES ? ITINERARIES[key as Key].transfers : -1));
        return { keys: [...keys].sort(), ordered: counts.every((count, i) => i === 0 || count >= counts[i - 1]) };
      })
      .toEqual({ keys: ALL, ordered: true });

    await chooseOption(page, sort, /^recommended/i);
    await expectShown(page, RECOMMENDED);
  });

  test('the filtered journeys keep the chosen order', async ({ page }) => {
    await planJourneys(page);
    await chooseOption(page, sortField(page), /^departure/i);
    await applyFilter(page, 'bus:0');
    await expectShown(page, ['A', 'E', 'F']);
  });

  test('the sort choice stays after a reload, the filter text does not', async ({ page }) => {
    await planJourneys(page);
    await chooseOption(page, sortField(page), /^arrival/i);
    await applyFilter(page, 'bus:0');
    await expectShown(page, ['A', 'E', 'F']);

    await page.reload();
    await showJourneys(page);
    await expect.poll(() => stopFieldText(sortField(page))).toMatch(/arrival/i);
    await expect(filterField(page)).toHaveValue('');
    await expectShown(page, BY_ARRIVAL);
  });
});

test.describe('with a Slovenian browser', () => {
  test.use({ locale: 'sl-SI' });

  test('the English field names are accepted', async ({ page }) => {
    await replay(page, { journeys: answer });
    await page.clock.install({ time: new Date(NOW) });
    await page.goto('/departures');
    const experience = page.getByRole('dialog', { name: 'Izberite način prikaza' });
    await expect(experience).toBeVisible();
    await experience.getByRole('radio', { name: 'Živahno', exact: true }).check();
    await experience.getByRole('button', { name: 'Nadaljuj', exact: true }).click();
    await expect(experience).toBeHidden();

    const change = page.getByRole('button', { name: 'Spremeni', exact: true });
    const to = page.getByRole('combobox', { name: 'Do', exact: true });
    await expect(to.or(change).first()).toBeVisible();
    if (await change.isVisible()) await change.click();
    await to.fill('Kranj');
    await page
      .getByRole('option', { name: stopNamePattern('Kranj') })
      .first()
      .click();
    await expect(journeyRows(page, 'Povezave').first()).toBeVisible();

    await applyFilter(page, 'transfers:<=1');
    await expectShown(page, ['A', 'F', 'E', 'D', 'B'], 'Povezave');
    await expect(filterField(page)).toHaveAccessibleDescription(/≤ 1/u);

    // The decimal comma of Slovenian.
    await applyFilter(page, 'walk:>=0,1h');
    await expectShown(page, ['D'], 'Povezave');
  });
});
