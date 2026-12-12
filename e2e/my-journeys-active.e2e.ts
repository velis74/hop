import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

import {
  type Answers,
  apiItinerary,
  at,
  BEFORE_TRIP,
  button,
  connection,
  DELAY_FIXTURES,
  type DelayFixture,
  delayFixture,
  dialog,
  expectAnnounced,
  expectFocusWithin,
  heading,
  inLiveRegion,
  journey,
  journeyItem,
  journeysAnswer,
  matcher,
  precedes,
  region,
  replay,
  type Replayed,
  ride,
  type RideLeg,
  rideStatus,
  seedJourneys,
  status,
  stopStay,
  stored,
  storedJourney,
  storedJourneys,
  storedRides,
  type StoredJourneys,
  tripNotFound,
  walkLeg,
} from './my-journeys-support';
import { R6, ROUTES_KEY, stored as storedRoutes } from './routes-support';
import { chooseExperience, expectNoSeriousViolations, NEAR_LJUBLJANA, navigateTo, test } from './support';

const NAME = 'Ljubljana – Lesce-Bled';
const CURRENT = 'Train LPV 2418';
const NEXT = 'Train LPV 2420';
const MISSED = 'Did I miss it?';
const COUNTDOWN = /Departs in \d+ min(?: \(\d+ min (?:late|early)\))?|Departs now/u;

/**
 * The journey of the G fixtures: Ljubljana 09:30 → Kranj 10:00 (Train LPV 2418, platform 2), Kranj 10:15 →
 * Lesce-Bled 10:40 (Train LPV 2420, paid), active since 09:00 on 1 December 2026.
 */
function base(): StoredJourneys {
  return structuredClone(delayFixture('holds').storage);
}

/** The same journey, not active and never started. */
function notStarted(): StoredJourneys {
  const value = base();
  value.activeJourneyId = null;
  value.journeys[0].startedAt = null;
  return value;
}

function rides(value: StoredJourneys): { r1: RideLeg; r2: RideLeg } {
  const [x1, x2] = value.journeys[0].sections;
  return { r1: storedRides(x1.transport)[0], r2: storedRides(x2.transport)[0] };
}

/**
 * Seeds the journeys (and the other device values `others`), replays the answers and opens `path` with the clock at
 * `now` (Ljubljana time on 1 Dec). A
 * journey page is ready once its heading is shown and, when the answers have ride statuses, its first status request
 * is made: the scheduler polls only the journey shown, so a test advancing the clock earlier sees no statuses.
 */
async function open(
  page: Page,
  value: StoredJourneys,
  path: string,
  now: string,
  answers: Partial<Answers> = {},
  others: Record<string, string> = {},
): Promise<Replayed> {
  await seedJourneys(page, value, others);
  const replayed = await replay(page, answers);
  await page.clock.install({ time: new Date(now) });
  await page.goto(path);
  await chooseExperience(page);
  const journeyId = /^\/journeys\/([^/]+)$/u.exec(path)?.[1];
  const shown = value.journeys.find((candidate) => candidate.id === journeyId);
  if (shown) {
    await expect(heading(page, 1, shown.name)).toBeVisible();
    if (Object.keys(replayed.answers.statuses).length) {
      await expect.poll(() => replayed.statusRequests.length).toBeGreaterThan(0);
    }
  }
  return replayed;
}

function activeJourney(page: Page): Locator {
  return region(page, 'Active journey');
}

function currentRide(page: Page): Locator {
  return region(page, 'Current ride');
}

function comingUp(page: Page): Locator {
  return region(page, 'Coming up');
}

function delayImpact(page: Page): Locator {
  return region(page, 'Delay impact');
}

function alternativesAhead(page: Page): Locator {
  return region(page, 'Alternatives');
}

function pathOf(page: Page): string {
  return new URL(page.url()).pathname;
}

/**
 * The user has refused the location: every position request fails at once with PERMISSION_DENIED. Without the
 * permission alone, Firefox keeps the request open as an unanswered prompt and the app waits for it.
 */
