import { type APIResponse, expect, type Locator, type Page } from '@playwright/test';

import {
  card,
  cardNames,
  clockDistance,
  DEPARTURES,
  type Departure,
  ljubljanaIso,
  minutesOfDay,
  openForm,
  openStart,
  R2,
  R6,
  type RouteStop,
  seedRoutes,
  setVisibility,
  STOPS,
} from './routes-support';
import {
  chooseStop,
  departuresBoard,
  escapeRegExp,
  expectNoSeriousViolations,
  focusedHeading,
  hhmm,
  isApiRequest,
  NEAR_LJUBLJANA,
  tabTo,
  test,
} from './support';

const MISSED = 'Did I miss it?';
const FIELD = 'Train, line or time';
const COUNTDOWN = /Departs in \d+ min(?: \(\d+ min (?:late|early)\))?|Departs now/u;
const BOTH_STOPS = 'Ljubljana, Ljubljana AP|Ljubljana AP, Ljubljana';
const TWO_HOURS = 2 * 3_600_000;

/** Departures from a stop from 2 hours ago to 2 hours from now, cancelled ones included, optionally of one line. */
async function searchWindow(page: Page, stop: RouteStop, line?: string): Promise<Departure[]> {
  const query = new URLSearchParams({
    stop_id: stop.id,
    start: ljubljanaIso(new Date(Date.now() - TWO_HOURS)),
    window_minutes: '240',
    include_cancelled: 'true',
  });
  if (line) query.set('line', line);
  const response = await page.request.get(`${DEPARTURES}?${query.toString()}`);
  expect(response.status(), response.url()).toBe(200);
  return (await response.json()) as Departure[];
}

function departs(departure: Departure): number {
  return Date.parse(departure.expected_departure ?? departure.scheduled_departure);
}

/**
 * A departure from `stop`, departing between `from` and `to` ms from now, that is the only departure of the search
 * window the API matches by its line.
 */
async function uniqueLine(page: Page, stop: RouteStop, from: number, to: number): Promise<Departure | undefined> {
  const now = Date.now();
  const candidates = (await searchWindow(page, stop)).filter(
    (departure) =>
      !departure.cancelled && departure.line && departs(departure) - now >= from && departs(departure) - now <= to,
  );
  for (const candidate of candidates) {
    if ((await searchWindow(page, stop, candidate.line)).length === 1) return candidate;
  }
  return undefined;
}

/** The "Did I miss it?" button of the start screen, outside the route cards. */
function missedButton(scope: Page | Locator): Locator {
  return scope.getByRole('button', { name: MISSED, exact: true });
}

/** The "Did I miss it?" button of the start screen when route cards have their own. */
async function startMissedButton(page: Page): Promise<Locator> {
  await openForm(page);
  const cards = await Promise.all((await cardNames(page)).map((name) => card(page, name).elementHandle()));
  let found: Locator | undefined;
  await expect(async () => {
    for (const button of await missedButton(page).all()) {
      const inCard = await button.evaluate(
        (element, regions) => regions.some((region) => region?.contains(element)),
        cards,
      );
      if (!inCard) {
        found = button;
        return;
      }
    }
    throw new Error('no "Did I miss it?" button outside the route cards');
  }).toPass();
  return found!;
}

function missedDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: MISSED, exact: true });
}

function panels(page: Page): Locator {
  return page.getByRole('region', { name: MISSED, exact: true });
}

async function search(page: Page, opener: Locator, text: string): Promise<void> {
  await opener.click();
  const dialog = missedDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: FIELD, exact: true }).fill(text);
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
}

/** Minutes of "HH:MM" pairs in a text, in order. */
function clockTimes(text: string): number[] {
  return [...text.matchAll(/\b(\d{2}):(\d{2})\b/gu)].map((match) => Number(match[1]) * 60 + Number(match[2]));
}

