import { expect, type Page } from '@playwright/test';

import {
  addStay,
  at,
  BEFORE_TRIP,
  button,
  connection,
  dialog,
  EMPTY_JOURNEYS,
  emptyJourneys,
  example,
  expectFocusWithin,
  field,
  fillStorage,
  FULL,
  heading,
  journey,
  JOURNEYS_KEY,
  journeyItem,
  listedJourneys,
  myJourneysList,
  openAt,
  NEWER_VERSION,
  NO_ROOM,
  ride,
  seedJourneys,
  status,
  stopStay,
  stored,
  storedJourneys,
  storedRaw,
  type StoredJourney,
} from './my-journeys-support';
import {
  chooseOption,
  closeNavigation,
  expectNoSeriousViolations,
  NEAR_LJUBLJANA,
  openNavigation,
  tabTo,
  test,
} from './support';

const NAV = ['Overview', 'Departures', 'My routes', 'My journeys', 'Settings', 'About'];

async function openJourneys(page: Page): Promise<void> {
  await openAt(page, '/journeys', BEFORE_TRIP);
  await expect(heading(page, 1, 'My journeys')).toBeVisible();
}

/** Journeys covering the date range forms of item 22. */
function datedJourneys(): StoredJourney[] {
  const lj = (id: string, departure?: string) => stopStay(id, 'ljubljana', { departure });
  const kr = (id: string, arrival?: string) => stopStay(id, 'kranj', { arrival });
  return [
    // First stay's departure on 1 Dec, last stay's arrival on 3 Dec.
    journey('d1', 'Three days', [lj('a1', at('08:00')), kr('a2', at('18:00', '2026-12-03'))]),
    // Only a ride: its planned times on one day.
    journey(
      'd2',
      'One day',
      [lj('b1'), kr('b2')],
      [connection(ride('r1', 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35')))],
    ),
    // The ride departs earlier than the first stay's departure, across a month.
    journey(
      'd3',
      'Across months',
      [lj('c1', at('10:00', '2026-12-01')), kr('c2', at('11:00', '2026-12-02'))],
      [
        connection(
          ride(
            'r1',
            'e2e-trip-1',
            'LPV 2418',
            'ljubljana',
            'kranj',
            at('09:00', '2026-11-30'),
            at('09:30', '2026-11-30'),
          ),
        ),
      ],
    ),
    journey('d4', 'Undated', [lj('e1')]),
  ];
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('navigation and the empty list', () => {
  test('the main navigation links "My journeys" after "My routes" and marks it current', async ({ page }) => {
    await openAt(page, '/', BEFORE_TRIP);
    const navigation = await openNavigation(page);
    const links = NAV.map((name) => navigation.getByRole('link', { name, exact: true }));
    for (const link of links) await expect(link).toBeVisible();
    for (let i = 1; i < links.length; i += 1) {
      const follows = await links[i - 1].evaluate(
        (element, next) => !!(element.compareDocumentPosition(next!) & Node.DOCUMENT_POSITION_FOLLOWING),
        await links[i].elementHandle(),
      );
      expect(follows, `${NAV[i]} follows ${NAV[i - 1]}`).toBe(true);
    }
    const myJourneys = links[NAV.indexOf('My journeys')];
    expect(
      await myJourneys.evaluate((element) => !!element.querySelector('svg, i, img, .v-icon, [class*="icon"]')),
      'the link has an icon',
    ).toBe(true);
    await myJourneys.click();
    await expect(page).toHaveURL(/\/journeys$/u);
    await expect(page).toHaveTitle('My journeys – hop!');
    await expect(heading(page, 1, 'My journeys')).toBeVisible();
    await expectFocusWithin(page.getByRole('main'), 'focus moves to the main region');
    const current = await openNavigation(page);
    await expect(current.getByRole('link', { name: 'My journeys', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await closeNavigation(page);
  });

  test('without journeys the page says how to create one and shows no list', async ({ page }) => {
    await openJourneys(page);
    await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
    await expect(myJourneysList(page)).toHaveCount(0);
    await expectNoSeriousViolations(page);
  });
});

test.describe('creating a journey', () => {
  test('"New journey" validates the name and currency, then lists the journey first and opens it', async ({ page }) => {
    await seedJourneys(page, stored([journey('old', 'Older trip', [])]));
    await openJourneys(page);
    const opener = button(page, 'New journey');
    await opener.click();
    const form = dialog(page, 'New journey');
    await expect(form).toBeVisible();
    const name = field(form, 'Name');
    const currency = field(form, 'Currency');
    await expect(name).toBeFocused();
    await expect(currency).toHaveValue('EUR');
    await expect(button(form, 'Create')).toBeVisible();
    await expect(button(form, 'Cancel')).toBeVisible();
    await expectNoSeriousViolations(page);

    // Errors appear after a submit attempt; text is trimmed first.
    await name.fill('   ');
    await button(form, 'Create').click();
    await expect(form.getByText('This field is required.', { exact: true })).toBeVisible();
    await name.fill('a'.repeat(61));
    await expect(form.getByText('Enter at most 60 characters.', { exact: true })).toBeVisible();
    // The field takes at most three characters, so a too-short code is the invalid one a user can enter.
    await currency.fill('EU');
    await currency.press('Tab');
    await expect(form.getByText('Enter a three-letter currency code, such as EUR.', { exact: true })).toBeVisible();
    await expect(form).toBeVisible();
    expect((await storedJourneys(page))!.journeys).toHaveLength(1);

    // Keep Tab inside the dialog (item 102).
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await form.evaluate((element) => element.contains(document.activeElement)), key).toBe(true);
    }

    await name.fill('  Alps by train  ');
    await currency.fill('chf');
    await button(form, 'Create').click();
    await expect(form).toBeHidden();
    await expect(page).toHaveURL(/\/journeys\/[^/]+$/u);
    await expect(heading(page, 1, 'Alps by train')).toBeFocused();
    const value = (await storedJourneys(page))!;
    expect(value.journeys.map((j) => j.name)).toEqual(['Alps by train', 'Older trip']);
    expect(value.journeys[0]).toMatchObject({ currency: 'CHF', stays: [], startedAt: null, endedAt: null });
    expect(page.url()).toContain(`/journeys/${value.journeys[0].id}`);

    await page.goBack();
    await expect.poll(() => listedJourneys(page)).toEqual(['Alps by train', 'Older trip']);
  });

  for (const close of ['Escape', 'Cancel'] as const) {
    test(`${close} closes "New journey" without a change and returns focus`, async ({ page }) => {
      await openJourneys(page);
      await button(page, 'New journey').click();
      const form = dialog(page, 'New journey');
      await field(form, 'Name').fill('Not saved');
      if (close === 'Escape') await page.keyboard.press('Escape');
      else await button(form, 'Cancel').click();
      await expect(form).toBeHidden();
      await expect(button(page, 'New journey')).toBeFocused();
      expect((await storedJourneys(page))?.journeys ?? []).toEqual([]);
      await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
    });
  }

  test('with 20 journeys "New journey" says the list is full and changes nothing', async ({ page }) => {
    await seedJourneys(page, stored(emptyJourneys(20)));
    await openJourneys(page);
    const before = await storedRaw(page);
    await button(page, 'New journey').click();
    await expect(status(page, FULL)).toBeVisible();
    await expect(dialog(page, 'New journey')).toHaveCount(0);
    await expect(myJourneysList(page).getByRole('listitem')).toHaveCount(20);
    expect(await storedRaw(page)).toBe(before);
  });
});

test.describe('the list', () => {
  test('each journey is an item with its name as a link, dates, stays and state', async ({ page }) => {
    const ended = journey('ended', 'Last summer', [stopStay('z1', 'kranj')], [], {
      startedAt: at('08:00', '2026-11-01'),
      endedAt: at('20:00', '2026-11-01'),
      reportOpened: true,
    });
    const value = example();
    value.journeys.push(...datedJourneys(), ended);
    value.activeJourneyId = 'j1';
    value.journeys[0].startedAt = at('07:00');
    await seedJourneys(page, value);
    await openJourneys(page);

    const list = myJourneysList(page);
    await expect(list.getByRole('listitem')).toHaveCount(6);
    expect(await listedJourneys(page)).toEqual([
      'Ljubljana – Bled',
      'Three days',
      'One day',
      'Across months',
      'Undated',
      'Last summer',
    ]);
    const first = journeyItem(page, 'Ljubljana – Bled');
    await expect(first.getByRole('link', { name: 'Ljubljana – Bled', exact: true })).toHaveAttribute(
      'href',
      /\/journeys\/j1$/u,
    );
    // Dates: from the first stay's departure (1 Dec) to the last stay's arrival (2 Dec). formatRange spaces the
    // dash by the ICU version (thin spaces in current Chromium).
    await expect(first).toContainText(/1\s?–\s?2 Dec 2026/u);
    await expect(first).toContainText('4 stays');
    await expect(first).toContainText('Active');
    await expect(first).not.toContainText('Ended');

    await expect(journeyItem(page, 'Three days')).toContainText(/1\s?–\s?3 Dec 2026/u);
    await expect(journeyItem(page, 'Three days')).toContainText('2 stays');
    await expect(journeyItem(page, 'One day')).toContainText('1 Dec 2026');
    await expect(journeyItem(page, 'One day')).not.toContainText(/–\s?\d+ Dec/u);
    // One connection shows its times; its two ends are not counted as stays.
    await expect(journeyItem(page, 'One day')).toContainText('08:05 – 08:35');
    await expect(journeyItem(page, 'One day')).not.toContainText('stays');
    await expect(journeyItem(page, 'Across months')).toContainText(/30 Nov\s–\s2 Dec 2026/u);
    await expect(journeyItem(page, 'Undated')).toContainText('No dates yet');
    await expect(journeyItem(page, 'Undated')).toContainText('1 stay');
    await expect(journeyItem(page, 'Last summer')).toContainText('Ended');
    await expect(journeyItem(page, 'Last summer')).not.toContainText('Active');
    for (const name of await listedJourneys(page)) {
      const item = journeyItem(page, name);
      await expect(button(item, `Rename ${name}`)).toHaveText('Rename');
      await expect(button(item, `Delete ${name}`)).toHaveText('Delete');
    }
    await expectNoSeriousViolations(page);

    await first.getByRole('link', { name: 'Ljubljana – Bled', exact: true }).click();
    await expect(page).toHaveURL(/\/journeys\/j1$/u);
    await expect(heading(page, 1, 'Ljubljana – Bled')).toBeVisible();
  });

  test('"Rename" edits the name and currency and returns focus to its button', async ({ page }) => {
    await seedJourneys(page, example());
    await openJourneys(page);
    const rename = button(page, 'Rename Ljubljana – Bled');
    await rename.click();
    const form = dialog(page, 'Edit journey');
    await expect(form).toBeVisible();
    await expect(field(form, 'Name')).toHaveValue('Ljubljana – Bled');
    await expect(field(form, 'Currency')).toHaveValue('EUR');
    await expectNoSeriousViolations(page);
    await field(form, 'Name').fill('');
    await button(form, 'Save').click();
    await expect(form.getByText('This field is required.', { exact: true })).toBeVisible();
    await field(form, 'Name').fill(' Lakes ');
    await field(form, 'Currency').fill('gbp');
    await button(form, 'Save').click();
    await expect(form).toBeHidden();
    await expect(button(page, 'Rename Lakes')).toBeFocused();
    expect((await storedJourneys(page))!.journeys[0]).toMatchObject({ id: 'j1', name: 'Lakes', currency: 'GBP' });

    await button(page, 'Rename Lakes').click();
    await field(form, 'Name').fill('Not kept');
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    await expect(button(page, 'Rename Lakes')).toBeFocused();
    expect((await storedJourneys(page))!.journeys[0].name).toBe('Lakes');
  });

  test('"Delete" asks first and moves focus to the next, the previous journey, then the heading', async ({ page }) => {
    await seedJourneys(page, stored(emptyJourneys(3)));
    await openJourneys(page);
    const confirm = dialog(page, 'Delete journey?');

    await button(page, 'Delete Journey 2').click();
    await expect(
      confirm.getByText('Delete Journey 2? Its stays, sections and rides are removed from this device.', {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoSeriousViolations(page);
    await button(confirm, 'No').click();
    await expect(confirm).toBeHidden();
    await expect(button(page, 'Delete Journey 2')).toBeFocused();
    expect(await listedJourneys(page)).toEqual(['Journey 1', 'Journey 2', 'Journey 3']);

    await button(page, 'Delete Journey 2').click();
    await button(confirm, 'Yes').click();
    await expect.poll(() => listedJourneys(page)).toEqual(['Journey 1', 'Journey 3']);
    await expect(button(page, 'Rename Journey 3')).toBeFocused();

    await button(page, 'Delete Journey 3').click();
    await button(confirm, 'Yes').click();
    await expect(button(page, 'Rename Journey 1')).toBeFocused();

    await button(page, 'Delete Journey 1').click();
    await button(confirm, 'Yes').click();
    await expect(heading(page, 1, 'My journeys')).toBeFocused();
    await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
    expect((await storedJourneys(page))!.journeys).toEqual([]);
  });

  test('deleting the active journey ends it without opening the report', async ({ page }) => {
    const value = example();
    value.activeJourneyId = 'j1';
    value.journeys[0].startedAt = at('07:00');
    value.journeys.push(journey('j2', 'Other', []));
    await seedJourneys(page, value);
    await openJourneys(page);
    await button(page, 'Delete Ljubljana – Bled').click();
    await button(dialog(page, 'Delete journey?'), 'Yes').click();
    await expect.poll(() => listedJourneys(page)).toEqual(['Other']);
    await expect(page).toHaveURL(/\/journeys$/u);
    expect((await storedJourneys(page))!.activeJourneyId).toBeNull();
  });

  test('an unknown journey id says the journey is not on this device', async ({ page }) => {
    await openAt(page, '/journeys/nope', BEFORE_TRIP);
    await expect(heading(page, 1, 'Journey not found')).toBeVisible();
    await expect(page.getByText('This journey is not on this device.', { exact: true })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'My journeys', exact: true }).click();
    await expect(page).toHaveURL(/\/journeys$/u);
    await expectNoSeriousViolations(page);
  });

  test('the list and its dialogs work with the keyboard alone', async ({ page }) => {
    await seedJourneys(page, stored(emptyJourneys(2)));
    await openJourneys(page);
    await tabTo(page, button(page, 'New journey'));
    await page.keyboard.press('Enter');
    const form = dialog(page, 'New journey');
    await expect(form).toBeVisible();
    await page.keyboard.type('Keyboard trip');
    await tabTo(page, button(form, 'Create'), 10);
    await page.keyboard.press('Enter');
    await expect(heading(page, 1, 'Keyboard trip')).toBeFocused();
    await page.goBack();
    await expect.poll(() => listedJourneys(page)).toEqual(['Keyboard trip', 'Journey 1', 'Journey 2']);

    await tabTo(page, button(page, 'Rename Journey 1'));
    await page.keyboard.press('Enter');
    const edit = dialog(page, 'Edit journey');
    await expect(field(edit, 'Name')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Renamed');
    await tabTo(page, button(edit, 'Save'), 10);
    await page.keyboard.press('Enter');
    await expect(edit).toBeHidden();
    await expect(button(page, 'Rename Renamed')).toBeFocused();

    await tabTo(page, button(page, 'Delete Renamed'), 5);
    await page.keyboard.press('Enter');
    const confirm = dialog(page, 'Delete journey?');
    await tabTo(page, button(confirm, 'Yes'), 5);
    await page.keyboard.press('Enter');
    await expect(button(page, 'Rename Journey 2')).toBeFocused();
  });
});

test.describe('the stored value', () => {
  test('malformed entries are dropped by the rules of item 15 and the valid ones kept', async ({ page }) => {
    const lj = stopStay('s1', 'ljubljana');
    const kr = stopStay('s2', 'kranj');
    const raw = {
      version: 1,
      activeJourneyId: 'ended',
      journeys: [
        journey('ok', 'Kept', [lj, kr]),
        { ...journey('', 'No id', [lj]) },
        { ...journey('noname', '', [lj]) },
        journey('ok', 'Duplicate id', [lj]),
        { ...journey('cur', 'Bad currency', [lj]), currency: 'euro' },
        // A stay without coordinates is dropped: "1 stay".
        journey('stays', 'Stay rules', [lj, { ...kr, lat: 'north' } as unknown as typeof kr]),
        journey('ended', 'Ended one', [lj], [], { startedAt: at('08:00'), endedAt: at('09:00') }),
        ...emptyJourneys(17, 'f'),
      ],
    };
    await seedJourneys(page, JSON.stringify(raw));
    await openJourneys(page);
    // Kept, Bad currency, Stay rules, Ended one and 17 more: the 21st valid journey is dropped (rule h).
    await expect(myJourneysList(page).getByRole('listitem')).toHaveCount(20);
    const names = await listedJourneys(page);
    expect(names.slice(0, 4)).toEqual(['Kept', 'Bad currency', 'Stay rules', 'Ended one']);
    expect(names).not.toContain('No id');
    expect(names).not.toContain('Duplicate id');
    expect(names).not.toContain('Journey 17');
    await expect(journeyItem(page, 'Stay rules')).toContainText('1 stay');
    // An ended journey is never active (rule i).
    await expect(myJourneysList(page)).not.toContainText('Active');

    // Rule b: the currency reads as EUR once the journey is opened for editing.
    await button(page, 'Rename Bad currency').click();
    await expect(field(dialog(page, 'Edit journey'), 'Currency')).toHaveValue('EUR');
  });

  for (const [label, raw] of [
    ['unparseable JSON', '{"version": 1, "journeys": ['],
    ['a value that is not an object', '[1, 2]'],
    ['a version that is not a number', '{"version": "1", "activeJourneyId": null, "journeys": []}'],
  ] as const) {
    test(`${label} reads as no journeys`, async ({ page }) => {
      await seedJourneys(page, raw);
      await openJourneys(page);
      await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
    });
  }

  test('journeys of a newer version are listed but cannot be changed, and the value stays as it was', async ({
    page,
  }) => {
    const value = example();
    value.version = 2;
    await seedJourneys(page, value);
    await openJourneys(page);
    await expect(page.getByText(NEWER_VERSION, { exact: true })).toBeVisible();
    await expect(myJourneysList(page).getByRole('listitem')).toHaveCount(1);
    await expect(button(page, 'New journey')).toBeDisabled();
    await expect(button(page, 'Rename Ljubljana – Bled')).toBeDisabled();
    await expect(button(page, 'Delete Ljubljana – Bled')).toBeDisabled();
    await expectNoSeriousViolations(page);

    await page.getByRole('link', { name: 'Ljubljana – Bled', exact: true }).click();
    await expect(heading(page, 1, 'Ljubljana – Bled')).toBeVisible();
    await expect(page.getByText(NEWER_VERSION, { exact: true })).toBeVisible();
    for (const name of ['Edit journey', 'Delete journey', 'Start journey', 'Edit Kranj', 'Skip Kranj']) {
      await expect(button(page, name)).toBeDisabled();
    }
    await expect(page.getByRole('combobox', { name: 'Add a stay', exact: true })).toBeDisabled();
    expect(JSON.parse((await storedRaw(page))!)).toEqual(value);
  });

  test('a reload keeps what the app stored since the page was seeded', async ({ page }) => {
    await seedJourneys(page, example());
    await openJourneys(page);
    await button(page, 'Delete Ljubljana – Bled').click();
    await button(dialog(page, 'Delete journey?'), 'Yes').click();
    await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(EMPTY_JOURNEYS, { exact: true })).toBeVisible();
  });

  test('a journey created in one tab is listed in another without a reload, and changes of both are kept', async ({
    page,
    context,
  }) => {
    await seedJourneys(page, stored([journey('base', 'Base', [])]));
    await openJourneys(page);
    const other = await context.newPage();
    await other.goto('/journeys');
    await expect.poll(() => listedJourneys(other)).toEqual(['Base']);

    await button(page, 'New journey').click();
    await field(dialog(page, 'New journey'), 'Name').fill('From tab 1');
    await button(dialog(page, 'New journey'), 'Create').click();
    await expect(heading(page, 1, 'From tab 1')).toBeVisible();
    await expect.poll(() => listedJourneys(other)).toEqual(['From tab 1', 'Base']);

    // A rename in tab 2, then a change in tab 1: the rename survives.
    await button(other, 'Rename Base').click();
    await field(dialog(other, 'Edit journey'), 'Name').fill('Renamed in tab 2');
    await button(dialog(other, 'Edit journey'), 'Save').click();
    await expect(button(other, 'Rename Renamed in tab 2')).toBeVisible();
    await button(page, 'Edit journey').click();
    await field(dialog(page, 'Edit journey'), 'Name').fill('Changed in tab 1');
    await button(dialog(page, 'Edit journey'), 'Save').click();
    await expect(heading(page, 1, 'Changed in tab 1')).toBeVisible();
    await expect
      .poll(async () => (await storedJourneys(page))!.journeys.map((j) => j.name))
      .toEqual(['Changed in tab 1', 'Renamed in tab 2']);
    await expect.poll(() => listedJourneys(other)).toEqual(['Changed in tab 1', 'Renamed in tab 2']);
  });

  test('a write the device has no room for keeps the stored journey and says so', async ({ page }) => {
    await seedJourneys(page, stored([journey('room', 'No room', [stopStay('s1', 'ljubljana')])]));
    await openAt(page, '/journeys/room', BEFORE_TRIP);
    await expect(heading(page, 1, 'No room')).toBeVisible();
    const before = await storedRaw(page);
    await fillStorage(page, 40);
    await addStay(page, '46.1, 14.2', /^Place at 46\.1000, 14\.2000, Map point$/u);
    await expect(status(page, NO_ROOM)).toBeVisible();
    expect(await storedRaw(page)).toBe(before);
    await page.evaluate(() => window.localStorage.removeItem('e2e.filler'));
    await page.reload();
    await expect(heading(page, 1, 'No room')).toBeVisible();
    await expect(page.getByRole('group', { name: /^Stay \d+: / })).toHaveCount(1);
    expect(JSON.parse((await storedRaw(page))!).journeys[0].stays).toHaveLength(1);
  });
});

test.describe('in Slovenian', () => {
  test('the navigation, the page heading, "New journey" and the report title are translated', async ({ page }) => {
    await seedJourneys(page, example());
    await openAt(page, '/settings', BEFORE_TRIP);
    await chooseOption(
      page,
      page.getByRole('combobox', { name: 'Language', exact: true }),
      /^(Slovenian|Slovenščina)$/,
    );
    await expect(page.locator('html')).toHaveAttribute('lang', /^sl/);
    const slovenian = { menu: 'Meni', navigation: 'Glavna navigacija' };
    const navigation = await openNavigation(page, slovenian);
    await navigation.getByRole('link', { name: 'Moja potovanja', exact: true }).click();
    await expect(heading(page, 1, 'Moja potovanja')).toBeVisible();
    await expect(button(page, 'Novo potovanje')).toBeVisible();
    const rawKey = /\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+\b/u;
    expect(await page.getByRole('main').innerText()).not.toMatch(rawKey);
    await expectNoSeriousViolations(page);

    await page.goto('/journeys/j1/report');
    await expect(heading(page, 1, 'Poročilo: Ljubljana – Bled')).toBeVisible();
    // The key of the stored value is unchanged by the language.
    expect(await page.evaluate((key) => window.localStorage.getItem(key) !== null, JOURNEYS_KEY)).toBe(true);
  });
});