async function withoutPosition(context: BrowserContext): Promise<void> {
  await context.clearPermissions();
  await context.addInitScript(() => {
    const denied = (error?: PositionErrorCallback | null) =>
      queueMicrotask(() =>
        error?.({
          code: 1,
          message: 'User denied Geolocation',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        }),
      );
    navigator.geolocation.getCurrentPosition = (_success, error) => denied(error);
    navigator.geolocation.watchPosition = (_success, error) => {
      denied(error);
      return 0;
    };
  });
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('starting a journey', () => {
  test('"Start journey" makes the journey active and opens the Overview with the active journey', async ({ page }) => {
    await open(page, notStarted(), '/journeys/jd', BEFORE_TRIP);
    await button(page, 'Start journey').click();
    await expect.poll(() => pathOf(page)).toBe('/');
    await expect(heading(page, 1, 'Overview')).toBeVisible();
    const mode = activeJourney(page);
    await expect(heading(mode, 2, NAME)).toBeVisible();
    await expect(button(mode, 'End journey')).toBeVisible();
    const value = (await storedJourneys(page))!;
    expect(value.activeJourneyId).toBe('jd');
    expect(value.journeys[0].startedAt).not.toBeNull();
    expect(value.journeys[0].endedAt).toBeNull();
    await expectNoSeriousViolations(page);

    await page.goto('/journeys/jd');
    await expect(button(page, 'End journey')).toBeVisible();
    await expect(button(page, 'Start journey')).toHaveCount(0);
  });

  test('starting a journey while another is active asks first and opens no report of the other', async ({ page }) => {
    const value = notStarted();
    value.journeys.push(journey('jc', 'Commute', [], [], { startedAt: at('07:00', '2026-11-29') }));
    value.activeJourneyId = 'jc';
    await open(page, value, '/journeys/jd', BEFORE_TRIP);
    const start = button(page, 'Start journey');
    await start.click();
    const confirm = dialog(page, 'Start journey?');
    await expect(confirm.getByText(`Commute is active. End it and start ${NAME}?`, { exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);
    await button(confirm, 'No').click();
    await expect(start).toBeFocused();
    expect((await storedJourneys(page))!.activeJourneyId).toBe('jc');

    await start.click();
    await button(confirm, 'Yes').click();
    await expect.poll(() => pathOf(page)).toBe('/');
    const after = (await storedJourneys(page))!;
    expect(after.activeJourneyId).toBe('jd');
    const commute = after.journeys.find((candidate) => candidate.id === 'jc')!;
    expect(commute.endedAt).not.toBeNull();
    expect(commute.reportOpened).toBe(false);
  });

  // Item 67: the first ride departs at 09:30.
  for (const [label, now, active] of [
    ['2 h 59 min before the next ride the journey starts by itself', at('06:31'), true],
    ['3 h 1 min before the next ride it does not', at('06:29'), false],
  ] as const) {
    test(label, async ({ page }) => {
      await open(page, notStarted(), '/journeys', now);
      await page.clock.runFor(31_000);
      if (active) {
        await expectAnnounced(page, `Journey ${NAME} started.`);
        await expect(journeyItem(page, NAME)).toContainText('Active');
        expect((await storedJourneys(page))!.activeJourneyId).toBe('jd');
      } else {
        await expect(journeyItem(page, NAME)).not.toContainText('Active');
        expect((await storedJourneys(page))!.activeJourneyId).toBeNull();
      }
    });
  }

  test('on day 2 of a two-day journey that was never started, 2 h before its next ride it starts', async ({ page }) => {
    const value = stored([
      journey(
        'j2',
        'Two days',
        [
          stopStay('s1', 'ljubljana', { departure: at('08:00') }),
          stopStay('s2', 'kranj', { arrival: at('08:40'), departure: at('09:00', '2026-12-02'), nights: 1 }),
          stopStay('s3', 'lesce', { arrival: at('09:40', '2026-12-02') }),
        ],
        [
          connection(ride('r1', 'e2e-day-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35'))),
          connection(
            ride('r2', 'e2e-day-2', 'LPV 2420', 'kranj', 'lesce', at('09:05', '2026-12-02'), at('09:30', '2026-12-02')),
          ),
        ],
      ),
    ]);
    await open(page, value, '/journeys', at('07:05', '2026-12-02'));
    await expectAnnounced(page, 'Journey Two days started.');
    await expect(journeyItem(page, 'Two days')).toContainText('Active');
  });
});

test.describe('ending a journey', () => {
  test('30 minutes after the last arrival the journey ends and its page opens the report', async ({ page }) => {
    const value = base();
    const { r2 } = rides(value);
    await open(page, value, '/journeys/jd', at('11:09'), {
      statuses: { [r2.tripId]: rideStatus(r2, 'arrived', { delay: null }) },
    });
    await page.clock.runFor(90_000);
    await expect.poll(() => pathOf(page)).toBe('/journeys/jd/report');
    await expectAnnounced(page, `Journey ${NAME} ended.`);
    const after = (await storedJourneys(page))!;
    expect(after.activeJourneyId).toBeNull();
    expect(after.journeys[0].endedAt).not.toBeNull();
    expect(after.journeys[0].reportOpened).toBe(true);
  });

  test('elsewhere a banner says the journey ended and links the report, once', async ({ page }) => {
    const value = base();
    const { r2 } = rides(value);
    await open(page, value, '/settings', at('11:09'), {
      statuses: { [r2.tripId]: rideStatus(r2, 'arrived', { delay: null }) },
    });
    await page.clock.runFor(90_000);
    const banner = region(page, 'Journey ended');
    await expect(banner).toContainText(`Journey ${NAME} ended.`);
    await expect(banner.getByRole('link', { name: 'Open the report', exact: true })).toHaveAttribute(
      'href',
      /\/journeys\/jd\/report$/u,
    );
    expect(pathOf(page)).toBe('/settings');
    await expectNoSeriousViolations(page);
    await button(banner, 'Close').click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await page.clock.runFor(60_000);
    await expect(region(page, 'Journey ended')).toHaveCount(0);
    expect((await storedJourneys(page))!.journeys[0].reportOpened).toBe(true);
  });

  test('the end waits for the expected arrival of a late last ride', async ({ page }) => {
    const value = base();
    const { r2 } = rides(value);
    // Expected at Lesce-Bled at 11:00: the journey ends at 11:30.
    await open(page, value, '/journeys/jd', at('11:09'), {
      statuses: { [r2.tripId]: rideStatus(r2, 'departed', { delay: 20 }) },
    });
    await page.clock.runFor(120_000);
    expect(pathOf(page)).toBe('/journeys/jd');
    expect((await storedJourneys(page))!.activeJourneyId).toBe('jd');
  });

  test('"End journey" asks, ends the journey at once and opens the report', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const end = button(activeJourney(page), 'End journey');
    await end.click();
    const confirm = dialog(page, 'End journey?');
    await expect(confirm.getByText(`End ${NAME}? Its report opens.`, { exact: true })).toBeVisible();
    await button(confirm, 'No').click();
    await expect(end).toBeFocused();
    await end.click();
    await button(confirm, 'Yes').click();
    await expect.poll(() => pathOf(page)).toBe('/journeys/jd/report');
    expect((await storedJourneys(page))!.activeJourneyId).toBeNull();
  });

  test('"End journey" on the journey page asks, ends the journey and opens the report', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const end = button(page, 'End journey');
    await end.click();
    const confirm = dialog(page, 'End journey?');
    await expect(confirm.getByText(`End ${NAME}? Its report opens.`, { exact: true })).toBeVisible();
    await button(confirm, 'No').click();
    await expect(end).toBeFocused();
    expect((await storedJourneys(page))!.activeJourneyId).toBe('jd');
    await end.click();
    await button(confirm, 'Yes').click();
    await expect.poll(() => pathOf(page)).toBe('/journeys/jd/report');
    const stored = (await storedJourneys(page))!;
    expect(stored.activeJourneyId).toBeNull();
    expect(stored.journeys[0].endedAt).not.toBeNull();
  });
});