function expectWindowTimes(text: string, at: number): void {
  const [start, end] = clockTimes(text).slice(-2);
  expect(clockDistance(start, minutesOfDay(new Date(at - TWO_HOURS))), `start of "${text}"`).toBeLessThanOrEqual(1);
  expect(clockDistance(end, minutesOfDay(new Date(at + TWO_HOURS))), `end of "${text}"`).toBeLessThanOrEqual(1);
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('on the start screen', () => {
  test.beforeEach(async ({ page }) => {
    await openStart(page);
  });

  test('"Did I miss it?" is offered while "To" is empty', async ({ page }) => {
    await expect(missedButton(page)).toBeVisible();
    await chooseStop(page, 'To', 'Kranj');
    await expect(missedButton(page)).toHaveCount(0);
  });

  test('the dialog asks for a train, line or time and requires it', async ({ page }) => {
    let searches = 0;
    page.on('request', (request) => {
      if (isApiRequest(request.url(), DEPARTURES) && new URL(request.url()).searchParams.has('start')) searches += 1;
    });
    await missedButton(page).click();
    const dialog = missedDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: FIELD, exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    await dialog.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(dialog.getByText('This field is required.', { exact: true })).toBeVisible();
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(500);
    expect(searches, 'no search').toBe(0);
  });

  for (const close of ['Escape', 'Cancel'] as const) {
    test(`${close} closes the dialog without an answer and returns focus`, async ({ page }) => {
      await missedButton(page).click();
      const dialog = missedDialog(page);
      await dialog.getByRole('textbox', { name: FIELD, exact: true }).fill('ZZZ 99999');
      if (close === 'Escape') await page.keyboard.press('Escape');
      else await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(panels(page)).toHaveCount(0);
      await expect(missedButton(page)).toBeFocused();
    });
  }

  test('a line search answers for the coming ride in a panel above the departures and focuses it', async ({
    page,
    isMobile,
  }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');

    const request = page.waitForRequest(
      (candidate) => isApiRequest(candidate.url(), DEPARTURES) && new URL(candidate.url()).searchParams.has('line'),
    );
    const sent = Date.now();
    await search(page, missedButton(page), departure!.line);
    const query = new URL((await request).url()).searchParams;
    expect(query.get('stop_id')).toBe(STOPS.ljubljana.id);
    expect(query.get('line')).toBe(departure!.line);
    expect(query.get('window_minutes')).toBe('240');
    expect(query.get('include_cancelled')).toBe('true');
    const start = query.get('start')!;
    expect(start, 'start has an offset').toMatch(/(Z|[+-]\d{2}:\d{2})$/u);
    expect(Math.abs(Date.parse(start) - (sent - TWO_HOURS))).toBeLessThanOrEqual(2 * 60_000);

    await expect(missedDialog(page)).toBeHidden();
    const panel = panels(page);
    await expect(panel).toHaveCount(1);
    await expect(panel).toContainText(departure!.line);
    await expect(panel).toContainText(departure!.headsign);
    await expect(panel).toContainText('Ljubljana');
    await expect(panel).toContainText(COUNTDOWN);
    await expect(panel.getByRole('heading', { level: 3, name: MISSED, exact: true })).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    if (isMobile) {
      await page.getByRole('button', { name: 'Show departures', exact: true }).click();
      expect(await focusedHeading(page)).not.toBe(MISSED);
    } else {
      // Without a departure in the next 60 minutes the board shows its empty text instead of the table.
      const board = departuresBoard(page).or(page.getByText('No departures in the next 60 minutes.', { exact: true }));
      await expect(board).toBeVisible();
      const above = await panel.evaluate(
        (element, list) => !!(element.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING),
        await board.elementHandle(),
      );
      expect(above, 'the panel precedes the departures').toBe(true);
    }
  });

  test('a line search for a ride that has left says how long ago', async ({ page }) => {
    const departures = await searchWindow(page, STOPS.ljubljana);
    const now = Date.now();
    const lineKey = (line: string) => line.replace(/\s+/g, '').toLowerCase();
    const departure = departures.find(
      (candidate) =>
        !candidate.cancelled &&
        candidate.line &&
        now - Date.parse(candidate.scheduled_departure) >= 10 * 60_000 &&
        now - Date.parse(candidate.scheduled_departure) <= 110 * 60_000 &&
        now - departs(candidate) >= 2 * 60_000 &&
        departures.filter((other) => lineKey(other.line) === lineKey(candidate.line)).length === 1,
    );
    test.skip(!departure, 'no suitable departure found');

    const lineSearch = page.waitForResponse(
      (response) =>
        isApiRequest(response.url(), DEPARTURES) &&
        new URL(response.url()).searchParams.get('line') === departure!.line,
    );
    const status = page.waitForResponse((response) =>
      /^\/api\/v1\/trips\/[^/]+\/status$/u.test(new URL(response.url()).pathname),
    );
    await search(page, missedButton(page), departure!.line);
    // The answers the app got: the real-time data of a ride can change after the test's own search.
    const listed = ((await (await lineSearch).json()) as Departure[]).find(
      (candidate) => candidate.trip_id === departure!.trip_id,
    )!;
    const answer = (await (await status).json()) as {
      real_time: boolean;
      state: string;
      boarding: { scheduled_departure: string; expected_departure: string | null };
    };
    const realTime = answer.real_time;
    const departed =
      answer.state === 'arrived' && !realTime
        ? departs(listed)
        : Date.parse(answer.boarding.expected_departure ?? answer.boarding.scheduled_departure);
    const panel = panels(page);
    await expect(panel).toContainText(/Departed \d+ min ago/u);
    const text = await panel.innerText();
    const minutes = Number(/Departed (\d+) min ago/u.exec(text)![1]);
    const expected = Math.floor((Date.now() - departed) / 60_000);
    expect(Math.abs(minutes - expected), text).toBeLessThanOrEqual(1);
    // The ride's status decides: a running ride has real-time data even when its departure listed none.
    if (realTime) expect(text).not.toContain('according to the timetable');
    else expect(text).toContain('according to the timetable');
  });

  test('a search with no match names the stop and the 4-hour window', async ({ page }) => {
    const sent = Date.now();
    await search(page, missedButton(page), 'ZZZ 99999');
    const message = page.getByText(/^No departure of ZZZ 99999 from Ljubljana between \d{2}:\d{2} and \d{2}:\d{2}$/u);
    await expect(message).toBeVisible();
    expectWindowTimes(await message.innerText(), sent);
    await expectNoSeriousViolations(page);
  });

  test('with a nearby stop checked the no-match answer names both stops', async ({ page }) => {
    const nearby = page
      .getByRole('group', { name: 'Nearby stops', exact: true })
      .getByRole('checkbox', { name: /^Ljubljana AP, /u });
    await expect(nearby).toBeVisible();
    await nearby.check();
    await search(page, missedButton(page), 'ZZZ 99999');
    await expect(
      page.getByText(
        new RegExp(`^No departure of ZZZ 99999 from (${BOTH_STOPS}) between \\d{2}:\\d{2} and \\d{2}:\\d{2}$`, 'u'),
      ),
    ).toBeVisible();
  });

  for (const separator of [':', '.']) {
    test(`a time search ("HH${separator}MM") answers for the departure at that minute`, async ({ page }) => {
      const departures = await searchWindow(page, STOPS.ljubljana);
      const departure = departures.find(
        (candidate) =>
          !candidate.cancelled &&
          Date.parse(candidate.scheduled_departure) - Date.now() >= 2 * 60_000 &&
          Date.parse(candidate.scheduled_departure) - Date.now() <= TWO_HOURS - 5 * 60_000,
      );
      test.skip(!departure, 'no suitable departure found');
      const time = hhmm(departure!.scheduled_departure);
      const sameMinute = departures.filter((other) => hhmm(other.scheduled_departure) === time);

      await search(page, missedButton(page), time.replace(':', separator));
      if (sameMinute.length > 1) {
        const choices = page.getByRole('button', {
          name: new RegExp(`${escapeRegExp(time)}`, 'u'),
        });
        for (const other of sameMinute) {
          await expect(
            page.getByRole('button', {
              name: new RegExp(`${escapeRegExp(other.line)}.*${escapeRegExp(other.headsign)}.*${time}`, 'u'),
            }),
          ).toBeVisible();
        }
        await page
          .getByRole('button', {
            name: new RegExp(`${escapeRegExp(departure!.line)}.*${escapeRegExp(departure!.headsign)}.*${time}`, 'u'),
          })
          .first()
          .click();
        await expect(choices).toHaveCount(0);
      }
      const panel = panels(page);
      await expect(panel).toContainText(departure!.line);
      await expect(panel).toContainText(departure!.headsign);
    });
  }

  test('a time between departures offers those within 15 minutes, or answers at once for one', async ({ page }) => {
    const departures = await searchWindow(page, STOPS.ljubljana);
    const now = Date.now();
    const scheduled = departures.map((departure) => Date.parse(departure.scheduled_departure));
    const within = (at: number, minutes: number) =>
      departures.filter((_, i) => Math.abs(scheduled[i] - at) <= minutes * 60_000);
    // A minute with no departure, whose neighbours within 14 and 16 minutes are the same and inside the window.
    let target: number | undefined;
    for (let minute = 20; minute <= 95 && target === undefined; minute += 1) {
      const at = Math.floor((now + minute * 60_000) / 60_000) * 60_000;
      const atMinute = departures.some(
        (departure) => hhmm(departure.scheduled_departure) === hhmm(new Date(at).toISOString()),
      );
      if (!atMinute && within(at, 14).length > 0 && within(at, 14).length === within(at, 16).length) target = at;
    }
    test.skip(target === undefined, 'no suitable departure found');
    const near = within(target!, 15);
    const time = hhmm(new Date(target!).toISOString());

    await search(page, missedButton(page), time);
    const panel = panels(page);
    if (near.length === 1) {
      await expect(panel).toContainText(near[0].line);
    } else {
      for (const departure of near) {
        await expect(
          page
            .getByRole('button', {
              name: new RegExp(
                `${escapeRegExp(departure.line)}.*${escapeRegExp(departure.headsign)}.*` +
                  hhmm(departure.scheduled_departure),
                'u',
              ),
            })
            .first(),
        ).toBeVisible();
      }
      await expectNoSeriousViolations(page);
      await page
        .getByRole('button', {
          name: new RegExp(`${escapeRegExp(near[0].line)}.*${escapeRegExp(near[0].headsign)}`, 'u'),
        })
        .first()
        .click();
      await expect(panel).toContainText(near[0].line);
    }
  });

  test('a time with no departure within 15 minutes, or outside the window, has no departure', async ({ page }) => {
    const departures = await searchWindow(page, STOPS.ljubljana);
    const scheduled = departures.map((departure) => Date.parse(departure.scheduled_departure));
    const sent = Date.now();
    const later = sent + 3 * 3_600_000;
    const laterTime = hhmm(new Date(later).toISOString());
    await search(page, missedButton(page), laterTime);
    const outside = page.getByText(
      new RegExp(`^No departure at ${laterTime} from Ljubljana between \\d{2}:\\d{2} and \\d{2}:\\d{2}$`, 'u'),
    );
    await expect(outside).toBeVisible();
    expectWindowTimes(await outside.innerText(), sent);

    let gap: number | undefined;
    for (let minute = -100; minute <= 100 && gap === undefined; minute += 1) {
      const at = Math.floor((sent + minute * 60_000) / 60_000) * 60_000;
      if (scheduled.every((time) => Math.abs(time - at) > 17 * 60_000)) gap = at;
    }
    test.skip(gap === undefined, 'no gap of more than half an hour between departures');
    const gapTime = hhmm(new Date(gap!).toISOString());
    await search(page, missedButton(page), gapTime);
    await expect(
      page.getByText(
        new RegExp(`^No departure at ${gapTime} from Ljubljana between \\d{2}:\\d{2} and \\d{2}:\\d{2}$`, 'u'),
      ),
    ).toBeVisible();
  });
});

test.describe('the answer panel', () => {
  test('its live region is set once, a changed delay replaces it, and it has Details and Close', async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 5 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');

    // Every poll gets the first live answer, so the status changes only by `extraDelay`.
    let extraDelay = 0;
    const answers = new Map<string, { response: APIResponse; body: string }>();
    await page.route(
      (url) => /^\/api\/v1\/trips\/[^/]+\/status$/u.test(url.pathname),
      async (route) => {
        let answer = answers.get(route.request().url());
        if (!answer) {
          const response = await route.fetch();
          answer = { response, body: await response.text() };
          answers.set(route.request().url(), answer);
        }
        const { response } = answer;
        const status = JSON.parse(answer.body) as {
          boarding: {
            delay_minutes: number | null;
            scheduled_departure: string;
            expected_departure?: string | null;
          };
        };
        if (extraDelay) {
          const delay = (status.boarding.delay_minutes ?? 0) + extraDelay;
          status.boarding.delay_minutes = delay;
          if ('expected_departure' in status.boarding)
            status.boarding.expected_departure = new Date(
              Date.parse(status.boarding.scheduled_departure) + delay * 60_000,
            ).toISOString();
        }
        await route.fulfill({ response, json: status });
      },
    );
    await page.clock.install();
    await openStart(page);
    await search(page, missedButton(page), departure!.line);
    const panel = panels(page);
    await expect(panel).toContainText(COUNTDOWN);
    const live = panel.getByRole('status');
    await expect(live).toHaveCount(1);
    await expect(live).not.toHaveText('');
    expect(
      await live.evaluate((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        return (
          (element.getAttribute('aria-live') ?? 'polite') === 'polite' &&
          (box.width <= 1 || box.height <= 1 || style.clip !== 'auto' || style.clipPath !== 'none')
        );
      }),
      'a visually hidden polite live region',
    ).toBe(true);
    const announced = await live.innerText();
    const countdown = (await panel.innerText()).match(COUNTDOWN)![0];

    await page.clock.runFor(60_000);
    await expect.poll(async () => (await panel.innerText()).match(COUNTDOWN)?.[0]).not.toBe(countdown);
    expect(await live.innerText(), 'the live region is not set again').toBe(announced);

    extraDelay = 5;
    await page.clock.runFor(31_000);
    await expect.poll(() => live.innerText()).not.toBe(announced);

    const ride = page.waitForURL(/\/ride\/[^?]+\?(?=.*\bfrom=)(?=.*\bat=)/u);
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await ride;
    expect(decodeURIComponent(new URL(page.url()).pathname)).toBe(`/ride/${departure!.trip_id}`);
    await focusedHeading(page);
    await expect(
      page.getByRole('heading', { level: 2, name: new RegExp(escapeRegExp(departure!.line), 'u') }),
    ).toBeFocused();
  });

  test('"Close" removes the panel and returns focus to "Did I miss it?"', async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');
    await openStart(page);
    await search(page, missedButton(page), departure!.line);
    const panel = panels(page);
    await expect(panel).toHaveCount(1);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(missedButton(page)).toBeFocused();
  });

  test('the panel refreshes the ride every 30 seconds while the page is visible', async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');
    let refreshes = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (
        url.pathname === `/api/v1/trips/${encodeURIComponent(departure!.trip_id)}/status` ||
        decodeURIComponent(url.pathname) === `/api/v1/trips/${departure!.trip_id}/status`
      ) {
        if (url.searchParams.has('from_stop_id') && url.searchParams.has('at')) refreshes += 1;
      }
    });
    await page.clock.install();
    await openStart(page);
    await search(page, missedButton(page), departure!.line);
    await expect(panels(page)).toContainText(departure!.line);
    await page.clock.runFor(1000);
    const start = refreshes;
    await page.clock.runFor(25_000);
    expect(refreshes).toBe(start);
    await page.clock.runFor(6_000);
    await expect.poll(() => refreshes).toBe(start + 1);

    await setVisibility(page, true);
    await page.clock.runFor(61_000);
    expect(refreshes, 'no refresh while hidden').toBe(start + 1);
  });

  test('the dialog and the panel work with the keyboard alone', async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');
    await openStart(page);
    await tabTo(page, missedButton(page));
    await page.keyboard.press('Enter');
    const dialog = missedDialog(page);
    await expect(dialog).toBeVisible();
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((element) => element.contains(document.activeElement)), key).toBe(true);
    }
    await dialog.getByRole('textbox', { name: FIELD, exact: true }).focus();
    await page.keyboard.type(departure!.line);
    await tabTo(page, dialog.getByRole('button', { name: 'Search', exact: true }), 6);
    await page.keyboard.press('Space');
    await expect(dialog).toBeHidden();
    const close = panels(page).getByRole('button', {
      name: 'Close',
      exact: true,
    });
    await tabTo(page, close);
    await page.keyboard.press('Enter');
    await expect(panels(page)).toHaveCount(0);
    await expect(missedButton(page)).toBeFocused();
  });

  test('a choice of several departures is taken with the keyboard', async ({ page }) => {
    const departures = await searchWindow(page, STOPS.ljubljana);
    let line: string | undefined;
    for (const candidate of new Set(departures.map((departure) => departure.line).filter(Boolean))) {
      if ((await searchWindow(page, STOPS.ljubljana, candidate)).length > 1) {
        line = candidate;
        break;
      }
    }
    test.skip(!line, 'no line with several departures found');
    await openStart(page);
    await search(page, missedButton(page), line!);
    const panel = panels(page);
    await expect(panel).toContainText('Several departures match. Choose one:');
    const choice = panel.getByRole('listitem').first().getByRole('button');
    await tabTo(page, choice);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('listitem')).toHaveCount(0);
    await expect(panel).toContainText(line!);
    await expect(panel.getByRole('heading', { name: MISSED, exact: true })).toBeFocused();
  });
});

