import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';

import {
  at,
  BEFORE_TRIP,
  button,
  heading,
  journey,
  openAt,
  precedes,
  region,
  replay,
  type RideLeg,
  rideStatus,
  seedJourneys,
  storedRides,
  type StoredJourneys,
  stored as storedJourneysValue,
  stopStay,
  connection,
  ride,
} from './my-journeys-support';
import { cardHeadings, cardsHeading, expectCards, R6, seedRoutes } from './routes-support';
import {
  chooseExperience,
  departuresOrNone,
  escapeRegExp,
  expectHeadingsInOrder,
  expectNoSeriousViolations,
  inServiceHours,
  mainNavigation,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  OTHER_STOP,
  openNavigation,
  STOP_IDS,
  stopNamePattern,
  test,
  TRIPS,
} from './support';

/** The bus station about 160 m from the fixture position. */
const NEARBY_STOP = 'Ljubljana AP';

/** A point in the Mediterranean, far from any stop. */
const AT_SEA = { latitude: 40.0, longitude: 7.0 };

const NAV_ORDER = ['Overview', 'Departures', 'My routes', 'My journeys', 'Settings', 'About'];

function pathOf(page: Page): string {
  return new URL(page.url()).pathname;
}

function searchOf(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams;
}

async function openOverview(page: Page): Promise<void> {
  await page.goto('/');
  await chooseExperience(page);
  await expectOverview(page);
}

async function expectOverview(page: Page): Promise<void> {
  await expect(heading(page, 1, 'Overview')).toBeVisible();
  await expect(page).toHaveTitle('Overview – hop!');
}

function startHere(page: Page): Locator {
  return region(page, 'Start here');
}

function nearbyStops(page: Page): Locator {
  return region(page, 'Nearby stops');
}

/** The link of a nearby stop; its accessible name starts with the stop name. */
function nearbyStopLink(page: Page, name: string): Locator {
  return nearbyStops(page)
    .getByRole('listitem')
    .getByRole('link', { name: stopNamePattern(name) });
}

function yourRide(page: Page): Locator {
  return region(page, 'Your ride');
}

function nextJourney(page: Page): Locator {
  return region(page, 'Next journey');
}

/** The Departures page of `stop`, opened as `/departures?stop=<id>`, shows that stop's board. */
async function expectDeparturesOf(page: Page, stop: string): Promise<void> {
  await expect.poll(() => pathOf(page)).toBe('/departures');
  expect(searchOf(page).get('stop')).toBe(STOP_IDS[stop]);
  await expect(heading(page, 1, 'Departures')).toBeVisible();
  await expect(page).toHaveTitle('Departures – hop!');
  await expect(page.getByRole('heading', { level: 2, name: stop, exact: true })).toBeVisible();
  if (inServiceHours()) await expect(departuresOrNone(page, stop)).toBeVisible();
}

/**
 * Every position request fails with PERMISSION_DENIED until `allowLocation` is called; then it answers the fixture
 * position. Without the permission alone, Firefox keeps the request open as an unanswered prompt.
 */