test.describe('journey mode', () => {
  test('the Overview shows the journey in place of the route cards; Departures shows no journey', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    const statuses = { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') };
    await open(page, value, '/', at('09:45'), { statuses }, { [ROUTES_KEY]: storedRoutes([R6]) });
    await expect(heading(page, 1, 'Overview')).toBeVisible();
    const mode = activeJourney(page);
    await expect(heading(mode, 2, NAME)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'To', exact: true })).toHaveCount(0);
    await expect(heading(page, 2, 'My routes')).toHaveCount(0);
    const order = [currentRide(page), alternativesAhead(page), comingUp(page)];
    for (const part of order) await expect(part).toBeVisible();
    for (let i = 1; i < order.length; i += 1) expect(await precedes(order[i - 1], order[i])).toBe(true);
    await expect(delayImpact(page)).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await navigateTo(page, 'Departures');
    await expect(heading(page, 1, 'Departures')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Stop', exact: true })).toBeVisible();
    await expect(activeJourney(page)).toHaveCount(0);
    await expect(currentRide(page)).toHaveCount(0);

    await page.goto('/journeys');
    await navigateTo(page, 'Overview');
    await expect(currentRide(page)).toBeVisible();
  });

  test('the current ride shows its stops, countdown, delay and platform before it departs', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:25'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'upcoming', { delay: 3 }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const current = currentRide(page);
    await expect(heading(current, 3, `${CURRENT} to Jesenice`)).toBeVisible();
    await expect(current).toContainText('Ljubljana');
    await expect(current).toContainText('Kranj');
    await expect(current).toContainText(/Departs in \d+ min \(3 min late\)/u);
    await expect(current).toContainText('+3 min');
    await expect(current).toContainText('Platform 2');
    await expect(current.getByRole('alert')).toHaveCount(0);
    await expectNoSeriousViolations(page);
  });

  test('on board the current ride counts down to the exit stop and is on time', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(currentRide(page)).toContainText(/On board: arrives at Kranj in \d+ min/u);
    await expect(currentRide(page)).toContainText('On time');
  });

  test('a cancelled exit stop is an alert', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: {
        [r1.tripId]: rideStatus(r1, 'departed', { exitCancelled: true }),
        [r2.tripId]: rideStatus(r2, 'upcoming'),
      },
    });
    await expect(currentRide(page).getByRole('alert')).toHaveText('Your stop is cancelled');
  });

  test('without real-time data the ride shows no delay', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:25'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'upcoming', { delay: null }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(currentRide(page)).toContainText(COUNTDOWN);
    await expect(currentRide(page)).not.toContainText('On time');
    await expect(currentRide(page)).not.toContainText(/\+\d+ min/u);
  });

  test('after the arrival the next ride is current and the previous ride shows as arrived', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('10:03'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'arrived', { delay: null }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(currentRide(page)).toContainText('Arrived at Kranj');
    await expect(heading(currentRide(page), 3, `${NEXT} to Jesenice`)).toBeVisible();
    await expect(currentRide(page)).toContainText(COUNTDOWN);
  });

  test('with no ride left it says all rides have arrived', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('10:55'), {
      statuses: {
        [r1.tripId]: rideStatus(r1, 'arrived', { delay: null }),
        [r2.tripId]: rideStatus(r2, 'arrived', { delay: null }),
      },
    });
    await expect(currentRide(page)).toContainText('All rides of this journey have arrived.');
  });

  test('a timed other-transport section can be the current item', async ({ page }) => {
    const value = base();
    value.journeys[0].sections[1].transport = {
      kind: 'other',
      description: 'Car share',
      departure: at('10:15'),
      arrival: at('10:40'),
    };
    const { r1 } = rides(value);
    await open(page, value, '/', at('10:20'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'arrived', { delay: null }) },
    });
    await expect(currentRide(page)).toContainText('Car share from Kranj to Lesce-Bled');
    await expect(currentRide(page)).toContainText('10:40');
  });

  test('a changed delay of the current ride is announced once in the app-level live region', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    const replayed = await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed', { delay: 3 }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(currentRide(page)).toContainText('+3 min');
    replayed.answers.statuses[r1.tripId] = rideStatus(r1, 'departed', { delay: 4 });
    await page.clock.runFor(31_000);
    await expectAnnounced(page, `${CURRENT} at Ljubljana: delay now +4 min.`);
    replayed.answers.statuses[r1.tripId] = rideStatus(r1, 'departed', { delay: 0 });
    await page.clock.runFor(31_000);
    await expectAnnounced(page, `${CURRENT} at Ljubljana: now on time.`);
    expect(await inLiveRegion(currentRide(page)), 'the region itself is not a live region').toBe(false);

    // Without answers the last status stays, then it is marked stale.
    delete replayed.answers.statuses[r1.tripId];
    await page.clock.runFor(150_000);
    await expect(currentRide(page)).toContainText(/Last updated \d{2}:\d{2}/u);
    await expect(currentRide(page)).toContainText('On time');
    await expect(currentRide(page)).toContainText(/Not updated since \d{2}:\d{2}/u);
  });

  test('"Coming up" lists the transfers and stays ahead', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const items = comingUp(page).getByRole('listitem');
    await expect(items.filter({ hasText: `Transfer at Kranj to ${NEXT}, 15 min` })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Lesce-Bled: arrive 10:40' })).toHaveCount(1);
    expect(
      await precedes(
        items.filter({ hasText: `Transfer at Kranj to ${NEXT}` }),
        items.filter({ hasText: 'Lesce-Bled: arrive' }),
      ),
    ).toBe(true);
  });

  test('"Coming up" names both stops of a transfer with a walk, less the walk, and nights of a stay', async ({
    page,
  }) => {
    const value = structuredClone(delayFixture('margin').storage);
    const legs = value.journeys[0].sections[0].transport!;
    const [r1, r2, r3] = storedRides(legs);
    value.journeys[0].stays[1].nights = 2;
    await open(page, value, '/', at('09:45'), {
      statuses: {
        [r1.tripId]: rideStatus(r1, 'departed'),
        [r2.tripId]: rideStatus(r2, 'upcoming'),
        [r3.tripId]: rideStatus(r3, 'upcoming'),
      },
    });
    const items = comingUp(page).getByRole('listitem');
    // 10:15 − 10:00 − 3 min of walking.
    await expect(items.filter({ hasText: 'Transfer at Kranj → Kranj AP to Bus 305, 12 min' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Transfer at Lesce-Bled to Bus 400, 10 min' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Bled: arrive 11:00, 2 nights' })).toHaveCount(1);
  });

  test('a change of the active journey is shown at once', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(comingUp(page)).toContainText(`Transfer at Kranj to ${NEXT}`);
    await page.goto('/journeys/jd');
    await button(page, 'Remove transport of Kranj to Lesce-Bled').click();
    await button(dialog(page, 'Remove transport?'), 'Yes').click();
    await navigateTo(page, 'Overview');
    await expect(currentRide(page)).toBeVisible();
    await expect(comingUp(page)).not.toContainText(`Transfer at Kranj to ${NEXT}`);
  });
});

