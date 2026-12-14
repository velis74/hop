import { expect, type Page, type Route } from '@playwright/test';

import {
  buttonNames,
  card,
  cardHeadings,
  cardsHeading,
  connectionButtons,
  connectionsList,
  countJourneys,
  DASH,
  EMPTY_ROUTES,
  expectCards,
  farRoutes,
  type Itinerary,
  isJourneysFrom,
  JOURNEYS,
  type Journeys,
  journeysBetween,
  listedNames,
  ljubljanaIso,
  ljubljanaMoment,
  nextDay,
  openForm,
  openJourneyForm,
  openStart,
  R1,
  R2,
  R3,
  R4,
  R5,
  R6,
  RADIUS_KEY,
  route,
  ROUTES_KEY,
  routeItem,
  routesList,
  detailsSaveRoute,
  saveRoute,
  type SavedRoute,
  seed,
  seedRoutes,
  setVisibility,
  shortDate,
  statusMessage,
  stored,
  storedRaw,
  storedRoutes,
  STOPS,
} from './routes-support';
import {
  chooseExperience,
  chooseOption,
  chooseStop,
  closeNavigation,
  detailsControl,
  expectHeadingsInOrder,
  expectNoSeriousViolations,
  expectStopShown,
  focusedHeading,
  hhmm,
  itineraryItem,
  itineraryItems,
  journeysList,
  ljubljanaParts,
  navigateTo,
  NEAR_LJUBLJANA,
  openNavigation,
  selectJourney,
  stopField,
  tabTo,
  test,
} from './support';

const SAVED = `Route saved: Ljubljana${DASH}Kranj.`;
const DUPLICATE = 'This route is already in My routes.';
const FULL = 'My routes is full (50 routes). Remove a route first.';
const NEWER = 'These routes were saved by a newer version of hop! and cannot be changed here.';
const DENIED = /^Location access is turned off for this page\./u;
/** An optional date before a time: "Mon 30 Nov ". */
const DAY = '(?:[A-Z][a-z]{2} \\d{1,2} [A-Z][a-z]{2} )?';
/** "07:41 – 08:27, No transfers, …" */
const CONNECTION = new RegExp(
  `^${DAY}(\\d{2}:\\d{2}) – ${DAY}(\\d{2}:\\d{2}), (No transfers|1 transfer|\\d+ transfers)\\b`,
  'u',
);

/** Opens a page of a new context and answers the experience dialog. */
async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await chooseExperience(page);
}

async function openRoutes(page: Page): Promise<void> {
  await openPage(page, '/routes');
  await expect(page.getByRole('heading', { level: 1, name: 'My routes', exact: true })).toBeVisible();
}

async function chooseTo(page: Page, name: string): Promise<void> {
  await openForm(page);
  await chooseStop(page, 'To', name);
}

function rides(itinerary: Itinerary) {
  return itinerary.legs.filter((leg) => leg.mode !== 'walk');
}

function departureOf(itinerary: Itinerary): string {
  return itinerary.expected_departure ?? itinerary.scheduled_departure;
}

/** The connections departing at `cutoff` (ms since the epoch) or later, earliest first, as a card orders them. */
function connectionsFrom(itineraries: Itinerary[], cutoff: number): Itinerary[] {
  return itineraries
    .filter((itinerary) => Date.parse(departureOf(itinerary)) >= cutoff)
    .sort((a, b) => Date.parse(departureOf(a)) - Date.parse(departureOf(b)));
}

/** `itineraries` with `first` first, without the connections departing before it. */
function keepFirst(itineraries: Itinerary[], first: Itinerary): Itinerary[] {
  const departure = Date.parse(departureOf(first));
  return [first, ...itineraries.filter((other) => other !== first && Date.parse(departureOf(other)) >= departure)];
}

/** Margin (ms) that keeps the connections of a test from departing while it runs. */
const DEPARTURE_MARGIN_MS = 3 * 60_000;

/** Fails the test on an uncaught error of the page. */
function failOnPageError(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return () => errors;
}