test.describe('in a route card', () => {
  test('each card searches its "from" stop and shows the answer inside the card, one panel at a time', async ({
    page,
  }) => {
    const ljubljana = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    const fromKranj = await uniqueLine(page, STOPS.kranj, 2 * 60_000, TWO_HOURS);
    test.skip(!ljubljana || !fromKranj, 'no suitable departure found');
    await seedRoutes(page, [R6, R2]);
    await openStart(page);
    const commute = card(page, 'Ljubljana to Kranj');
    const kranj = card(page, 'Kranj to Lesce-Bled');
    await expect(missedButton(commute)).toBeVisible();
    await expect(missedButton(kranj)).toBeVisible();

    // The start screen's panel first.
    await search(page, await startMissedButton(page), ljubljana!.line);
    await expect(panels(page)).toHaveCount(1);
    await expect(commute.getByRole('region', { name: MISSED, exact: true })).toHaveCount(0);

    const request = page.waitForRequest(
      (candidate) => isApiRequest(candidate.url(), DEPARTURES) && new URL(candidate.url()).searchParams.has('line'),
    );
    await search(page, missedButton(commute), ljubljana!.line);
    expect(new URL((await request).url()).searchParams.get('stop_id')).toBe(STOPS.ljubljana.id);
    const inCard = commute.getByRole('region', { name: MISSED, exact: true });
    await expect(inCard).toContainText(ljubljana!.line);
    await expect(inCard.getByRole('heading', { level: 4, name: MISSED, exact: true })).toBeVisible();
    await expect(panels(page), 'the start screen panel is gone').toHaveCount(1);
    await expectNoSeriousViolations(page);

    const kranjRequest = page.waitForRequest(
      (candidate) => isApiRequest(candidate.url(), DEPARTURES) && new URL(candidate.url()).searchParams.has('line'),
    );
    await search(page, missedButton(kranj), fromKranj!.line);
    expect(new URL((await kranjRequest).url()).searchParams.get('stop_id')).toBe(STOPS.kranj.id);
    const inKranj = kranj.getByRole('region', { name: MISSED, exact: true });
    await expect(inKranj).toContainText(fromKranj!.line);
    await expect(inKranj).toContainText('Kranj');
    await expect(panels(page)).toHaveCount(1);
    await expect(inCard, "the other card's panel is gone").toHaveCount(0);
  });
});