test.describe('alternatives ahead', () => {
  function withAlternatives(): StoredJourneys {
    const value = base();
    value.journeys[0].alternatives = [
      {
        id: 'a1',
        fromStayId: 's2',
        toStayId: 's3',
        stays: [],
        sections: [
          {
            id: 'a1-x1',
            fromStayId: 's2',
            toStayId: 's3',
            transport: connection(
              ride('r9', 'e2e-alt-9', 'A6335', 'kranj', 'lesce', at('10:20'), at('10:50'), { mode: 'bus' }),
            ),
          },
        ],
      },
      {
        id: 'a2',
        fromStayId: 's2',
        toStayId: 's3',
        stays: [stopStay('a2-s1', 'bled')],
        sections: [
          { id: 'a2-x1', fromStayId: 's2', toStayId: 'a2-s1', transport: null },
          { id: 'a2-x2', fromStayId: 'a2-s1', toStayId: 's3', transport: null },
        ],
      },
      // Leaves from the current section's from stay after its ride has departed: not offered.
      {
        id: 'a3',
        fromStayId: 's1',
        toStayId: 's3',
        stays: [],
        sections: [{ id: 'a3-x1', fromStayId: 's1', toStayId: 's3', transport: null }],
      },
    ];
    return value;
  }

  const SEARCHED = apiItinerary(
    'e2e-via-bled',
    'e2e-bus-bled',
    'bus',
    '1300',
    'kranj',
    'bled',
    at('10:05'),
    at('10:40'),
  );

  test('each alternative ahead shows its next departure, from its connection or a search', async ({ page }) => {
    const value = withAlternatives();
    const { r1, r2 } = rides(value);
    const replayed = await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
      journeys: journeysAnswer(SEARCHED),
    });
    const ahead = alternativesAhead(page);
    await expect(heading(ahead, 3, 'Alternatives')).toBeVisible();
    await expect(ahead).toContainText('Other way from Kranj to Lesce-Bled: next departure 10:20 from Kranj');
    await expect(ahead).toContainText('Via Bled: next departure 10:05 from Kranj');
    await expect(button(ahead, 'Switch to Other way from Kranj to Lesce-Bled')).toHaveText('Switch');
    await expect(button(ahead, 'Switch to Via Bled')).toBeVisible();
    await expect(button(ahead, 'Switch to Skip Kranj')).toHaveCount(0);
    const search = replayed.journeysRequests.find((url) => url.searchParams.get('to_stop_id') === 'ijpp_1123395');
    expect(search, 'a search from Kranj to Bled').toBeDefined();
    expect(search!.searchParams.get('from_stop_id')).toBe('ijpp_1122811');
    expect(Date.parse(search!.searchParams.get('time')!)).toBe(Date.parse(at('10:00')));
    await expectNoSeriousViolations(page);
  });

  test('"Switch" applies the alternative and keeps the journey active', async ({ page }) => {
    const value = withAlternatives();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
      journeys: journeysAnswer(SEARCHED),
    });
    await button(alternativesAhead(page), 'Switch to Other way from Kranj to Lesce-Bled').click();
    await expectAnnounced(page, 'Switched to Other way from Kranj to Lesce-Bled.');
    await expectFocusWithin(
      currentRide(page).getByRole('heading', { level: 3 }).first(),
      'focus on the "Current ride" heading',
    );
    const after = (await storedJourney(page, 'jd'))!;
    expect((await storedJourneys(page))!.activeJourneyId).toBe('jd');
    expect(storedRides(after.sections[1].transport)[0].tripId).toBe('e2e-alt-9');
    expect(
      after.alternatives.some((candidate) =>
        candidate.sections.some((s) => storedRides(s.transport)[0]?.tripId === r2.tripId),
      ),
    ).toBe(true);
  });

  test('"Switch" to an alternative without transport takes the itinerary that was found', async ({ page }) => {
    const value = withAlternatives();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
      journeys: journeysAnswer(SEARCHED),
    });
    await button(alternativesAhead(page), 'Switch to Via Bled').click();
    await expectAnnounced(page, 'Switched to Via Bled.');
    const after = (await storedJourney(page, 'jd'))!;
    expect(after.stays.map((stay) => stay.name)).toEqual(['Ljubljana', 'Kranj', 'Bled', 'Lesce-Bled']);
    expect(storedRides(after.sections[1].transport)[0].tripId).toBe('e2e-bus-bled');
  });

  test('without alternatives ahead, or when the search fails, it says so', async ({ page }) => {
    const value = withAlternatives();
    value.journeys[0].alternatives = value.journeys[0].alternatives.slice(1, 2);
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
      journeys: {
        http: 502,
        body: { detail: 'x', detail_code: 'hop.timetable_unavailable', detail_params: {}, field_errors: {} },
      },
    });
    await expect(alternativesAhead(page)).toContainText('Via Bled');
    await expect(alternativesAhead(page)).toContainText('Not available right now');
  });

  test('a journey without alternatives has none ahead', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(alternativesAhead(page)).toContainText('No alternative routes ahead.');
  });
});