test.describe('with location', () => {
  test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

  test.describe('My routes page', () => {
    test('the main navigation links "My routes" between "Departures" and "Settings" and marks it current', async ({
      page,
    }) => {
      await openStart(page);
      const navigation = await openNavigation(page);
      const links = ['Overview', 'Departures', 'My routes', 'Settings', 'About'].map((name) =>
        navigation.getByRole('link', { name, exact: true }),
      );
      for (const link of links) await expect(link).toBeVisible();
      for (let i = 1; i < links.length; i += 1) {
        const follows = await links[i - 1].evaluate(
          (element, next) => !!(element.compareDocumentPosition(next!) & Node.DOCUMENT_POSITION_FOLLOWING),
          await links[i].elementHandle(),
        );
        expect(follows, `link ${i + 1} follows link ${i}`).toBe(true);
      }
      await links[3].click();
      await expect(page).toHaveURL(/\/routes$/u);
      await expect(page.getByRole('heading', { level: 1, name: 'My routes', exact: true })).toBeVisible();
      await expect(page).toHaveTitle(/My routes/u);
      await expect
        .poll(() => page.getByRole('main').evaluate((main) => main.contains(document.activeElement)), {
          message: 'focus moves to the main region',
        })
        .toBe(true);
      const current = await openNavigation(page);
      await expect(current.getByRole('link', { name: 'My routes', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(current.getByRole('link', { name: 'Overview', exact: true })).not.toHaveAttribute(
        'aria-current',
        'page',
      );
      await closeNavigation(page);
    });

    test('without saved routes the page says how to save one and shows no list', async ({ page }) => {
      await openRoutes(page);
      await expect(page.getByText(EMPTY_ROUTES, { exact: true })).toBeVisible();
      await expect(routesList(page)).toHaveCount(0);
      await expectHeadingsInOrder(page);
      await expectNoSeriousViolations(page);
    });

    test('each route is an item with its name, the stops when the name differs, and Rename and Remove', async ({
      page,
    }) => {
      // A name of the stops in the other order is no name of its own.
      const reversedName = route('rx', `Jesenice${DASH}Lesce-Bled`, STOPS.lesce, STOPS.jesenice);
      await seedRoutes(page, [R6, R2, reversedName]);
      await openRoutes(page);
      const items = routesList(page).getByRole('listitem');
      await expect(items).toHaveCount(3);
      expect(await listedNames(page)).toEqual(['Commute', R2.name, reversedName.name]);

      const commute = routeItem(page, 'Commute');
      await expect(commute.getByText('Commute', { exact: true })).toBeVisible();
      await expect(commute.getByText(`Ljubljana${DASH}Kranj`, { exact: true })).toBeVisible();
      for (const named of [R2, reversedName]) {
        const item = routeItem(page, named.name);
        await expect(item.getByText(named.name, { exact: true })).toHaveCount(1);
        const [a, b] = named.name.split(DASH);
        await expect(item.getByText(`${b}${DASH}${a}`, { exact: true }), 'no stops line').toHaveCount(0);
      }
      for (const name of ['Commute', R2.name, reversedName.name]) {
        await expect(page.getByRole('button', { name: `Rename ${name}`, exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: `Remove ${name}`, exact: true })).toBeVisible();
      }
      await expectHeadingsInOrder(page);
      await expectNoSeriousViolations(page);
    });

    test('"Rename" saves a new name and returns focus to its button', async ({ page }) => {
      await seedRoutes(page, [R6, R2]);
      await openRoutes(page);
      await page.getByRole('button', { name: 'Rename Commute', exact: true }).click();
      const dialog = page.getByRole('dialog', {
        name: 'Rename route',
        exact: true,
      });
      await expect(dialog).toBeVisible();
      const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
      await expect(name).toHaveValue('Commute');
      await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
      await expectNoSeriousViolations(page);

      await name.fill('Work');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(routeItem(page, 'Work').getByText('Work', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Rename Work', exact: true })).toBeFocused();
      expect((await storedRoutes(page)).map((saved) => saved.name)).toEqual(['Work', R2.name]);
    });

    test('"Rename" requires a name of at most 60 characters, trims it, and Cancel or Escape change nothing', async ({
      page,
    }) => {
      await seedRoutes(page, [R6]);
      await openRoutes(page);
      const rename = page.getByRole('button', {
        name: 'Rename Commute',
        exact: true,
      });
      const dialog = page.getByRole('dialog', {
        name: 'Rename route',
        exact: true,
      });
      const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
      const save = dialog.getByRole('button', { name: 'Save', exact: true });
      const before = await storedRaw(page);

      await rename.click();
      for (const value of ['', '   ']) {
        await name.fill(value);
        await name.press('Tab');
        await expect(dialog.getByText('This field is required.', { exact: true })).toBeVisible();
        await save.click();
        await expect(dialog).toBeVisible();
      }
      await expectNoSeriousViolations(page);

      await name.fill('x'.repeat(61));
      await name.press('Tab');
      await expect(dialog.getByText('Enter at most 60 characters.', { exact: true })).toBeVisible();
      await save.click();
      await expect(dialog).toBeVisible();
      expect(await storedRaw(page)).toBe(before);

      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(rename).toBeFocused();
      expect(await storedRaw(page)).toBe(before);

      await rename.click();
      await name.fill('Something else');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(rename).toBeFocused();
      await expect(routeItem(page, 'Commute')).toBeVisible();
      expect(await storedRaw(page)).toBe(before);

      await rename.click();
      await name.fill(`  ${'y'.repeat(60)}  `);
      await save.click();
      await expect(dialog).toBeHidden();
      expect((await storedRoutes(page))[0].name).toBe('y'.repeat(60));
    });

    test('"Remove" asks first and moves focus to the next, the previous route, then the heading', async ({ page }) => {
      await seedRoutes(page, [R6, R2, R3]);
      await openRoutes(page);
      const dialog = page.getByRole('dialog', {
        name: 'Remove route?',
        exact: true,
      });

      await page.getByRole('button', { name: 'Remove Commute', exact: true }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('Remove Commute from My routes?', { exact: true })).toBeVisible();
      await expectNoSeriousViolations(page);
      await dialog.getByRole('button', { name: 'No', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(await listedNames(page)).toEqual(['Commute', R2.name, R3.name]);

      // A middle item: focus moves to the next one.
      await page.getByRole('button', { name: `Remove ${R2.name}`, exact: true }).click();
      await expect(dialog.getByText(`Remove ${R2.name} from My routes?`, { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => listedNames(page)).toEqual(['Commute', R3.name]);
      await expect(page.getByRole('button', { name: `Rename ${R3.name}`, exact: true })).toBeFocused();
      expect((await storedRoutes(page)).map((saved) => saved.id)).toEqual(['r6', 'r3']);

      // The last item: focus moves to the previous one.
      await page.getByRole('button', { name: `Remove ${R3.name}`, exact: true }).click();
      await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Rename Commute', exact: true })).toBeFocused();

      // The only item: focus moves to the heading.
      await page.getByRole('button', { name: 'Remove Commute', exact: true }).click();
      await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'My routes', exact: true })).toBeFocused();
      await expect(page.getByText(EMPTY_ROUTES, { exact: true })).toBeVisible();
      await expect(routesList(page)).toHaveCount(0);
      expect(await storedRoutes(page)).toEqual([]);
    });

    test('the dialogs are used with the keyboard alone and keep focus inside', async ({ page }) => {
      await seedRoutes(page, [R6, R2]);
      await openRoutes(page);
      const rename = page.getByRole('button', {
        name: 'Rename Commute',
        exact: true,
      });
      await tabTo(page, rename);
      await page.keyboard.press('Enter');
      const renameDialog = page.getByRole('dialog', {
        name: 'Rename route',
        exact: true,
      });
      await expect(renameDialog).toBeVisible();
      for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        expect(
          await renameDialog.evaluate((element) => element.contains(document.activeElement)),
          `focus stays in the dialog after ${key}`,
        ).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(renameDialog).toBeHidden();
      await expect(rename).toBeFocused();

      const remove = page.getByRole('button', {
        name: `Remove ${R2.name}`,
        exact: true,
      });
      await tabTo(page, remove);
      await page.keyboard.press('Space');
      const removeDialog = page.getByRole('dialog', {
        name: 'Remove route?',
        exact: true,
      });
      await expect(removeDialog).toBeVisible();
      await tabTo(page, removeDialog.getByRole('button', { name: 'No', exact: true }), 6);
      await page.keyboard.press('Space');
      await expect(removeDialog).toBeHidden();
      await expect(remove).toBeFocused();
      await page.keyboard.press('Enter');
      await tabTo(page, removeDialog.getByRole('button', { name: 'Yes', exact: true }), 6);
      await page.keyboard.press('Enter');
      await expect.poll(() => listedNames(page)).toEqual(['Commute']);
    });

    test('at most 50 routes are listed', async ({ page }) => {
      const routes = farRoutes(51);
      await seedRoutes(page, routes);
      await openRoutes(page);
      await expect(routesList(page).getByRole('listitem')).toHaveCount(50);
      const names = await listedNames(page);
      expect(names[0]).toBe(routes[0].name);
      expect(names[49]).toBe(routes[49].name);
      expect(names).not.toContain(routes[50].name);
    });

    test('malformed entries are dropped and the valid ones kept', async ({ page }) => {
      const withoutModes = route('nomodes', R3.name, R3.from, R3.to);
      delete withoutModes.from.modes;
      delete withoutModes.to.modes;
      const entries: unknown[] = [
        R2,
        { id: 'noname', from: STOPS.ljubljana, to: STOPS.celje },
        {
          id: 'nolat',
          name: 'No lat',
          from: { ...STOPS.ljubljana, lat: undefined },
          to: STOPS.koper,
        },
        {
          id: 'badlon',
          name: 'Bad lon',
          from: STOPS.ljubljana,
          to: { ...STOPS.maribor, lon: 'east' },
        },
        {
          id: 'noid',
          name: 'No id',
          from: { ...STOPS.celje, id: undefined },
          to: STOPS.koper,
        },
        {
          id: 'nostopname',
          name: 'No stop name',
          from: { ...STOPS.celje, name: undefined },
          to: STOPS.maribor,
        },
        { id: 'same', name: 'Same stop', from: STOPS.ptuj, to: STOPS.ptuj },
        route('dup', 'Duplicate', STOPS.lesce, STOPS.kranj),
        withoutModes,
      ];
      await seed(page, {
        [ROUTES_KEY]: JSON.stringify({ version: 1, routes: entries }),
      });
      await openRoutes(page);
      await expect(routesList(page).getByRole('listitem')).toHaveCount(2);
      expect(await listedNames(page)).toEqual([R2.name, R3.name]);
    });

    for (const [label, value] of [
      ['unparseable JSON', '{oops'],
      ['a JSON array', JSON.stringify([R2])],
      ['an object without "version"', JSON.stringify({ routes: [R2] })],
      ['an object without "version" and with no routes', JSON.stringify({ routes: [] })],
    ] as const) {
      test(`${label} reads as no routes`, async ({ page }) => {
        await seed(page, { [ROUTES_KEY]: value });
        await openRoutes(page);
        await expect(page.getByText(EMPTY_ROUTES, { exact: true })).toBeVisible();
        await expect(routesList(page)).toHaveCount(0);
      });
    }

    test('routes of a newer version are listed but cannot be changed, and the stored value stays as it was', async ({
      page,
    }) => {
      const value = stored([R6, R2], 2);
      await seed(page, { [ROUTES_KEY]: value });
      await openRoutes(page);
      await expect(page.getByText(NEWER, { exact: true })).toBeVisible();
      expect(await listedNames(page)).toEqual(['Commute', R2.name]);
      for (const name of ['Commute', R2.name]) {
        await expect(page.getByRole('button', { name: `Rename ${name}`, exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: `Remove ${name}`, exact: true })).toBeDisabled();
      }
      await expectNoSeriousViolations(page);

      await navigateTo(page, 'Overview');
      await expect(card(page, 'Ljubljana to Kranj')).toBeVisible();
      for (const heading of await cardHeadings(page).allInnerTexts()) {
        await expect(
          card(page, heading.trim()).getByRole('button', {
            name: 'Swap direction',
            exact: true,
          }),
        ).toBeDisabled();
      }
      await navigateTo(page, 'Departures');
      await openForm(page);
      await chooseStop(page, 'To', 'Celje');
      await expect(saveRoute(page)).toBeDisabled();
      expect(await storedRaw(page)).toBe(value);
    });
  });

  test.describe('saving a route', () => {
    test('"Save route" is offered once "To" is another stop than "From"', async ({ page }) => {
      await openJourneyForm(page);
      await expectStopShown(page, 'From', 'Ljubljana');
      await expect(stopField(page, 'To')).toHaveValue('');
      await expect(saveRoute(page)).toHaveCount(0);

      await chooseStop(page, 'To', 'Kranj');
      await expect(saveRoute(page)).toBeVisible();

      await chooseStop(page, 'To', 'Ljubljana');
      await expect(saveRoute(page)).toHaveCount(0);
    });

    test('"Save route" stores the route once, also in the other direction, and it survives a reload', async ({
      page,
    }) => {
      await openJourneyForm(page);
      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, SAVED)).toBeVisible();
      const routes = await storedRoutes(page);
      expect(routes).toHaveLength(1);
      expect(routes[0]).toMatchObject({
        name: `Ljubljana${DASH}Kranj`,
        from: { id: STOPS.ljubljana.id },
        to: { id: STOPS.kranj.id },
      });
      expect(routes[0].id).not.toBe('');
      const raw = await storedRaw(page);
      expect(JSON.parse(raw!).version).toBe(1);
      await expectNoSeriousViolations(page);

      await saveRoute(page).click();
      await expect(statusMessage(page, DUPLICATE)).toBeVisible();
      expect(await storedRoutes(page)).toHaveLength(1);

      await openForm(page);
      await page.getByRole('button', { name: 'Swap from and to', exact: true }).click();
      await expectStopShown(page, 'From', 'Kranj');
      await expectStopShown(page, 'To', 'Ljubljana');
      await openForm(page);
      await saveRoute(page).click();
      await expect(statusMessage(page, DUPLICATE)).toBeVisible();
      expect(await storedRoutes(page)).toHaveLength(1);

      await navigateTo(page, 'My routes');
      await expect(routesList(page).getByRole('listitem')).toHaveCount(1);
      expect(await listedNames(page)).toEqual([`Ljubljana${DASH}Kranj`]);
      await page.reload();
      await expect(routesList(page).getByRole('listitem')).toHaveCount(1);
      expect(await listedNames(page)).toEqual([`Ljubljana${DASH}Kranj`]);
    });

    test('a new route is listed first', async ({ page }) => {
      await openJourneyForm(page);
      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, SAVED)).toBeVisible();
      await chooseTo(page, 'Lesce-Bled');
      await saveRoute(page).click();
      await expect(statusMessage(page, `Route saved: Ljubljana${DASH}Lesce-Bled.`)).toBeVisible();
      await navigateTo(page, 'My routes');
      await expect(routesList(page).getByRole('listitem')).toHaveCount(2);
      expect(await listedNames(page)).toEqual([`Ljubljana${DASH}Lesce-Bled`, `Ljubljana${DASH}Kranj`]);
    });

    test("a journey and its details save the journey's first and last stop", async ({ page }) => {
      await openJourneyForm(page);
      const answer = page.waitForResponse(
        (response) =>
          isJourneysFrom(response.url(), STOPS.ljubljana.id) &&
          new URL(response.url()).searchParams.get('to_stop_id') === STOPS.kranj.id,
      );
      await chooseTo(page, 'Kranj');
      const findJourneys = page.getByRole('button', {
        name: 'Find journeys',
        exact: true,
      });
      if (await findJourneys.isVisible()) await findJourneys.click();
      const journeys = (await (await answer).json()) as Journeys;
      test.skip(journeys.itineraries.length === 0, 'no journey from Ljubljana to Kranj found');

      const ends = (itinerary: Itinerary) => ({
        first: itinerary.legs[0].from,
        last: itinerary.legs[itinerary.legs.length - 1].to,
      });
      const { first, last } = ends(journeys.itineraries[0]);
      const items = itineraryItems(journeysList(page));
      await expect(items).toHaveCount(journeys.itineraries.length);

      // Journey details.
      await detailsControl(itineraryItem(journeysList(page), journeys.itineraries[0].id))
        .first()
        .click();
      await expect(page).toHaveURL(/\/departures\/journey\b/u);
      await focusedHeading(page);
      await detailsSaveRoute(page).click();
      await expect(statusMessage(page, `Route saved: ${first.name}${DASH}${last.name}.`)).toBeVisible();
      const saved = await storedRoutes(page);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        name: `${first.name}${DASH}${last.name}`,
        from: { id: first.id },
        to: { id: last.id },
      });
      expect(saved[0].from.modes ?? []).toEqual([]);
      expect(saved[0].to.modes ?? []).toEqual([]);
      await detailsSaveRoute(page).click();
      await expect(statusMessage(page, DUPLICATE)).toBeVisible();
      await expectNoSeriousViolations(page);

      // The journey list.
      await page.goBack();
      const firstRow = itineraryItem(journeysList(page), journeys.itineraries[0].id);
      await expect(firstRow).toBeVisible();
      await selectJourney(firstRow);
      await firstRow.getByRole('button', { name: 'Save route', exact: true }).click();
      await expect(statusMessage(page, DUPLICATE)).toBeVisible();
      const other = journeys.itineraries.findIndex((itinerary) => {
        const pair = ends(itinerary);
        const ids = [pair.first.id, pair.last.id];
        return pair.first.id !== pair.last.id && !(ids.includes(first.id) && ids.includes(last.id));
      });
      if (other >= 0) {
        const pair = ends(journeys.itineraries[other]);
        const otherRow = itineraryItem(journeysList(page), journeys.itineraries[other].id);
        await selectJourney(otherRow);
        await otherRow.getByRole('button', { name: 'Save route', exact: true }).click();
        await expect(statusMessage(page, `Route saved: ${pair.first.name}${DASH}${pair.last.name}.`)).toBeVisible();
        expect((await storedRoutes(page))[0].from.id).toBe(pair.first.id);
      }
      expect(await storedRoutes(page)).toHaveLength(other >= 0 ? 2 : 1);
    });

    test('a full list of 50 routes refuses a new route, reports a duplicate first, takes one after a removal', async ({
      page,
    }) => {
      const errors = failOnPageError(page);
      const lesce = route('lesce', `Ljubljana${DASH}Lesce-Bled`, STOPS.ljubljana, STOPS.lesce);
      await seedRoutes(page, [...farRoutes(49), lesce]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Lesce-Bled']);

      await navigateTo(page, 'Departures');
      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, FULL)).toBeVisible();
      expect(await storedRoutes(page)).toHaveLength(50);

      await chooseTo(page, 'Lesce-Bled');
      await saveRoute(page).click();
      await expect(statusMessage(page, DUPLICATE)).toBeVisible();
      expect(await storedRoutes(page)).toHaveLength(50);

      await navigateTo(page, 'My routes');
      await page.getByRole('button', { name: 'Remove Far 0 A – Far 0 B', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Remove route?', exact: true })
        .getByRole('button', { name: 'Yes', exact: true })
        .click();
      await expect(routesList(page).getByRole('listitem')).toHaveCount(49);

      await navigateTo(page, 'Departures');
      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, SAVED)).toBeVisible();
      expect(await storedRoutes(page)).toHaveLength(50);
      expect(errors()).toEqual([]);
    });

    test('a route saved in one tab is listed in another without a reload, and a removal reaches the first', async ({
      page,
      context,
    }) => {
      await openJourneyForm(page);
      const other = await context.newPage();
      await other.goto('/routes');
      await expect(other.getByText(EMPTY_ROUTES, { exact: true })).toBeVisible();

      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, SAVED)).toBeVisible();
      await expect(routeItem(other, `Ljubljana${DASH}Kranj`)).toBeVisible();
      await navigateTo(page, 'Overview');
      await expect(card(page, 'Ljubljana to Kranj')).toBeVisible();

      await other
        .getByRole('button', {
          name: `Remove Ljubljana${DASH}Kranj`,
          exact: true,
        })
        .click();
      await other
        .getByRole('dialog', { name: 'Remove route?', exact: true })
        .getByRole('button', { name: 'Yes', exact: true })
        .click();
      await expect(other.getByText(EMPTY_ROUTES, { exact: true })).toBeVisible();
      await expect(card(page, 'Ljubljana to Kranj')).toHaveCount(0);
      await expect(cardsHeading(page)).toHaveCount(0);
    });

    test('two tabs saving different routes one after the other keep both', async ({ page, context }) => {
      await openJourneyForm(page);
      const other = await context.newPage();
      await other.goto('/departures');
      await openForm(other);
      await expectStopShown(other, 'From', 'Ljubljana');

      await chooseTo(page, 'Kranj');
      await saveRoute(page).click();
      await expect(statusMessage(page, SAVED)).toBeVisible();

      await chooseTo(other, 'Lesce-Bled');
      await saveRoute(other).click();
      await expect(statusMessage(other, `Route saved: Ljubljana${DASH}Lesce-Bled.`)).toBeVisible();

      const names = (await storedRoutes(page)).map((saved) => saved.name).sort();
      expect(names).toEqual([`Ljubljana${DASH}Kranj`, `Ljubljana${DASH}Lesce-Bled`]);
    });
  });

  test.describe('route cards', () => {
    test('without saved routes the Overview has no "My routes" section', async ({ page }) => {
      await openStart(page);
      await expect(page.getByRole('heading', { level: 2, name: 'Start here', exact: true })).toBeVisible();
      await expect(cardsHeading(page)).toHaveCount(0);
      await expect(cardHeadings(page)).toHaveCount(0);
    });

    test('cards on the Overview start at the nearer stop, nearest route first', async ({ page }) => {
      await seedRoutes(page, [R1, R2]);
      await openStart(page);
      await expect(cardsHeading(page)).toBeVisible();
      await expectCards(page, ['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
      await expectHeadingsInOrder(page);
      await expectNoSeriousViolations(page);
    });

    test('the cards are on the Overview, not on Departures', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj']);
      await navigateTo(page, 'Departures');
      await expect(page.getByRole('heading', { level: 1, name: 'Departures', exact: true })).toBeAttached();
      await expectStopShown(page, 'From', 'Ljubljana');
      await expect(cardsHeading(page)).toHaveCount(0);
      await expect(card(page, 'Ljubljana to Kranj')).toHaveCount(0);
      await chooseTo(page, 'Kranj');
      await expect(cardsHeading(page)).toHaveCount(0);
    });

    for (const [radius, names] of [
      ['10', ['Ljubljana to Kranj']],
      ['100', ['Ljubljana to Kranj', 'Kranj to Lesce-Bled', 'Lesce-Bled to Jesenice']],
    ] as const) {
      test(`with "within ${radius} km" the cards are the routes with a stop that near`, async ({ page }) => {
        await seedRoutes(page, [R1, R2, R3], radius);
        await openStart(page);
        await expectCards(page, [...names]);
      });
    }

    test('at most 3 cards are shown', async ({ page }) => {
      await seedRoutes(page, [R1, R2, R3, R5], '100');
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj', 'Kranj to Lesce-Bled', 'Lesce-Bled to Jesenice']);
      await expect(card(page, 'Celje to Koper')).toHaveCount(0);
      await expect(card(page, 'Koper to Celje')).toHaveCount(0);
    });

    for (const radius of ['30', '100']) {
      test(`no route within ${radius} km: "Show all my routes" shows them and focuses the first card`, async ({
        page,
      }) => {
        await seedRoutes(page, [R4], radius);
        await openStart(page);
        await expect(cardsHeading(page)).toBeVisible();
        await expect(
          page.getByText(`None of your routes has a stop within ${radius} km of you.`, { exact: true }),
        ).toBeVisible();
        await expect(cardHeadings(page)).toHaveCount(0);
        if (radius === '30') await expectNoSeriousViolations(page);

        await page.getByRole('button', { name: 'Show all my routes', exact: true }).click();
        await expectCards(page, ['Maribor to Ptuj']);
        await expect(
          page.getByRole('heading', {
            level: 3,
            name: 'Maribor to Ptuj',
            exact: true,
          }),
        ).toBeFocused();
        if (radius === '30') await expectNoSeriousViolations(page);
      });
    }

    test('"Show all my routes" works with the keyboard', async ({ page }) => {
      await seedRoutes(page, [R4]);
      await openStart(page);
      const showAll = page.getByRole('button', {
        name: 'Show all my routes',
        exact: true,
      });
      await tabTo(page, showAll);
      await page.keyboard.press('Enter');
      await expect(
        page.getByRole('heading', {
          level: 3,
          name: 'Maribor to Ptuj',
          exact: true,
        }),
      ).toBeFocused();
    });

    test('"Nearest route only" shows the one route with the nearest stop', async ({ page }) => {
      await seedRoutes(page, [R4, R2], 'nearest');
      await openStart(page);
      await expectCards(page, ['Kranj to Lesce-Bled']);
    });

    test('"Nearest route only" with only a far route shows it from its nearer stop', async ({ page }) => {
      await seedRoutes(page, [R4], 'nearest');
      await openStart(page);
      await expectCards(page, ['Maribor to Ptuj']);
    });

    test("a card shows a route's own name, not one made of its stops", async ({ page }) => {
      await seedRoutes(page, [R6]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj']);
      await expect(card(page, 'Ljubljana to Kranj').getByText('Commute', { exact: true })).toBeVisible();
    });

    test('a card of a route named after its stops shows no extra name', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj']);
      await expect(card(page, 'Ljubljana to Kranj').getByText(R1.name, { exact: true })).toHaveCount(0);
      await expect(
        card(page, 'Ljubljana to Kranj').getByText(`Ljubljana${DASH}Kranj`, {
          exact: true,
        }),
      ).toHaveCount(0);
    });

    test('a card lists up to 3 next connections with times, transfers, delay and rides', async ({ page }) => {
      await seedRoutes(page, [R1]);
      const answer = page.waitForResponse(
        (response) =>
          isJourneysFrom(response.url(), STOPS.ljubljana.id) &&
          new URL(response.url()).searchParams.get('to_stop_id') === STOPS.kranj.id,
      );
      await openStart(page);
      const response = await answer;
      expect(response.status()).toBe(200);
      const journeys = (await response.json()) as Journeys;
      test.skip(journeys.itineraries.length === 0, 'no suitable departure found');

      const region = card(page, 'Ljubljana to Kranj');
      const list = connectionsList(region);
      await expect(list).toBeVisible();
      const items = list.getByRole('listitem');
      await expect(items.first()).toBeVisible();
      const count = await items.count();
      expect(count).toBeGreaterThanOrEqual(1);
      expect(count).toBeLessThanOrEqual(3);
      await expect(connectionButtons(region)).toHaveCount(count);

      const names = await buttonNames(connectionButtons(region));
      const now = Date.now();
      let previous = '';
      for (const name of names) {
        const parts = CONNECTION.exec(name);
        expect(parts, `"${name}" starts with times and transfers`).not.toBeNull();
        // Several connections can leave in the same minute; the arrival tells them apart.
        const at = (scheduled: string, expected: string | null, time: string) =>
          hhmm(scheduled) === time || (!!expected && hhmm(expected) === time);
        const itinerary = journeys.itineraries.find(
          (candidate) =>
            at(candidate.scheduled_departure, candidate.expected_departure, parts![1]) &&
            at(candidate.scheduled_arrival, candidate.expected_arrival, parts![2]),
        );
        expect(itinerary, `a journey of the answer departs at ${parts![1]}`).toBeDefined();
        expect(Date.parse(departureOf(itinerary!)), name).toBeGreaterThanOrEqual(now - 90_000);
        const key = departureOf(itinerary!);
        expect(key >= previous, 'ascending departures').toBe(true);
        previous = key;
        const transfers = itinerary!.transfers;
        expect(parts![3]).toBe(
          transfers === 0 ? 'No transfers' : transfers === 1 ? '1 transfer' : `${transfers} transfers`,
        );
        const ridden = rides(itinerary!);
        if (ridden[0]?.delay_minutes !== null && ridden[0]?.delay_minutes !== undefined)
          expect(name).toMatch(/(\+\d+ min|On time)/u);
        for (const leg of ridden) {
          if (leg.line)
            expect(name).toMatch(new RegExp(`(Train|Bus) ${leg.line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
        }
        expect(name, 'walks are not listed').not.toMatch(/\bWalk\b/u);
      }
      await expectNoSeriousViolations(page);
    });

    test('a connection shows the platform of its first ride', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        async (route: Route) => {
          const response = await route.fetch();
          const journeys = (await response.json()) as Journeys;
          for (const itinerary of journeys.itineraries) {
            const first = rides(itinerary)[0];
            if (first) first.from.platform = '7';
          }
          await route.fulfill({ response, json: journeys });
        },
      );
      await openStart(page);
      const buttons = connectionButtons(card(page, 'Ljubljana to Kranj'));
      const hasConnections = await buttons
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasConnections, 'no suitable departure found');
      expect((await buttonNames(buttons))[0]).toContain('Platform 7');
    });

    test('a connection opens the journey details and Back returns to the cards', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      const region = card(page, 'Ljubljana to Kranj');
      const buttons = connectionButtons(region);
      const hasConnections = await buttons
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasConnections, 'no suitable departure found');
      const name = (await buttonNames(buttons))[0];
      const departure = CONNECTION.exec(name)![1];

      await buttons.first().click();
      await expect(page).toHaveURL(/\/departures\/journey\?id=.*\breturn=overview\b/u);
      await expect(
        page.getByRole('heading', {
          name: 'Journey from Ljubljana to Kranj',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole('main')).toContainText(departure);
      await expectNoSeriousViolations(page);

      await page.goBack();
      await expect(card(page, 'Ljubljana to Kranj')).toBeVisible();
    });

    test('a connection departing after midnight carries its date', async ({ page }) => {
      const today = ljubljanaParts(new Date()).day;
      const lateEvening = ljubljanaMoment(today, 23, 45);
      test.skip(lateEvening.getTime() < Date.now(), 'it is later than 23:45 today');
      const journeys = await journeysBetween(page.request, STOPS.ljubljana, STOPS.kranj, ljubljanaIso(lateEvening));
      test.skip(journeys.itineraries.length === 0, 'no suitable departure found');

      await page.clock.install({ time: lateEvening });
      await seedRoutes(page, [R1]);
      await openStart(page);
      const buttons = connectionButtons(card(page, 'Ljubljana to Kranj'));
      await expect(buttons.first()).toBeVisible();
      const first = (await buttonNames(buttons))[0];
      const departs = new Date(departureOf(journeys.itineraries[0]));
      if (ljubljanaParts(departs).day === nextDay(today)) {
        expect(first.startsWith(`${shortDate(departs)} `), first).toBe(true);
        expect(first).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{2}:\d{2} –/u);
      } else {
        expect(first, 'a departure today carries no date').toMatch(/^\d{2}:\d{2} – /u);
      }
    });

    test('a connection arriving after midnight carries the arrival date, one departing today none', async ({
      page,
    }) => {
      const today = ljubljanaParts(new Date()).day;
      const tomorrow = nextDay(today);
      const arrival = ljubljanaMoment(tomorrow, 0, 30);
      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        async (route: Route) => {
          const response = await route.fetch();
          const journeys = (await response.json()) as Journeys;
          // Every connection departing today arrives after midnight, whichever the card lists first.
          for (const itinerary of journeys.itineraries) {
            if (ljubljanaParts(new Date(departureOf(itinerary))).day !== today) continue;
            itinerary.scheduled_arrival = arrival.toISOString();
            itinerary.expected_arrival = null;
            const last = itinerary.legs[itinerary.legs.length - 1];
            last.to.scheduled = arrival.toISOString();
            last.to.expected = null;
          }
          await route.fulfill({ response, json: journeys });
        },
      );
      await seedRoutes(page, [R1]);
      const answer = page.waitForResponse((response) => isJourneysFrom(response.url(), STOPS.ljubljana.id));
      await openStart(page);
      const journeys = (await (await answer).json()) as Journeys;
      test.skip(journeys.itineraries.length === 0, 'no suitable departure found');
      test.skip(
        ljubljanaParts(new Date(departureOf(journeys.itineraries[0]))).day !== today,
        'the first connection departs tomorrow',
      );
      const buttons = connectionButtons(card(page, 'Ljubljana to Kranj'));
      await expect(buttons.first()).toBeVisible();
      const first = (await buttonNames(buttons))[0];
      expect(first).toMatch(new RegExp(`^\\d{2}:\\d{2} – ${shortDate(arrival)} 00:30, `, 'u'));
    });

    test('"Swap direction" turns the card for this visit only, keeping focus', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj']);
      const fromKranj = page.waitForRequest((request) => isJourneysFrom(request.url(), STOPS.kranj.id));
      await card(page, 'Ljubljana to Kranj').getByRole('button', { name: 'Swap direction', exact: true }).click();
      await expectCards(page, ['Kranj to Ljubljana']);
      await fromKranj;
      await expect(
        card(page, 'Kranj to Ljubljana').getByRole('button', {
          name: 'Swap direction',
          exact: true,
        }),
      ).toBeFocused();
      const saved = await storedRoutes(page);
      expect(saved[0]).toMatchObject({
        name: R1.name,
        from: { id: STOPS.kranj.id },
        to: { id: STOPS.ljubljana.id },
      });
      await expectNoSeriousViolations(page);

      await page.reload();
      await expectCards(page, ['Ljubljana to Kranj']);

      await card(page, 'Ljubljana to Kranj').getByRole('button', { name: 'Swap direction', exact: true }).click();
      await expectCards(page, ['Kranj to Ljubljana']);
      await navigateTo(page, 'My routes');
      await expect(page.getByRole('heading', { level: 1, name: 'My routes', exact: true })).toBeVisible();
      await navigateTo(page, 'Overview');
      await expectCards(page, ['Ljubljana to Kranj']);
    });

    test('"Swap direction" works with Space', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      const swap = card(page, 'Ljubljana to Kranj').getByRole('button', {
        name: 'Swap direction',
        exact: true,
      });
      await tabTo(page, swap);
      await page.keyboard.press('Space');
      await expectCards(page, ['Kranj to Ljubljana']);
    });

    test('a connection of a card opens the journey details with Enter', async ({ page }) => {
      await seedRoutes(page, [R1]);
      await openStart(page);
      const buttons = connectionButtons(card(page, 'Ljubljana to Kranj'));
      const hasConnections = await buttons
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasConnections, 'no suitable departure found');
      await tabTo(page, buttons.first());
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/departures\/journey\?id=.*\breturn=overview\b/u);
      await expect(
        page.getByRole('heading', {
          name: 'Journey from Ljubljana to Kranj',
          exact: true,
        }),
      ).toBeVisible();
    });

    test('"Save route" of the form, a journey and the journey details work with the keyboard', async ({ page }) => {
      await openJourneyForm(page);
      await chooseTo(page, 'Kranj');
      await tabTo(page, saveRoute(page));
      await page.keyboard.press('Space');
      await expect(statusMessage(page, SAVED)).toBeVisible();

      const findJourneys = page.getByRole('button', { name: 'Find journeys', exact: true });
      if (await findJourneys.isVisible()) await findJourneys.click();
      const items = itineraryItems(journeysList(page));
      const hasJourneys = await items
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasJourneys, 'no journey from Ljubljana to Kranj found');
      await selectJourney(items.first());
      const rowSave = items.first().getByRole('button', { name: 'Save route', exact: true });
      await tabTo(page, rowSave);
      await page.keyboard.press('Enter');
      await expect(items.first().locator('.save-route-status')).toHaveText(/\S/u);

      await detailsControl(items.first()).first().click();
      await expect(page).toHaveURL(/\/departures\/journey\b/u);
      await tabTo(page, detailsSaveRoute(page));
      await page.keyboard.press('Enter');
      await expect(
        page.getByRole('region', { name: /^Journey( from .+)?$/u }).locator('.journey-save-route .save-route-status'),
      ).toHaveText(/\S/u);
    });

    test('"Swap direction" in a card shown by "Show all my routes" turns the stored route', async ({ page }) => {
      await seedRoutes(page, [R4]);
      await openStart(page);
      await page.getByRole('button', { name: 'Show all my routes', exact: true }).click();
      await expectCards(page, ['Maribor to Ptuj']);
      await card(page, 'Maribor to Ptuj').getByRole('button', { name: 'Swap direction', exact: true }).click();
      await expectCards(page, ['Ptuj to Maribor']);
      await expect
        .poll(async () => (await storedRoutes(page))[0])
        .toMatchObject({
          name: `Ptuj${DASH}Maribor`,
          from: { id: STOPS.ptuj.id },
          to: { id: STOPS.maribor.id },
        });
    });

    test('connections reload every 30 seconds while visible, and at once when visible again', async ({ page }) => {
      await seedRoutes(page, [R1]);
      const requests = countJourneys(page, STOPS.ljubljana.id);
      await page.clock.install();
      await openStart(page);
      await expect(
        connectionsList(card(page, 'Ljubljana to Kranj')).or(
          card(page, 'Ljubljana to Kranj').getByText('No connections found.', {
            exact: true,
          }),
        ),
      ).toBeVisible();
      await expect.poll(requests).toBeGreaterThan(0);
      await page.clock.runFor(1000);
      const start = requests();

      await page.clock.runFor(25_000);
      expect(requests(), 'no reload before 30 seconds').toBe(start);
      await page.clock.runFor(6_000);
      await expect.poll(requests).toBe(start + 1);

      await setVisibility(page, true);
      await page.clock.runFor(60_000);
      expect(requests(), 'no reload while hidden').toBe(start + 1);
      await setVisibility(page, false);
      await page.clock.runFor(600);
      await expect.poll(requests).toBe(start + 2);
    });

    test('"Not updated since" appears after 2 minutes of failed reloads, with the last connections', async ({
      page,
    }) => {
      await seedRoutes(page, [R1]);
      await page.clock.install();
      await openStart(page);
      const region = card(page, 'Ljubljana to Kranj');
      const buttons = connectionButtons(region);
      const hasConnections = await buttons
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasConnections, 'no suitable departure found');
      const shown = await buttonNames(buttons);

      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        (route) =>
          route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: '{"detail":"unavailable"}',
          }),
      );
      const notice = region.getByText(/^Not updated since \d{1,2}:\d{2}/u);
      await page.clock.runFor(95_000);
      await expect(notice).toHaveCount(0);
      await page.clock.runFor(40_000);
      await expect(notice).toBeVisible();
      const announced = await notice.evaluate(
        (element) => !!element.closest('[aria-live], [role="alert"], [role="status"]'),
      );
      expect(announced, 'the notice in a route card is not a live region, a status or an alert').toBe(false);
      await expect(connectionsList(region)).toBeVisible();
      expect((await buttonNames(buttons))[0]).toBe(shown[0]);
      await expect(
        region.getByText('Connections are not available right now.', {
          exact: true,
        }),
      ).toHaveCount(0);
      await expectNoSeriousViolations(page);
    });

    test('a card says when connections are being found, unavailable or none', async ({ page }) => {
      await seedRoutes(page, [R1]);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let mode: 'hold' | 'abort' | 'empty' = 'hold';
      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        async (route) => {
          if (mode === 'hold') {
            await held;
            await route.abort().catch(() => undefined);
          } else if (mode === 'abort') {
            await route.abort();
          } else {
            await route.fulfill({
              json: {
                itineraries: [],
                earlier_cursor: null,
                later_cursor: null,
              },
            });
          }
        },
      );
      await openStart(page);
      const region = card(page, 'Ljubljana to Kranj');
      await expect(region.getByText('Finding connections…', { exact: true })).toBeVisible();
      await expectNoSeriousViolations(page);

      mode = 'abort';
      release();
      await page.reload();
      await expect(
        region.getByText('Connections are not available right now.', {
          exact: true,
        }),
      ).toBeVisible();

      mode = 'empty';
      await page.reload();
      await expect(region.getByText('No connections found.', { exact: true })).toBeVisible();
    });

    test('a connection of a favourite operator is tagged "Favourite"', async ({ page }) => {
      const journeys = await journeysBetween(page.request, STOPS.ljubljana, STOPS.kranj);
      // The card gets the test's own connections without those departing soon, which it could drop as departed.
      const upcoming = connectionsFrom(journeys.itineraries, Date.now() + DEPARTURE_MARGIN_MS);
      const shown = upcoming.slice(0, 3);
      const operator = shown.flatMap((itinerary) => rides(itinerary)).find((leg) => leg.operator)?.operator;
      test.skip(!operator, 'no suitable departure found');
      await seed(page, {
        [ROUTES_KEY]: stored([R1]),
        'hop.favouriteOperators': JSON.stringify([operator!.id]),
        'hop.favouriteOperatorNames': JSON.stringify({
          [operator!.id]: operator!.name,
        }),
      });
      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        (route) => route.fulfill({ json: { ...journeys, itineraries: upcoming } }),
      );
      await openStart(page);
      const list = connectionsList(card(page, 'Ljubljana to Kranj'));
      await expect(list).toBeVisible();
      const tagged = list.getByRole('listitem').filter({ has: page.getByText('Favourite', { exact: true }) });
      const ofOperator = shown.filter((itinerary) =>
        rides(itinerary).some((leg) => leg.operator?.id === operator!.id),
      ).length;
      await expect(tagged).toHaveCount(ofOperator);
    });

    test('the cards read the position once per visit of the Overview and never watch it', async ({ page }) => {
      await page.addInitScript(() => {
        const counts = { getCurrentPosition: 0, watchPosition: 0 };
        (window as unknown as { geolocationCalls: typeof counts }).geolocationCalls = counts;
        const geolocation = navigator.geolocation;
        const current = geolocation.getCurrentPosition.bind(geolocation);
        const watch = geolocation.watchPosition.bind(geolocation);
        geolocation.getCurrentPosition = (...args: Parameters<Geolocation['getCurrentPosition']>) => {
          counts.getCurrentPosition += 1;
          current(...args);
        };
        geolocation.watchPosition = (...args: Parameters<Geolocation['watchPosition']>) => {
          counts.watchPosition += 1;
          return watch(...args);
        };
      });
      await seedRoutes(page, [R1, R2]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
      const calls = () =>
        page.evaluate(() => (window as unknown as { geolocationCalls: Record<string, number> }).geolocationCalls);
      await page.waitForTimeout(1500);
      expect(await calls()).toEqual({
        getCurrentPosition: 1,
        watchPosition: 0,
      });

      await navigateTo(page, 'My routes');
      await expect(page.getByRole('heading', { level: 1, name: 'My routes', exact: true })).toBeVisible();
      await navigateTo(page, 'Overview');
      await expectCards(page, ['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
      await page.waitForTimeout(1500);
      expect(await calls()).toEqual({
        getCurrentPosition: 2,
        watchPosition: 0,
      });
    });

    test('a changed delay of the first connection is announced once, a new first connection is not', async ({
      page,
    }) => {
      await seedRoutes(page, [R1]);
      let phase = 0;
      /** The cut-off of the connections answered, set by the first request; ms since the epoch. */
      let cutoff: number | null = null;
      /** The first connection of phase 0, by its first ride and scheduled departure. */
      let firstKey: string | null = null;
      /** Whether the answer of phase 1 has a connection after the first one. */
      let hasNext = false;
      const keyOf = (itinerary: Itinerary) => `${rides(itinerary)[0]?.trip_id ?? ''}|${itinerary.scheduled_departure}`;
      const setDelay = (itinerary: Itinerary | undefined, minutes: number) => {
        const first = itinerary && rides(itinerary)[0];
        if (!itinerary || !first) return;
        first.delay_minutes = minutes;
        first.delay_source = first.delay_source ?? 'official';
        const expected = new Date(Date.parse(first.from.scheduled) + minutes * 60_000).toISOString();
        first.from.expected = expected;
        if (itinerary.legs[0] === first) itinerary.expected_departure = expected;
      };
      await page.route(
        (url) => isJourneysFrom(url.href, STOPS.ljubljana.id),
        async (route) => {
          // A refresh still in flight when the test ends has no page to answer.
          const response = await route.fetch().catch(() => null);
          if (!response) return;
          const journeys = (await response.json()) as Journeys;
          // No connection of the answers departs while the test runs, and the delayed one stays the first.
          cutoff ??= Date.parse(new URL(route.request().url()).searchParams.get('time')!) + DEPARTURE_MARGIN_MS;
          let itineraries = connectionsFrom(journeys.itineraries, cutoff);
          if (phase === 0) {
            firstKey = itineraries[0] ? keyOf(itineraries[0]) : null;
            setDelay(itineraries[0], 0);
          } else if (phase === 1) {
            const first = itineraries.find((itinerary) => keyOf(itinerary) === firstKey);
            hasNext = itineraries.some((itinerary) => itinerary !== first);
            if (first) {
              setDelay(first, 7);
              itineraries = keepFirst(itineraries, first);
            }
          } else {
            // The previous first connection has departed.
            itineraries = itineraries.filter((itinerary) => keyOf(itinerary) !== firstKey);
            setDelay(itineraries[0], 4);
            if (itineraries[0]) itineraries = keepFirst(itineraries, itineraries[0]);
          }
          await route.fulfill({ response, json: { ...journeys, itineraries } });
        },
      );
      await page.clock.install();
      await openStart(page);
      const region = card(page, 'Ljubljana to Kranj');
      const buttons = connectionButtons(region);
      const hasConnections = await buttons
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!hasConnections, 'no suitable departure found');
      const list = connectionsList(region);
      const ownLiveRegion = await list.evaluate(
        (element) =>
          !!element.closest('[aria-live], [role="status"], [role="log"]') ||
          !!element.querySelector('[aria-live], [role="status"], [role="log"]'),
      );
      expect(ownLiveRegion, 'the connections are no live region').toBe(false);

      const announcements = () =>
        page
          .locator('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')
          .allTextContents()
          .then((texts) => texts.join('\n'));
      const announced = new RegExp(`Ljubljana to Kranj, ${DAY}\\d{2}:\\d{2}: delay now \\+7 min\\.`, 'u');
      expect(await announcements()).not.toMatch(/delay now/u);

      phase = 1;
      await page.clock.runFor(31_000);
      // The refresh goes to the real timetable server, which answers slowly while other tests run.
      await expect.poll(announcements, { timeout: 20_000 }).toMatch(announced);
      const once = (await announcements()).match(new RegExp(announced.source, 'gu'))?.length ?? 0;
      expect(once).toBe(1);

      test.skip(!hasNext, 'only one connection');
      const delayed = await buttons.first().getAttribute('aria-label');
      phase = 2;
      await page.clock.runFor(31_000);
      await expect(buttons.first()).not.toHaveAttribute('aria-label', delayed!, { timeout: 20_000 });
      await page.clock.runFor(1000);
      expect(await announcements()).not.toMatch(/delay now \+4 min/u);
    });
  });

  test.describe('settings', () => {
    test('"Route cards on the start screen" offers four radii, 30 km by default, stored and kept', async ({ page }) => {
      await openPage(page, '/settings');
      const group = page.getByRole('group', {
        name: 'Route cards on the start screen',
        exact: true,
      });
      await expect(group).toBeVisible();
      const radios = ['Within 10 km', 'Within 30 km', 'Within 100 km', 'Nearest route only'];
      for (const name of radios) await expect(group.getByRole('radio', { name, exact: true })).toBeVisible();
      await expect(group.getByRole('radio', { name: 'Within 30 km', exact: true })).toBeChecked();
      await expectNoSeriousViolations(page);

      const values: Record<string, string> = {
        'Within 10 km': '10',
        'Within 30 km': '30',
        'Within 100 km': '100',
        'Nearest route only': 'nearest',
      };
      for (const name of ['Within 10 km', 'Within 100 km', 'Nearest route only', 'Within 30 km']) {
        await group.getByRole('radio', { name, exact: true }).check();
        await expect
          .poll(() => page.evaluate((key) => window.localStorage.getItem(key), RADIUS_KEY))
          .toBe(values[name]);
      }
      await group.getByRole('radio', { name: 'Within 100 km', exact: true }).check();
      await page.reload();
      await expect(
        page
          .getByRole('group', {
            name: 'Route cards on the start screen',
            exact: true,
          })
          .getByRole('radio', { name: 'Within 100 km', exact: true }),
      ).toBeChecked();
    });

    test('an unknown stored radius reads as "Within 30 km"', async ({ page }) => {
      await seed(page, { [RADIUS_KEY]: 'far' });
      await openPage(page, '/settings');
      await expect(
        page
          .getByRole('group', {
            name: 'Route cards on the start screen',
            exact: true,
          })
          .getByRole('radio', { name: 'Within 30 km', exact: true }),
      ).toBeChecked();
    });

    test('the radius chosen in the settings changes the cards', async ({ page }) => {
      await seedRoutes(page, [R1, R2, R3]);
      await openStart(page);
      await expectCards(page, ['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
      const group = page.getByRole('group', {
        name: 'Route cards on the start screen',
        exact: true,
      });

      for (const [radio, names] of [
        ['Within 10 km', ['Ljubljana to Kranj']],
        ['Within 100 km', ['Ljubljana to Kranj', 'Kranj to Lesce-Bled', 'Lesce-Bled to Jesenice']],
        ['Nearest route only', ['Ljubljana to Kranj']],
      ] as const) {
        await navigateTo(page, 'Settings');
        await group.getByRole('radio', { name: radio, exact: true }).check();
        await navigateTo(page, 'Overview');
        await expectCards(page, [...names]);
      }
    });
  });

  test('in Slovenian the navigation, the page and the cards are translated', async ({ page }) => {
    await seedRoutes(page, [R6]);
    await openPage(page, '/settings');
    await chooseOption(
      page,
      page.getByRole('combobox', { name: 'Language', exact: true }),
      /^(Slovenian|Slovenščina)$/,
    );
    await expect(page.locator('html')).toHaveAttribute('lang', /^sl/);
    const slovenian = { menu: 'Meni', navigation: 'Glavna navigacija' };
    const navigation = await openNavigation(page, slovenian);
    await expect(navigation.getByRole('link', { name: 'Moje poti', exact: true })).toBeVisible();
    await navigation.getByRole('link', { name: 'Moje poti', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Moje poti', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rename Commute', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Commute/u }).first()).toBeVisible();
    const rawKey = /\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+\b/u;
    expect(await page.getByRole('main').innerText()).not.toMatch(rawKey);
    await expectNoSeriousViolations(page);

    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', /^sl/);
    await expect(cardHeadings(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Moje poti', exact: true })).toBeVisible();
    const cardRegion = page.getByRole('region', {
      name: /^Ljubljana\b.*\bKranj$/u,
    });
    await expect(cardRegion).toBeVisible();
    await expect(cardRegion.getByRole('button', { name: 'Swap direction', exact: true })).toHaveCount(0);
    expect(await cardRegion.innerText()).not.toMatch(rawKey);
  });
});

test.describe('without location', () => {
  test.use({ permissions: [] });

  test('all routes are cards in their saved order and direction, whatever the radius', async ({ page }) => {
    await seedRoutes(page, [R1, R2, R3, R4], '10');
    await openStart(page);
    await expectCards(page, ['Kranj to Ljubljana', 'Kranj to Lesce-Bled', 'Lesce-Bled to Jesenice', 'Maribor to Ptuj']);
    const nearby = page.getByRole('region', { name: 'Nearby stops', exact: true });
    await expect(nearby.getByText(DENIED)).toBeVisible();
    await expect(nearby.getByRole('listitem').getByRole('link')).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await navigateTo(page, 'Departures');
    await expect(page.getByText(DENIED).first()).toBeVisible();
  });

  test('"Swap direction" turns the stored route and its name', async ({ page }) => {
    // A route with a name of its own, as R6, on stops of its own (R6's stops are those of R1).
    const named = route('r6', 'Commute', STOPS.lesce, STOPS.jesenice);
    await seedRoutes(page, [R1, named]);
    await openStart(page);
    await expectCards(page, ['Kranj to Ljubljana', 'Lesce-Bled to Jesenice']);

    await card(page, 'Kranj to Ljubljana').getByRole('button', { name: 'Swap direction', exact: true }).click();
    await expectCards(page, ['Ljubljana to Kranj', 'Lesce-Bled to Jesenice']);
    await expect
      .poll(async () => (await storedRoutes(page))[0])
      .toMatchObject({
        name: `Ljubljana${DASH}Kranj`,
        from: { id: STOPS.ljubljana.id },
        to: { id: STOPS.kranj.id },
      });

    // A name of its own stays.
    await card(page, 'Lesce-Bled to Jesenice').getByRole('button', { name: 'Swap direction', exact: true }).click();
    await expectCards(page, ['Ljubljana to Kranj', 'Jesenice to Lesce-Bled']);
    await expect
      .poll(async () => (await storedRoutes(page))[1])
      .toMatchObject({
        name: 'Commute',
        from: { id: STOPS.jesenice.id },
        to: { id: STOPS.lesce.id },
      });

    await page.reload();
    await expectCards(page, ['Ljubljana to Kranj', 'Jesenice to Lesce-Bled']);

    await navigateTo(page, 'My routes');
    const item = routeItem(page, `Ljubljana${DASH}Kranj`);
    await expect(item).toBeVisible();
    await expect(item.getByText(`Kranj${DASH}Ljubljana`, { exact: true }), 'no stops line').toHaveCount(0);
    await expect(
      routeItem(page, 'Commute').getByText(`Jesenice${DASH}Lesce-Bled`, {
        exact: true,
      }),
    ).toBeVisible();
  });

  test('only cards in the viewport load connections, and a card out of view does not reload', async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, 'the narrow project shows few cards at once');
    const routes: SavedRoute[] = farRoutes(20, 'view');
    const requested = new Map<string, number>();
    await page.route(
      (url) => new URL(url.href).pathname === JOURNEYS,
      async (route) => {
        const from = new URL(route.request().url()).searchParams.get('from_stop_id') ?? '';
        requested.set(from, (requested.get(from) ?? 0) + 1);
        await route.fulfill({
          json: { itineraries: [], earlier_cursor: null, later_cursor: null },
        });
      },
    );
    await page.clock.install();
    await seedRoutes(page, routes);
    await openStart(page);
    await expect(cardHeadings(page)).toHaveCount(20);
    const firstCard = card(page, `${routes[0].from.name} to ${routes[0].to.name}`);
    const lastCard = card(page, `${routes[19].from.name} to ${routes[19].to.name}`);
    await expect.poll(() => requested.get(routes[0].from.id) ?? 0).toBeGreaterThan(0);
    await page.clock.runFor(1000);

    for (const [i, saved] of routes.entries()) {
      const region = card(page, `${saved.from.name} to ${saved.to.name}`);
      const inView = await region.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return box.bottom > 0 && box.top < window.innerHeight;
      });
      if (inView) expect(requested.get(saved.from.id) ?? 0, `card ${i + 1} in view`).toBeGreaterThan(0);
    }
    expect(requested.get(routes[19].from.id) ?? 0, 'the last card, out of view').toBe(0);

    await lastCard.scrollIntoViewIfNeeded();
    await page.clock.runFor(1000);
    await expect.poll(() => requested.get(routes[19].from.id) ?? 0).toBeGreaterThan(0);
    expect(
      await firstCard.evaluate((element) => element.getBoundingClientRect().bottom <= 0),
      'the first card is out of view',
    ).toBe(true);

    const firstCount = requested.get(routes[0].from.id) ?? 0;
    const lastCount = requested.get(routes[19].from.id) ?? 0;
    await page.clock.runFor(31_000);
    await expect.poll(() => requested.get(routes[19].from.id) ?? 0).toBe(lastCount + 1);
    expect(requested.get(routes[0].from.id) ?? 0, 'no reload out of view').toBe(firstCount);
  });
});
