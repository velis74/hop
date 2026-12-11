import { expect, type Locator, type Page } from '@playwright/test';

import {
  apiRides,
  BEFORE_TRIP,
  button,
  dialog,
  emptyJourneys,
  example,
  FULL,
  heading,
  inZone,
  journey,
  journeyFromItinerary,
  openAt,
  pointStay,
  precedes,
  region,
  type RideLeg,
  sectionGroup,
  seedJourneys,
  status,
  stopStay,
  stored,
  storedJourney,
  storedJourneys,
  storedRaw,
  storedRides,
  type StoredJourneys,
} from './my-journeys-support';
import { type Itinerary, JOURNEYS, type Journeys, ljubljanaMoment, nextDay, openForm } from './routes-support';
import {
  changeSearch,
  chooseExperience,
  chooseOption,
  chooseStop,
  DESTINATION,
  detailsControl,
  escapeRegExp,
  expectNoSeriousViolations,
  expectStopShown,
  focusedHeading,
  itineraryItem,
  itineraryItems,
  journeysList,
  ljubljanaParts,
  NEAR_LJUBLJANA,
  NEAREST_STOP,
  selectJourney,
  STOP_IDS,
  test,
} from './support';

const SKIP = 'no suitable connection found';
const DEPARTURE_MARGIN_MS = 3 * 60_000;

function isJourneysTo(url: string, stopId: string): boolean {
  const parsed = new URL(url);
  return parsed.pathname === JOURNEYS && parsed.searchParams.get('to_stop_id') === stopId;
}

/** Shows the ordinary start page: "All stops" when a journey is active. */
async function ordinaryStartPage(page: Page): Promise<void> {
  const allStops = region(page, 'Active journey').getByRole('button', { name: 'All stops', exact: true });
  const to = page.getByRole('combobox', { name: 'To', exact: true });
  // Journey mode or the ordinary start page, whichever renders.
  await expect(allStops.or(to).or(changeSearch(page)).first()).toBeVisible();
  if (await allStops.isVisible()) await allStops.click();
  await openForm(page);
}

/**
 * Opens the start page at the real time, plans from the nearest stop (Ljubljana) to Kranj and returns the answer
 * and the first connection with a ride that departs a few minutes from now or later, selected in the table.
 */
async function planToKranj(page: Page): Promise<{ journeys: Journeys; itinerary: Itinerary } | null> {
  await page.goto('/');
  await chooseExperience(page);
  await ordinaryStartPage(page);
  const answer = page.waitForResponse((response) => isJourneysTo(response.url(), 'ijpp_1122811'));
  await chooseStop(page, 'To', 'Kranj');
  const find = button(page, 'Find journeys');
  if (await find.isVisible()) await find.click();
  const response = await answer;
  expect(response.status()).toBe(200);
  const journeys = (await response.json()) as Journeys;
  const now = Date.now();
  // The stays are the fixture stops; a feed that lists the same train under its own stop ids does not match them.
  const index = journeys.itineraries.findIndex((itinerary) => {
    const rides = apiRides(itinerary);
    return (
      rides.length > 0 &&
      rides[0].from.id === STOP_IDS[NEAREST_STOP] &&
      rides[rides.length - 1].to.id === STOP_IDS[DESTINATION] &&
      Date.parse(itinerary.scheduled_departure) - now >= DEPARTURE_MARGIN_MS &&
      rides.every((leg) => !!leg.trip_id)
    );
  });
  if (index < 0) return null;
  const itinerary = journeys.itineraries[index];
  await expect(row(page, itinerary.id)).toBeVisible();
  await selectJourney(row(page, itinerary.id));
  return { journeys, itinerary };
}

/** The row of the itinerary `id` in the planner's list. */
function row(page: Page, id: string): Locator {
  return itineraryItem(journeysList(page), id);
}

function ends(itinerary: Itinerary): { first: string; last: string } {
  const rides = apiRides(itinerary);
  return { first: rides[0].from.name, last: rides[rides.length - 1].to.name };
}

/** "Ljubljana – Kranj, 14:05" (the departure optionally with its day). */
function descriptionPattern(itinerary: Itinerary): RegExp {
  const { first, last } = ends(itinerary);
  return new RegExp(`^${escapeRegExp(first)} – ${escapeRegExp(last)}, .*\\d{2}:\\d{2}`, 'u');
}