test.describe('realisation from the trip status', () => {
  test('actual times come from real-time answers only, and the current ride becomes used', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    const replayed = await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: {
        [r1.tripId]: rideStatus(r1, 'departed', { departureDelay: 2, delay: 3 }),
        [r2.tripId]: rideStatus(r2, 'upcoming'),
      },
    });
    await expect
      .poll(async () => storedRides((await storedJourney(page, 'jd'))!.sections[0].transport)[0].realisation.departure)
      .not.toBeNull();
    let saved = storedRides((await storedJourney(page, 'jd'))!.sections[0].transport)[0];
    expect(Date.parse(saved.realisation.departure!)).toBe(Date.parse(at('09:32')));
    expect(saved.realisation.used).toBe(true);
    expect(saved.realisation.usedByUser).toBe(false);
    const request = replayed.statusRequests.find((entry) => entry.tripId === r1.tripId)!.url.searchParams;
    expect(request.get('from_stop_id')).toBe('ijpp_1122804');
    expect(request.get('to_stop_id')).toBe('ijpp_1122811');
    expect(Date.parse(request.get('at')!)).toBe(Date.parse(r1.scheduledDeparture));

    // Arrived: answered with timetable times and no real-time data, which are never stored.
    replayed.answers.statuses[r1.tripId] = rideStatus(r1, 'arrived', { delay: null });
    await page.clock.runFor(20 * 60_000);
    saved = storedRides((await storedJourney(page, 'jd'))!.sections[0].transport)[0];
    expect(Date.parse(saved.realisation.arrival!)).toBe(Date.parse(at('10:03')));
  });

  test('times entered by the user are never overwritten', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    Object.assign(r1.realisation, { departure: at('09:31'), departureByUser: true });
    await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: {
        [r1.tripId]: rideStatus(r1, 'departed', { delay: 5 }),
        [r2.tripId]: rideStatus(r2, 'upcoming'),
      },
    });
    await page.clock.runFor(61_000);
    const saved = storedRides((await storedJourney(page, 'jd'))!.sections[0].transport)[0];
    expect(saved.realisation.departure).toBe(at('09:31'));
  });

  test('a cancelled ride is marked "Cancelled"', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'cancelled') },
    });
    const legs = page.getByRole('list', { name: 'Rides of Kranj to Lesce-Bled', exact: true });
    await expect(legs).toContainText('Cancelled');
    expect(storedRides((await storedJourney(page, 'jd'))!.sections[1].transport)[0].realisation.cancelled).toBe(true);
  });

  test('a ride missing from a replaced timetable is looked up once and otherwise marked', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    const replayed = await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: tripNotFound(r2.tripId) },
      departures: [],
    });
    await expect(page.getByText('No longer in the timetable', { exact: true })).toBeVisible();
    const lookup = replayed.departuresRequests.find((url) => url.searchParams.get('line') === 'LPV 2420');
    expect(lookup, 'a departures lookup of the line').toBeDefined();
    expect(lookup!.searchParams.get('stop_id')).toBe('ijpp_1122811');
    expect(lookup!.searchParams.get('window_minutes')).toBe('3');
    expect(lookup!.searchParams.get('include_cancelled')).toBe('true');
    expect(Date.parse(lookup!.searchParams.get('start')!)).toBe(Date.parse(at('10:14')));
    const saved = storedRides((await storedJourney(page, 'jd'))!.sections[1].transport)[0];
    expect(saved.realisation.notInTimetable).toBe(true);
    const asked = replayed.statusRequests.filter((entry) => entry.tripId === r2.tripId).length;
    await page.clock.runFor(95_000);
    expect(replayed.statusRequests.filter((entry) => entry.tripId === r2.tripId)).toHaveLength(asked);
  });

  test('a departure of the same line and time replaces the trip id', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/journeys/jd', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: tripNotFound(r2.tripId) },
      departures: [
        {
          stop_id: 'ijpp_1122811',
          stop_name: 'Kranj',
          trip_id: 'e2e-delay-2-new',
          mode: 'rail',
          line: 'LPV 2420',
          headsign: 'Jesenice',
          scheduled_departure: at('10:15'),
          expected_departure: null,
          delay_minutes: null,
          platform: null,
          next_stops: ['Lesce-Bled'],
          cancelled: false,
        },
      ],
    });
    await expect
      .poll(async () => storedRides((await storedJourney(page, 'jd'))!.sections[1].transport)[0].tripId)
      .toBe('e2e-delay-2-new');
    await expect(page.getByText('No longer in the timetable', { exact: true })).toHaveCount(0);
  });
});