test.describe('in a route card, with the keyboard', () => {
  test('"Did I miss it?" of a card opens the dialog and shows the answer in the card', async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');
    await seedRoutes(page, [R6]);
    await openStart(page);
    const commute = card(page, 'Ljubljana to Kranj');
    await tabTo(page, missedButton(commute));
    await page.keyboard.press('Enter');
    const dialog = missedDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: FIELD, exact: true }).focus();
    await page.keyboard.type(departure!.line);
    await tabTo(page, dialog.getByRole('button', { name: 'Search', exact: true }), 6);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    const inCard = commute.getByRole('region', { name: MISSED, exact: true });
    await expect(inCard).toContainText(departure!.line);
    await expect(inCard.getByRole('heading', { name: MISSED, exact: true })).toBeFocused();
  });
});

test.describe('in a route card, then the start screen', () => {
  test("a search on the start screen removes the card's panel", async ({ page }) => {
    const departure = await uniqueLine(page, STOPS.ljubljana, 2 * 60_000, TWO_HOURS);
    test.skip(!departure, 'no suitable departure found');
    await seedRoutes(page, [R6]);
    await openStart(page);
    const commute = card(page, 'Ljubljana to Kranj');
    await search(page, missedButton(commute), departure!.line);
    const inCard = commute.getByRole('region', { name: MISSED, exact: true });
    await expect(inCard).toHaveCount(1);

    await search(page, await startMissedButton(page), departure!.line);
    await expect(inCard).toHaveCount(0);
    await expect(panels(page)).toHaveCount(1);
  });
});