async function locationRefused(context: BrowserContext): Promise<void> {
  await context.clearPermissions();
  await context.addInitScript((position) => {
    const answer = (success: PositionCallback, error?: PositionErrorCallback | null) =>
      queueMicrotask(() => {
        if (window.sessionStorage.getItem('e2e.allowLocation')) {
          success({
            coords: {
              latitude: position.latitude,
              longitude: position.longitude,
              accuracy: 10,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
            },
            timestamp: Date.now(),
          } as GeolocationPosition);
          return;
        }
        error?.({
          code: 1,
          message: 'User denied Geolocation',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      });
    navigator.geolocation.getCurrentPosition = (success, error) => answer(success, error);
    navigator.geolocation.watchPosition = (success, error) => {
      answer(success, error);
      return 0;
    };
  }, NEAR_LJUBLJANA);
}

async function allowLocation(page: Page): Promise<void> {
  await page.evaluate(() => window.sessionStorage.setItem('e2e.allowLocation', '1'));
}

test.describe('first run with location', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  test.beforeEach(async ({ page }) => {
    await openOverview(page);
  });

  test('"Start here" lists the nearby stops as links and replaces the route cards', async ({ page }) => {
    const start = startHere(page);
    await expect(heading(start, 2, 'Start here')).toBeVisible();
    await expect(start.getByText('Pick a stop and see what leaves.', { exact: true })).toBeVisible();
    await expect(heading(start, 3, 'Nearby stops')).toBeVisible();
    await expect(nearbyStopLink(page, NEAREST_STOP)).toBeVisible();
    await expect(nearbyStopLink(page, NEARBY_STOP)).toBeVisible();
    await expect(nearbyStops(page).getByRole('checkbox')).toHaveCount(0);
    await expect(nearbyStops(page).getByRole('link', { name: 'All departures', exact: true })).toBeVisible();
    await expect(cardsHeading(page)).toHaveCount(0);
    await expect(yourRide(page)).toHaveCount(0);
    await expect(nextJourney(page)).toHaveCount(0);
    // Without location the stop search is offered instead; here the position is known.
    await expect(start.getByRole('combobox', { name: 'Find a stop', exact: true })).toHaveCount(0);
    await expectHeadingsInOrder(page);
    await expectNoSeriousViolations(page);
  });

  test("a nearby stop opens the Departures page with that stop's board", async ({ page }) => {
    await nearbyStopLink(page, NEAREST_STOP).first().click();
    await expectDeparturesOf(page, NEAREST_STOP);
    await expectNoSeriousViolations(page);
  });

  test('another nearby stop opens its own board', async ({ page }) => {
    await nearbyStopLink(page, NEARBY_STOP).first().click();
    await expect.poll(() => pathOf(page)).toBe('/departures');
    expect(searchOf(page).get('stop')).toBe('ijpp_1168813');
    await expect(page.getByRole('heading', { level: 2, name: NEARBY_STOP, exact: true })).toBeVisible();
  });

  test('"All departures" opens the Departures page', async ({ page }) => {
    await nearbyStops(page).getByRole('link', { name: 'All departures', exact: true }).click();
    await expect.poll(() => pathOf(page)).toBe('/departures');
    await expect(heading(page, 1, 'Departures')).toBeVisible();
    await expect(page).toHaveTitle('Departures – hop!');
  });

  test('"All departures" opens the form with "To" for planning a journey', async ({ page }) => {
    await expect(startHere(page).getByRole('link', { name: 'Plan a journey', exact: true })).toHaveCount(0);
    await nearbyStops(page).getByRole('link', { name: 'All departures', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'To', exact: true })).toBeVisible();
  });

  test('"Save a route you ride often" opens My routes', async ({ page }) => {
    await startHere(page).getByRole('link', { name: 'Save a route you ride often', exact: true }).click();
    await expect.poll(() => pathOf(page)).toBe('/routes');
    await expect(heading(page, 1, 'My routes')).toBeVisible();
  });
});

test.describe('first run far from any stop', () => {
  test.use({ geolocation: AT_SEA, permissions: ['geolocation'] });

  test('"Nearby stops" says that there are none', async ({ page }) => {
    await openOverview(page);
    await expect(heading(startHere(page), 2, 'Start here')).toBeVisible();
    await expect(nearbyStops(page).getByText(/^No stops within .+\.$/u)).toBeVisible();
    await expect(
      nearbyStops(page)
        .getByRole('listitem')
        .getByRole('link', { name: stopNamePattern(NEAREST_STOP) }),
    ).toHaveCount(0);
    await expectNoSeriousViolations(page);
  });
});