test.describe('delay impact', () => {
  async function openFixture(page: Page, context: BrowserContext, fixture: DelayFixture): Promise<Replayed> {
    if (!fixture.geolocation) await withoutPosition(context);
    return open(page, fixture.storage, '/', fixture.now, {
      statuses: fixture.statuses,
      journeys: fixture.journeys,
      departures: fixture.departures,
    });
  }

  for (const fixture of DELAY_FIXTURES) {
    test(`recorded fixture "${fixture.name}": ${fixture.description}`, async ({ page, context }) => {
      const replayed = await openFixture(page, context, fixture);
      const impact = delayImpact(page);
      await expect(heading(impact, 3, 'Delay impact')).toBeVisible();
      for (const line of fixture.expect.delayImpact) await expect(impact).toContainText(matcher(line));
      const mode = activeJourney(page);
      for (const line of fixture.expect.paidRide) await expect(mode).toContainText(matcher(line));
      for (const name of fixture.expect.offerButtons ?? []) {
        await expect(mode.getByRole('button', { name, exact: true }).first()).toBeVisible();
      }
      expect(await inLiveRegion(impact), 'the delay impact is not a live region').toBe(false);
      if (fixture.expect.journeysRequested === false) expect(replayed.journeysRequests).toEqual([]);
      if (fixture.expect.journeysRequested) expect(replayed.journeysRequests.length).toBeGreaterThan(0);
      if (fixture.expect.searchTo) {
        const search = replayed.journeysRequests[0].searchParams;
        expect(search.get('to_stop_id')).toBe(fixture.expect.searchTo);
        if (fixture.expect.searchFrom === 'position') {
          expect(Number(search.get('from_lat'))).toBeCloseTo(NEAR_LJUBLJANA.latitude, 3);
          expect(Number(search.get('from_lon'))).toBeCloseTo(NEAR_LJUBLJANA.longitude, 3);
        } else if (fixture.expect.searchFrom) {
          expect(search.get('from_stop_id')).toBe(fixture.expect.searchFrom);
        }
      }
      if (fixture.name === 'holds' || fixture.name === 'missed-catch-up') await expectNoSeriousViolations(page);
    });
  }

  test("item 77's example: a margin of 0 min after a walk, then a transfer missed by 2 min", async ({
    page,
    context,
  }) => {
    const fixture = delayFixture('margin');
    await openFixture(page, context, fixture);
    for (const line of fixture.expect.delayImpact) await expect(delayImpact(page)).toContainText(matcher(line));
    await expect(
      comingUp(page).getByRole('listitem').filter({ hasText: 'Transfer at Lesce-Bled to Bus 400' }),
    ).toContainText('Missed');
    // No ride is paid: no paid-ride text.
    await expect(activeJourney(page)).not.toContainText(/paid ride/iu);
  });

  test('a catch-up offer is added as an alternative, or added and switched to', async ({ page, context }) => {
    const fixture = delayFixture('missed-catch-up');
    await openFixture(page, context, fixture);
    const mode = activeJourney(page);
    await button(mode, 'Add to the journey').click();
    await expect(status(page, /^Added as alternative .+\.$/u)).toBeVisible();
    const alternatives = (await storedJourney(page, 'jd'))!.alternatives;
    expect(alternatives).toHaveLength(1);
    const tripIds = alternatives[0].sections.flatMap((s) => storedRides(s.transport).map((r) => r.tripId));
    expect(tripIds).toContain('e2e-delay-5');
    expect(tripIds).toContain('e2e-delay-2');
    expect(alternatives[0].toStayId).toBe('s3');

    await button(mode, 'Add and switch').click();
    await expectAnnounced(page, /^Switched to .+\.$/u);
    await expectFocusWithin(currentRide(page).getByRole('heading', { level: 3 }).first());
    expect((await storedJourneys(page))!.activeJourneyId).toBe('jd');
  });

  test('"Details" of a catch-up opens the planner details, and "Back to the list" returns to the Overview', async ({
    page,
    context,
  }) => {
    await openFixture(page, context, delayFixture('missed-catch-up'));
    await button(activeJourney(page), 'Details').click();
    await expect(page).toHaveURL(/\/plan\/journey\b.*[?&]return=overview\b/u);
    await button(page, 'Back to the list').click();
    await expect.poll(() => pathOf(page)).toBe('/');
    await expect(currentRide(page)).toBeVisible();
  });

  test('"Switch" of an alternative that catches the paid ride applies it', async ({ page, context }) => {
    await openFixture(page, context, delayFixture('missed-alternative'));
    await button(activeJourney(page), 'Switch to Other way from Ljubljana to Kranj').first().click();
    await expectAnnounced(page, 'Switched to Other way from Ljubljana to Kranj.');
    const after = (await storedJourney(page, 'jd'))!;
    expect(storedRides(after.sections[0].transport)[0].tripId).toBe('e2e-delay-9');
  });

  test('a line-up problem in the current or a later section turns the delay advice off', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    r1.plan.arrival = at('10:20');
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed', { delay: 5 }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const impact = delayImpact(page);
    await expect(impact).toContainText('Delay advice is off while the journey does not line up.');
    await expect(impact).not.toContainText('Transfer at');
    await impact.getByRole('link', { name: 'Open the journey', exact: true }).click();
    await expect(page).toHaveURL(/\/journeys\/jd$/u);
    await expect(region(page, 'Line-up problems')).toBeVisible();
  });

  test('a delay that breaks a transfer is not a line-up problem', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:45'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed', { delay: 20 }), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await expect(delayImpact(page)).toContainText(`Transfer at Kranj to ${NEXT}: missed by 5 min`);
    await expect(
      comingUp(page)
        .getByRole('listitem')
        .filter({ hasText: `Transfer at Kranj to ${NEXT}` }),
    ).toContainText('Missed');
    await page.goto('/journeys/jd');
    await expect(heading(page, 1, NAME)).toBeVisible();
    await expect(region(page, 'Line-up problems')).toHaveCount(0);
  });
});