function expectStoredConnection(rides: RideLeg[], itinerary: Itinerary): void {
  const apiLegs = apiRides(itinerary);
  expect(rides).toHaveLength(apiLegs.length);
  for (const [i, leg] of apiLegs.entries()) {
    const saved = rides[i];
    expect(saved.tripId).toBe(leg.trip_id);
    expect(saved.line).toBe(leg.line);
    expect(saved.from.id).toBe(leg.from.id);
    expect(saved.to.id).toBe(leg.to.id);
    // Stored with the offset of the stop's zone, not in UTC.
    expect(saved.scheduledDeparture).toMatch(/[+-]\d{2}:\d{2}$/u);
    expect(Date.parse(saved.scheduledDeparture)).toBe(Date.parse(leg.from.scheduled));
    expect(Date.parse(saved.scheduledArrival)).toBe(Date.parse(leg.to.scheduled));
    expect(saved.plan).toEqual({ departure: saved.scheduledDeparture, arrival: saved.scheduledArrival, price: null });
    expect(saved.realisation).toEqual({
      used: false,
      usedByUser: false,
      paid: false,
      pricePaid: null,
      hasTicket: false,
      missed: false,
      departure: null,
      arrival: null,
      departureByUser: false,
      arrivalByUser: false,
      cancelled: false,
      notInTimetable: false,
    });
    expect(saved.geometry.length).toBeLessThanOrEqual(50);
    for (const point of saved.geometry) {
      for (const coordinate of point) expect(Math.round(coordinate * 1e5) / 1e5).toBe(coordinate);
    }
  }
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('saving a connection as a journey', () => {
  test('every planner row and the details offer "Save as my journey", "Add to existing" only with journeys', async ({
    page,
  }) => {
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    const first = row(page, plan!.itinerary.id);
    const save = first.getByRole('button', { name: 'Save as my journey', exact: true });
    await expect(save).toBeVisible();
    expect(await precedes(first.getByRole('button', { name: 'Save route', exact: true }), save)).toBe(true);
    expect(await precedes(detailsControl(first).first(), save)).toBe(true);
    await expect(first.getByRole('button', { name: 'Add to existing journey', exact: true })).toHaveCount(0);

    await first.getByRole('button', { name: 'Save as my journey', exact: true }).click();
    const { first: from, last: to } = ends(plan!.itinerary);
    await expect(status(page, `Journey saved: ${from} – ${to}.`)).toBeVisible();
    await expect(first.getByRole('button', { name: 'Add to existing journey', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    await detailsControl(first).first().click();
    await expect(page).toHaveURL(/\/journey\b/u);
    const details = page.getByRole('region', { name: /^Journey( from .+)?$/u });
    await expect(button(details, 'Save as my journey')).toBeVisible();
    await expect(button(details, 'Add to existing journey')).toBeVisible();
    expect(await precedes(button(details, 'Save route'), button(details, 'Save as my journey'))).toBe(true);
  });

  test('"Save as my journey" stores the connection as a new journey of two stays, first in the list', async ({
    page,
  }) => {
    await seedJourneys(page, stored([journey('old', 'Older trip', [])]));
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    const { itinerary } = plan!;
    const { first, last } = ends(itinerary);
    const name = `${first} – ${last}`;
    await row(page, itinerary.id).getByRole('button', { name: 'Save as my journey', exact: true }).click();
    await expect(status(page, `Journey saved: ${name}.`)).toBeVisible();
    await expect(page.getByRole('link', { name: `Open ${name}`, exact: true })).toBeVisible();

    const value = (await storedJourneys(page))!;
    expect(value.journeys.map((saved) => saved.name)).toEqual([name, 'Older trip']);
    const saved = value.journeys[0];
    const expected = journeyFromItinerary(saved.id, itinerary);
    expect(saved.currency).toBe('EUR');
    expect(saved.stays).toHaveLength(2);
    expect(saved.stays.map((stay) => stay.name)).toEqual([first, last]);
    expect(saved.stays.map((stay) => stay.kind)).toEqual(expected.stays.map((stay) => stay.kind));
    expect(saved.stays[0].stop?.id ?? null).toBe(apiRides(itinerary)[0].from.id);
    expect(Date.parse(saved.stays[0].departure!)).toBe(Date.parse(apiRides(itinerary)[0].from.scheduled));
    expect(Date.parse(saved.stays[1].arrival!)).toBe(Date.parse(apiRides(itinerary).at(-1)!.to.scheduled));
    expect(saved.stays[0].arrival).toBeNull();
    expect(saved.stays[1].departure).toBeNull();
    expect(saved.sections).toHaveLength(1);
    const transport = saved.sections[0].transport!;
    expect(transport.kind).toBe('connection');
    if (transport.kind === 'connection') expect(transport.legs).toHaveLength(itinerary.legs.length);
    expectStoredConnection(storedRides(transport), itinerary);
    // My routes stay independent of journeys.
    expect(await page.evaluate(() => window.localStorage.getItem('hop.routes'))).toBeNull();

    // The same connection again is another journey.
    await row(page, itinerary.id).getByRole('button', { name: 'Save as my journey', exact: true }).click();
    await expect.poll(async () => (await storedJourneys(page))!.journeys.length).toBe(3);

    await page.getByRole('link', { name: `Open ${name}`, exact: true }).click();
    await expect(page).toHaveURL(/\/journeys\/[^/]+$/u);
    await expect(heading(page, 1, name)).toBeVisible();
  });

  test('with 20 journeys "Save as my journey" says the list is full', async ({ page }) => {
    await seedJourneys(page, stored(emptyJourneys(20)));
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    const before = await storedRaw(page);
    await row(page, plan!.itinerary.id).getByRole('button', { name: 'Save as my journey', exact: true }).click();
    await expect(status(page, FULL)).toBeVisible();
    expect(await storedRaw(page)).toBe(before);
  });

  test('journeys of a newer version disable both buttons', async ({ page }) => {
    const value = example();
    value.version = 2;
    await seedJourneys(page, value);
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    await expect(
      row(page, plan!.itinerary.id).getByRole('button', { name: 'Save as my journey', exact: true }),
    ).toBeDisabled();
    await expect(
      row(page, plan!.itinerary.id).getByRole('button', { name: 'Add to existing journey', exact: true }),
    ).toBeDisabled();
  });
});

test.describe('adding a connection to an existing journey', () => {
  function withStays(id: string, name: string, keys: ('ljubljana' | 'kranj' | 'lesce')[]): ReturnType<typeof journey> {
    return journey(
      id,
      name,
      keys.map((key, i) => stopStay(`s${i + 1}`, key)),
    );
  }

  test('a connection that fills an empty section goes there; the active journey is offered first', async ({ page }) => {
    const value: StoredJourneys = stored(
      [
        withStays('jw', 'Weekend', ['ljubljana', 'kranj']),
        journey('jc', 'Commute', [], [], { startedAt: BEFORE_TRIP }),
      ],
      'jc',
    );
    await seedJourneys(page, value);
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    const opener = row(page, plan!.itinerary.id).getByRole('button', { name: 'Add to existing journey', exact: true });
    await opener.click();
    const form = dialog(page, 'Add to existing journey');
    const choices = form.getByRole('radiogroup', { name: 'Journey', exact: true }).getByRole('radio');
    await expect(choices).toHaveCount(2);
    await expect(choices.nth(0)).toHaveAccessibleName('Commute (active)');
    await expect(choices.nth(1)).toHaveAccessibleName('Weekend');
    await expect(form.getByRole('radio', { name: 'Commute (active)', exact: true })).toBeChecked();
    await expectNoSeriousViolations(page);
    await button(form, 'Cancel').click();
    await expect(form).toBeHidden();
    await expect(opener).toBeFocused();

    await opener.click();
    await form.getByRole('radio', { name: 'Weekend', exact: true }).check();
    await button(form, 'Add').click();
    await expect(status(page, 'Added to Weekend: Ljubljana to Kranj.')).toBeVisible();
    const weekend = (await storedJourney(page, 'jw'))!;
    expectStoredConnection(storedRides(weekend.sections[0].transport), plan!.itinerary);
    expect(weekend.stays).toHaveLength(2);
  });

  test('a connection that fills no empty section asks where it goes, Unclassified by default', async ({ page }) => {
    await seedJourneys(page, stored([withStays('jl', 'Lakes', ['ljubljana', 'lesce'])]));
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    const opener = row(page, plan!.itinerary.id).getByRole('button', { name: 'Add to existing journey', exact: true });
    const where = dialog(page, 'Where does this connection go?');

    const open = async () => {
      await opener.click();
      await button(dialog(page, 'Add to existing journey'), 'Add').click();
      await expect(where).toBeVisible();
    };
    await open();
    await expect(where.getByText(/does not fill an empty section of Lakes\.$/u)).toBeVisible();
    expect(await where.getByText(/does not fill an empty section of Lakes\.$/u).innerText()).toMatch(
      new RegExp(`${descriptionPattern(plan!.itinerary).source.slice(1)}.* does not fill`, 'u'),
    );
    const use = where.getByRole('radiogroup', { name: 'Use the connection as', exact: true });
    for (const option of ['Transport of a section', 'Alternative route', 'New stays', 'Unclassified']) {
      await expect(use.getByRole('radio', { name: option, exact: true })).toBeVisible();
    }
    await expect(use.getByRole('radio', { name: 'Unclassified', exact: true })).toBeChecked();
    await expectNoSeriousViolations(page);

    await use.getByRole('radio', { name: 'Transport of a section', exact: true }).check();
    const sectionSelect = where.getByRole('combobox', { name: 'Section', exact: true });
    await expect(sectionSelect).toBeVisible();

    await use.getByRole('radio', { name: 'Alternative route', exact: true }).check();
    await expect(where.getByRole('combobox', { name: 'Leaves from', exact: true })).toBeVisible();
    const rejoins = where.getByRole('combobox', { name: 'Rejoins at', exact: true });
    await expect(rejoins).toBeVisible();

    await button(where, 'Cancel').click();
    await expect(where).toBeHidden();
    expect((await storedJourney(page, 'jl'))!.unclassified).toEqual([]);
    expect((await storedJourney(page, 'jl'))!.sections[0].transport).toBeNull();

    // "New stays": the end that matches no stay is added right after the matching start.
    await open();
    await use.getByRole('radio', { name: 'New stays', exact: true }).check();
    await button(where, 'Save').click();
    await expect(status(page, /^Added to Lakes: new stay .+\.$/u)).toBeVisible();
    const lakes = (await storedJourney(page, 'jl'))!;
    expect(lakes.stays).toHaveLength(3);
    expect(lakes.stays[0].name).toBe('Ljubljana');
    expect(lakes.stays[2].name).toBe('Lesce-Bled');
    expect(storedRides(lakes.sections[0].transport).length).toBeGreaterThan(0);
    expect(lakes.sections[1].transport).toBeNull();

    // "Unclassified" keeps it for later.
    await open();
    await button(where, 'Save').click();
    await expect(status(page, 'Added to Lakes: Unclassified connections.')).toBeVisible();
    expect((await storedJourney(page, 'jl'))!.unclassified).toHaveLength(1);
  });

  test('"Alternative route" needs a later stay to rejoin at', async ({ page }) => {
    await seedJourneys(page, stored([withStays('jl', 'Lakes', ['ljubljana', 'lesce'])]));
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    await row(page, plan!.itinerary.id).getByRole('button', { name: 'Add to existing journey', exact: true }).click();
    await button(dialog(page, 'Add to existing journey'), 'Add').click();
    const where = dialog(page, 'Where does this connection go?');
    await where.getByRole('radio', { name: 'Alternative route', exact: true }).check();
    await chooseOption(page, where.getByRole('combobox', { name: 'Leaves from', exact: true }), /^Ljubljana$/u);
    await chooseOption(page, where.getByRole('combobox', { name: 'Rejoins at', exact: true }), /^Ljubljana$/u);
    await button(where, 'Save').click();
    await expect(where.getByText('Choose a stay after the one it leaves from.', { exact: true })).toBeVisible();
    await chooseOption(page, where.getByRole('combobox', { name: 'Rejoins at', exact: true }), /^Lesce-Bled$/u);
    await button(where, 'Save').click();
    await expect(status(page, /^Added to Lakes: alternative .+\.$/u)).toBeVisible();
    const lakes = (await storedJourney(page, 'jl'))!;
    expect(lakes.alternatives).toHaveLength(1);
    expect(lakes.alternatives[0]).toMatchObject({ fromStayId: 's1', toStayId: 's2', stays: [] });
  });

  test('"New stays" is disabled when both ends are stays with others between them', async ({ page }) => {
    await seedJourneys(page, stored([withStays('jd', 'Detour', ['ljubljana', 'lesce', 'kranj'])]));
    const plan = await planToKranj(page);
    test.skip(!plan, SKIP);
    await row(page, plan!.itinerary.id).getByRole('button', { name: 'Add to existing journey', exact: true }).click();
    await button(dialog(page, 'Add to existing journey'), 'Add').click();
    const where = dialog(page, 'Where does this connection go?');
    const newStays = where.getByRole('radio', { name: 'New stays', exact: true });
    await expect(newStays).toBeDisabled();
    await expect(newStays).toHaveAccessibleDescription('Both ends are stays already, with other stays between them.');
  });
});

test.describe('classifying an unclassified connection', () => {
  test('"Classify" opens the same choice without the first text and takes the connection out', async ({ page }) => {
    await seedJourneys(page, example());
    await openAt(page, '/journeys/j1', BEFORE_TRIP);
    const classify = page.getByRole('button', { name: /^Classify Lesce-Bled – Bled, / });
    await classify.click();
    const where = dialog(page, 'Where does this connection go?');
    await expect(where).toBeVisible();
    await expect(where.getByText(/does not fill an empty section/u)).toHaveCount(0);
    const use = where.getByRole('radiogroup', { name: 'Use the connection as', exact: true });
    await expect(use.getByRole('radio', { name: 'Unclassified', exact: true })).toBeChecked();
    await use.getByRole('radio', { name: 'Transport of a section', exact: true }).check();
    const sectionSelect = where.getByRole('combobox', { name: 'Section', exact: true });
    // Sections of the main route and of the alternatives; those with transport are marked.
    await chooseOption(page, sectionSelect, /^Skip Kranj: Ljubljana to Lesce-Bled \(replaces its transport\)$/u);
    await chooseOption(page, sectionSelect, /^Kranj to Lesce-Bled$/u);
    await chooseOption(page, sectionSelect, /^Lesce-Bled to Bled \(replaces its transport\)$/u);
    await expectNoSeriousViolations(page);
    await button(where, 'Save').click();
    await expect(where).toBeHidden();
    await expect(status(page, 'Added to Ljubljana – Bled: Lesce-Bled to Bled.')).toBeVisible();
    await expect(heading(page, 2, 'Unclassified connections')).toHaveCount(0);
    await expect(
      sectionGroup(page, 3, 'Lesce-Bled', 'Bled').getByRole('list', {
        name: 'Rides of Lesce-Bled to Bled',
        exact: true,
      }),
    ).toContainText('Bus 400 to Bled');
    const saved = (await storedJourney(page, 'j1'))!;
    expect(saved.unclassified).toEqual([]);
    expect(storedRides(saved.sections[2].transport)[0].tripId).toBe('e2e-trip-9');
  });

  test('"Unclassified" leaves the connection where it is', async ({ page }) => {
    await seedJourneys(page, example());
    await openAt(page, '/journeys/j1', BEFORE_TRIP);
    await page.getByRole('button', { name: /^Classify Lesce-Bled – Bled, / }).click();
    const where = dialog(page, 'Where does this connection go?');
    await button(where, 'Save').click();
    await expect(status(page, 'Added to Ljubljana – Bled: Unclassified connections.')).toBeVisible();
    expect((await storedJourney(page, 'j1'))!.unclassified).toHaveLength(1);
  });
});

test.describe('finding transport for a section', () => {
  test('"Find a connection" plans the section in the planner, and "Use for" sets its transport', async ({ page }) => {
    await seedJourneys(
      page,
      stored([journey('jf', 'Commute', [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj')])]),
    );
    await page.goto('/journeys/jf');
    await chooseExperience(page);
    const answer = page.waitForResponse((response) => isJourneysTo(response.url(), 'ijpp_1122811'));
    await button(page, 'Find a connection from Ljubljana to Kranj').click();
    await expect(page).toHaveURL(/\/\?(?=.*\bjourney=jf\b)(?=.*\bsection=x1\b)/u);
    const response = await answer;
    expect(new URL(response.url()).searchParams.get('from_stop_id')).toBe('ijpp_1122804');
    const journeys = (await response.json()) as Journeys;
    const banner = region(page, 'Finding transport');
    await expect(banner).toContainText('Finding transport for Commute: Ljubljana to Kranj');
    await expect(button(banner, 'Back to the journey')).toBeVisible();
    await openForm(page);
    await expectStopShown(page, 'From', 'Ljubljana');
    await expectStopShown(page, 'To', 'Kranj');
    await expect(
      page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: 'Leave now' }),
    ).toBeChecked();
    test.skip(journeys.itineraries.length === 0, SKIP);
    const items = itineraryItems(journeysList(page));
    await expect(items.first()).toBeVisible();
    await selectJourney(items.first());
    await expect(button(items.first(), 'Use for Ljubljana to Kranj')).toBeVisible();
    await expectNoSeriousViolations(page);

    // The URL survives a reload.
    const reloaded = page.waitForResponse((candidate) => isJourneysTo(candidate.url(), 'ijpp_1122811'));
    await page.reload();
    await expect(region(page, 'Finding transport')).toContainText('Finding transport for Commute: Ljubljana to Kranj');
    const again = (await (await reloaded).json()) as Journeys;
    test.skip(again.itineraries.length === 0, SKIP);
    // A ride that departs during the scenario gets its actual departure from the trip status.
    const now = Date.now();
    const index = again.itineraries.findIndex(
      (itinerary) =>
        apiRides(itinerary).length > 0 && Date.parse(itinerary.scheduled_departure) - now >= DEPARTURE_MARGIN_MS,
    );
    test.skip(index < 0, SKIP);
    const againRow = row(page, again.itineraries[index].id);
    await expect(againRow).toBeVisible();

    // The planner details offer it too.
    await detailsControl(againRow).first().click();
    await expect(page).toHaveURL(/\/journey\b/u);
    const details = page.getByRole('region', { name: /^Journey( from .+)?$/u });
    await expect(button(details, 'Use for Ljubljana to Kranj')).toBeVisible();
    await page.goBack();

    await selectJourney(againRow);
    await button(againRow, 'Use for Ljubljana to Kranj').click();
    await expect(page).toHaveURL(/\/journeys\/jf$/u);
    await expect(heading(page, 3, 'Ljubljana to Kranj')).toBeFocused();
    await expect(status(page, 'Transport of Ljubljana to Kranj set.')).toBeVisible();
    const saved = (await storedJourney(page, 'jf'))!;
    expectStoredConnection(storedRides(saved.sections[0].transport), again.itineraries[index]);
  });

  test('"Back to the journey" returns to the section', async ({ page }) => {
    await seedJourneys(
      page,
      stored([journey('jf', 'Commute', [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj')])]),
    );
    await openAt(page, '/?journey=jf&section=x1');
    await button(region(page, 'Finding transport'), 'Back to the journey').click();
    await expect(page).toHaveURL(/\/journeys\/jf$/u);
    expect(await focusedHeading(page)).toBe('Ljubljana to Kranj');
  });

  test('the from stay\'s departure is the planner\'s "Depart at"', async ({ page }) => {
    const day = nextDay(ljubljanaParts(new Date()).day);
    const departure = inZone(ljubljanaMoment(day, 8, 0).toISOString(), 'Europe/Ljubljana');
    await seedJourneys(
      page,
      stored([journey('jf', 'Tomorrow', [stopStay('s1', 'ljubljana', { departure }), stopStay('s2', 'kranj')])]),
    );
    const request = page.waitForRequest((candidate) => isJourneysTo(candidate.url(), 'ijpp_1122811'));
    await openAt(page, '/?journey=jf&section=x1');
    const time = new URL((await request).url()).searchParams.get('time');
    expect(time).not.toBeNull();
    expect(Date.parse(time!)).toBe(Date.parse(departure));
    await openForm(page);
    await expect(
      page.getByRole('radiogroup', { name: 'When', exact: true }).getByRole('radio', { name: 'Depart at' }),
    ).toBeChecked();
    await expect(page.getByRole('combobox', { name: 'Depart at Time', exact: true })).toHaveValue(/^0?8:00/u);
  });

  test('a from stay without a stop plans from its coordinates and shows its name', async ({ page }) => {
    await seedJourneys(
      page,
      stored([journey('jh', 'From home', [pointStay('s1', 'Home', 46.0584, 14.5127), stopStay('s2', 'kranj')])]),
    );
    const request = page.waitForRequest((candidate) => isJourneysTo(candidate.url(), 'ijpp_1122811'));
    await openAt(page, '/?journey=jh&section=x1');
    const query = new URL((await request).url()).searchParams;
    expect(query.get('from_stop_id')).toBeNull();
    expect(Number(query.get('from_lat'))).toBeCloseTo(46.0584, 4);
    expect(Number(query.get('from_lon'))).toBeCloseTo(14.5127, 4);
    await expect(region(page, 'Finding transport')).toContainText('Finding transport for From home: Home to Kranj');
    await openForm(page);
    await expectStopShown(page, 'From', 'Home');
  });
});