test.describe('first run with the location refused', () => {
  test.beforeEach(async ({ context, page }) => {
    await locationRefused(context);
    await openOverview(page);
  });

  test('"Find a stop" opens the departures of the chosen stop', async ({ page }) => {
    const start = startHere(page);
    await expect(heading(start, 2, 'Start here')).toBeVisible();
    await expect(button(start, 'Use my location')).toBeVisible();
    await expectNoSeriousViolations(page);

    const field = start.getByRole('combobox', { name: 'Find a stop', exact: true });
    await expect(field).toBeEnabled();
    await field.fill(OTHER_STOP);
    await page
      .getByRole('option', { name: stopNamePattern(OTHER_STOP) })
      .first()
      .click();
    await expectDeparturesOf(page, OTHER_STOP);
  });

  test('"Use my location" reads the location again and lists the nearby stops', async ({ page }) => {
    const start = startHere(page);
    await expect(nearbyStopLink(page, NEAREST_STOP)).toHaveCount(0);
    await allowLocation(page);
    await button(start, 'Use my location').click();
    await expect(nearbyStopLink(page, NEAREST_STOP)).toBeVisible();
    expect(pathOf(page)).toBe('/');
  });
});

test.describe('with a saved route', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  test('the route cards and the nearby stops are shown, "Start here" is not', async ({ page }) => {
    await seedRoutes(page, [R6]);
    await openOverview(page);
    await expect(cardsHeading(page)).toBeVisible();
    await expectCards(page, ['Ljubljana to Kranj']);
    await expect(nearbyStopLink(page, NEAREST_STOP)).toBeVisible();
    await expect(startHere(page)).toHaveCount(0);
    await expect(page.getByText('Pick a stop and see what leaves.', { exact: true })).toHaveCount(0);
    expect(await precedes(cardsHeading(page), heading(page, 2, 'Nearby stops'))).toBe(true);
    await expectHeadingsInOrder(page);
    await expectNoSeriousViolations(page);
  });
});

test.describe('next journey', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  /** A saved journey from Ljubljana at 09:30 on 1 December 2026 to Kranj, never started. */
  function planned(): StoredJourneys {
    const leg = ride('r1', 'e2e-next-1', 'LPV 2418', 'ljubljana', 'kranj', at('09:30'), at('10:00'));
    return storedJourneysValue([
      journey(
        'jn',
        'Day out in Kranj',
        [stopStay('s1', 'ljubljana', { departure: at('09:30') }), stopStay('s2', 'kranj', { arrival: at('10:00') })],
        [connection(leg)],
      ),
    ]);
  }

  test('a journey starting within 24 hours is shown and its link opens it', async ({ page }) => {
    await seedJourneys(page, planned());
    await replay(page);
    // 21 h 30 min before the first ride.
    await openAt(page, '/', '2026-11-30T12:00:00+01:00');
    await expectOverview(page);
    const card = nextJourney(page);
    await expect(heading(card, 2, 'Next journey')).toBeVisible();
    const link = card.getByRole('link', { name: 'Day out in Kranj', exact: true });
    await expect(link).toBeVisible();
    await expect(startHere(page)).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await link.click();
    await expect.poll(() => pathOf(page)).toBe('/journeys/jn');
    await expect(heading(page, 1, 'Day out in Kranj')).toBeVisible();
  });

  test('a journey starting later than 24 hours from now is not shown', async ({ page }) => {
    await seedJourneys(page, planned());
    await replay(page);
    await openAt(page, '/', BEFORE_TRIP);
    await expectOverview(page);
    await expect(heading(page, 2, 'Nearby stops')).toBeVisible();
    await expect(nextJourney(page)).toHaveCount(0);
    await expect(startHere(page)).toHaveCount(0);
  });
});