test.describe('"Did I miss it?" in journey mode', () => {
  function withReachable(): StoredJourneys {
    const value = base();
    value.journeys[0].alternatives = [
      {
        id: 'a3',
        fromStayId: 's1',
        toStayId: 's3',
        stays: [],
        sections: [
          {
            id: 'a3-x1',
            fromStayId: 's1',
            toStayId: 's3',
            transport: connection(
              walkLeg('ljubljana', 'ljubljanaAp', 160, 3),
              ride('r8', 'e2e-alt-8', 'A6335', 'ljubljanaAp', 'lesce', at('09:50'), at('10:50'), { mode: 'bus' }),
            ),
          },
        ],
      },
    ];
    return value;
  }

  test('the button of the current ride answers for it at once, and "Search another train" opens the search', async ({
    page,
  }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    const replayed = await open(page, value, '/', at('09:25'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'upcoming'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    const opener = button(currentRide(page), MISSED);
    await opener.click();
    await expect(dialog(page, MISSED)).toHaveCount(0);
    const panel = region(page, MISSED);
    await expect(heading(panel, 4, MISSED)).toBeVisible();
    await expect(panel).toContainText('LPV 2418');
    await expect(panel).toContainText('Ljubljana');
    await expect(panel).toContainText(COUNTDOWN);
    await expect(button(panel, 'Details')).toBeVisible();
    expect(replayed.departuresRequests.filter((url) => url.searchParams.has('line'))).toEqual([]);
    await expectNoSeriousViolations(page);

    const another = button(panel, 'Search another train');
    await another.click();
    const search = dialog(page, MISSED);
    await expect(search).toContainText('Ljubljana, Kranj');
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(another).toBeFocused();

    await button(panel, 'Close').click();
    await expect(panel).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test('after the ride left: "Still reachable", "I missed it" and "Undo", then "Switch"', async ({ page }) => {
    const value = withReachable();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:40'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await button(currentRide(page), MISSED).click();
    const panel = region(page, MISSED);
    await expect(panel).toContainText(/Departed \d+ min ago/u);
    await expect(heading(panel, 5, 'Still reachable')).toBeVisible();
    await expect(button(panel, 'Switch to Skip Kranj')).toBeVisible();
    await expect(button(panel, 'Find a connection from Ljubljana to Kranj')).toBeVisible();
    await expectNoSeriousViolations(page);

    await button(panel, 'I missed it').click();
    await expect(panel).toContainText('Marked as missed.');
    // The panel announces the mark when it is pressed; the journey is written after the Web Lock is granted.
    const firstRide = async () => storedRides((await storedJourney(page, 'jd'))!.sections[0].transport)[0].realisation;
    await expect.poll(firstRide).toMatchObject({ missed: true, used: false });
    await expect(delayImpact(page)).toContainText(`${CURRENT} from Ljubljana: missed`);
    await expect(heading(panel, 5, 'Still reachable')).toBeVisible();
    await button(panel, 'Undo').click();
    await expect(button(panel, 'I missed it')).toBeVisible();
    await expect.poll(async () => (await firstRide()).missed).toBe(false);

    await button(panel, 'Switch to Skip Kranj').click();
    await expect(panel).toHaveCount(0);
    await expectAnnounced(page, 'Switched to Skip Kranj.');
    await expectFocusWithin(currentRide(page).getByRole('heading', { level: 3 }).first());
  });

  test('without a reachable alternative it says so next to "Find a connection", which opens the planner', async ({
    page,
  }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:40'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'departed'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await button(currentRide(page), MISSED).click();
    const panel = region(page, MISSED);
    await expect(panel).toContainText('No alternative route is reachable.');
    await button(panel, 'Find a connection from Ljubljana to Kranj').click();
    await expect(page).toHaveURL(/\/plan\?(?=.*\bjourney=jd\b)(?=.*\bsection=x1\b)/u);
    await expect(region(page, 'Finding transport')).toBeVisible();
  });

  test('before the ride leaves the panel has no "I missed it"', async ({ page }) => {
    const value = base();
    const { r1, r2 } = rides(value);
    await open(page, value, '/', at('09:25'), {
      statuses: { [r1.tripId]: rideStatus(r1, 'upcoming'), [r2.tripId]: rideStatus(r2, 'upcoming') },
    });
    await button(currentRide(page), MISSED).click();
    const panel = region(page, MISSED);
    await expect(panel).toContainText(COUNTDOWN);
    await expect(button(panel, 'I missed it')).toHaveCount(0);
  });
});