test.describe('on a ride of the active journey', () => {
  /** Between Medvode (passed at 09:42) and Škofja Loka (09:50), on the way to Kranj. */
  const ON_BOARD = { latitude: 46.155, longitude: 14.36 };
  test.use({ geolocation: ON_BOARD, permissions: ['geolocation'] });

  const NAME = 'Ljubljana – Kranj';

  function rideLeg(): RideLeg {
    return ride('r1', 'e2e-overview-1', 'LPV 2418', 'ljubljana', 'kranj', at('09:30'), at('10:00'), {
      platform: '2',
    });
  }

  function active(): StoredJourneys {
    const leg = rideLeg();
    return storedJourneysValue(
      [
        journey(
          'ja',
          NAME,
          [stopStay('s1', 'ljubljana', { departure: at('09:30') }), stopStay('s2', 'kranj', { arrival: at('10:00') })],
          [connection(leg)],
          { startedAt: at('09:00') },
        ),
      ],
      'ja',
    );
  }

  /** The whole ride, as GET /api/v1/trips/{trip_id} answers it at `now` (HH:MM on 1 December 2026). */
  function trip(leg: RideLeg, now: string): object {
    const calls = [
      { id: leg.from.id!, name: 'Ljubljana', lat: 46.05851, lon: 14.51292, time: '09:30' },
      { id: 'e2e_medvode', name: 'Medvode', lat: 46.1417, lon: 14.4117, time: '09:42' },
      { id: 'e2e_skofja_loka', name: 'Škofja Loka', lat: 46.1666, lon: 14.3036, time: '09:50' },
      { id: leg.to.id!, name: 'Kranj', lat: 46.23614, lon: 14.35536, time: '10:00' },
    ];
    return {
      trip_id: leg.tripId,
      mode: 'rail',
      line: 'LPV 2418',
      headsign: 'Jesenice',
      operator: null,
      cancelled: false,
      bikes_allowed: null,
      wheelchair_accessible: null,
      ticket_url: null,
      geometry: calls.map((call) => [call.lat, call.lon] as [number, number]),
      stops: calls.map((call, i) => ({
        id: call.id,
        name: call.name,
        lat: call.lat,
        lon: call.lon,
        scheduled_arrival: i === 0 ? null : at(call.time),
        expected_arrival: i === 0 ? null : at(call.time),
        scheduled_departure: i === calls.length - 1 ? null : at(call.time),
        expected_departure: i === calls.length - 1 ? null : at(call.time),
        time_zone: 'Europe/Ljubljana',
        delay_minutes: 0,
        delay_source: 'realtime',
        platform: i === 0 ? '2' : null,
        cancelled: false,
        passed: call.time < now,
      })),
    };
  }

  async function openOnRide(page: Page, now: string, state: 'upcoming' | 'departed'): Promise<void> {
    const value = active();
    const leg = storedRides(value.journeys[0].sections[0].transport)[0];
    await seedJourneys(page, value);
    await seedRoutes(page, [R6]);
    await replay(page, { statuses: { [leg.tripId]: rideStatus(leg, state) } });
    await page.route(
      (url) => url.pathname === `${TRIPS}${leg.tripId}`,
      (route) => route.fulfill({ json: trip(leg, now) }),
    );
    await openAt(page, '/', at(now));
    await expectOverview(page);
  }

  test('"Your ride" shows the map, the next stop, the exit and the stops to it; no route cards', async ({ page }) => {
    await openOnRide(page, '09:45', 'departed');
    const rideRegion = yourRide(page);
    await expect(heading(rideRegion, 2, 'Your ride')).toBeVisible();
    await expect(rideRegion).toContainText('Next stop: Škofja Loka');
    await expect(rideRegion).toContainText('Get off at Kranj');
    await expect(rideRegion.locator('canvas').first()).toBeVisible();
    await expect(rideRegion).toContainText('Stops to Kranj');
    const stops = rideRegion.getByRole('list').filter({ hasText: 'Škofja Loka' });
    await expect(stops.getByRole('listitem').filter({ hasText: 'Škofja Loka' })).toBeVisible();
    await expect(stops.getByRole('listitem').filter({ hasText: 'Kranj' }).last()).toBeVisible();

    const journeyRegion = region(page, 'Active journey');
    await expect(heading(journeyRegion, 2, NAME)).toBeVisible();
    await expect(button(journeyRegion, 'End journey')).toBeVisible();
    await expect(button(page, 'All stops')).toHaveCount(0);
    expect(await precedes(rideRegion, journeyRegion)).toBe(true);

    await expect(cardsHeading(page)).toHaveCount(0);
    await expect(cardHeadings(page)).toHaveCount(0);
    await expect(startHere(page)).toHaveCount(0);
    await expectHeadingsInOrder(page);
    await expectNoSeriousViolations(page);
  });

  test('before boarding "Your ride" names the boarding stop', async ({ page }) => {
    await openOnRide(page, '09:25', 'upcoming');
    const rideRegion = yourRide(page);
    await expect(heading(rideRegion, 2, 'Your ride')).toBeVisible();
    await expect(rideRegion).toContainText('Board at Ljubljana');
    await expect(rideRegion).not.toContainText(/Next stop: Ljubljana\b/u);
  });

  test('without an active journey there is no "Your ride"', async ({ page }) => {
    const value = active();
    value.activeJourneyId = null;
    value.journeys[0].startedAt = null;
    await seedJourneys(page, value);
    await replay(page);
    await openAt(page, '/', BEFORE_TRIP);
    await expectOverview(page);
    await expect(yourRide(page)).toHaveCount(0);
  });
});

test.describe('navigation', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  test('the navigation lists Overview and Departures first, and each opens its page', async ({ page }) => {
    await openOverview(page);
    let navigation = await openNavigation(page);
    const links = NAV_ORDER.map((name) => navigation.getByRole('link', { name, exact: true }));
    for (const link of links) await expect(link).toBeAttached();
    for (let i = 1; i < links.length; i += 1) {
      expect(await precedes(links[i - 1], links[i]), `${NAV_ORDER[i - 1]} before ${NAV_ORDER[i]}`).toBe(true);
    }
    await expect(links[0]).toHaveAttribute('aria-current', 'page');

    const pages = [
      { link: 'Departures', path: '/departures', title: 'Departures', h1: 'Departures' },
      { link: 'Overview', path: '/', title: 'Overview', h1: 'Overview' },
    ];
    for (const target of pages) {
      navigation = await openNavigation(page);
      await navigation.getByRole('link', { name: target.link, exact: true }).click();
      await expect.poll(() => pathOf(page)).toBe(target.path);
      await expect(heading(page, 1, target.h1)).toBeVisible();
      await expect(page).toHaveTitle(`${target.title} – hop!`);
      await expect(mainNavigation(page).getByRole('link', { name: target.link, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  });
});

test.describe('old addresses', () => {
  test('/ride/<trip id> opens /departures/ride/<trip id> with the same query', async ({ page }) => {
    const query = `from=${STOP_IDS[NEAREST_STOP]}&to=${STOP_IDS[OTHER_STOP]}`;
    await page.goto(`/ride/no-such-ride?${query}`);
    await expect(page).toHaveURL(new RegExp(`/departures/ride/no-such-ride\\?${escapeRegExp(query)}$`, 'u'));
  });

  test('/journey opens /departures/journey with the same query', async ({ page }) => {
    const visited: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname + new URL(frame.url()).search);
    });
    await page.goto('/journey?e2e=1');
    await expect.poll(() => visited).toContain('/departures/journey?e2e=1');
    expect(pathOf(page)).not.toBe('/journey');
  });

  test('/plan opens /departures with the same query and hash', async ({ page }) => {
    await page.goto('/plan?journey=no-such-journey&section=x1#top');
    await expect(page).toHaveURL(/\/departures\?journey=no-such-journey&section=x1#top$/u);
    await expect(heading(page, 1, 'Departures')).toBeVisible();
  });

  test('/plan/ride/<trip id> opens /departures/ride/<trip id> with the same query', async ({ page }) => {
    await page.goto('/plan/ride/no-such-ride?from=s1');
    await expect(page).toHaveURL(/\/departures\/ride\/no-such-ride\?from=s1$/u);
  });
});
