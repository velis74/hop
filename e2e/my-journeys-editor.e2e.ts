import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

import {
  addStay,
  addStayField,
  alternative,
  at,
  BEFORE_TRIP,
  button,
  connection,
  dialog,
  example,
  expectFocusWithin,
  expectStays,
  field,
  fullText,
  heading,
  inLiveRegion,
  journey,
  openAt,
  pointStay,
  precedes,
  region,
  ride,
  routeList,
  sectionGroup,
  seedJourneys,
  setTimeOf,
  status,
  stayGroup,
  stopOption,
  stopStay,
  stored,
  storedJourney,
  storedRides,
  type StoredJourney,
  type StoredJourneys,
  timeOf,
  walkLeg,
} from './my-journeys-support';
import {
  chooseExperience,
  chooseOption,
  escapeRegExp,
  expectNoSeriousViolations,
  NEAR_LJUBLJANA,
  settleAnimations,
  tabTo,
  test,
} from './support';

const MAP_TEXT = 'Map of the journey Ljubljana – Bled. The list of stays and sections is the text version of this map.';
const LEGEND = [
  'Stay',
  'Alternative stay',
  'Rail',
  'Bus',
  'Tram',
  'Other ride',
  'Walk or hike',
  'Other transport',
  'Missing transport',
  'Alternative route',
];
const NO_ALTERNATIVES = 'No alternative routes. Skip a stay or add a stay to an alternative route.';
/** An optional day before a time of the fixture days: "Tue 1 Dec ". */
const DAY = '(?:[A-Z][a-z]{2} \\d{1,2} [A-Z][a-z]{2} )?';

async function openJourney(page: Page, value: StoredJourneys, id: string, name: string): Promise<void> {
  await seedJourneys(page, value);
  await openAt(page, `/journeys/${id}`, BEFORE_TRIP);
  await expect(heading(page, 1, name)).toBeVisible();
}

async function openExample(page: Page): Promise<void> {
  await openJourney(page, example(), 'j1', 'Ljubljana – Bled');
}

/** The mean relative lightness (0–1) of the map picture, from a screenshot of its canvas. */
async function mapLuminance(page: Page): Promise<number> {
  const png = (await page.locator('.journey-map-canvas canvas').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let sum = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      sum += 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
    }
    return sum / (pixels.length / 4) / 255;
  }, png);
}

function journeyMap(page: Page): Locator {
  return region(page, 'Journey map');
}

/** Ljubljana and Lesce-Bled, without transport. */
function twoStays(id = 'jt', name = 'Two stays'): StoredJourneys {
  return stored([journey(id, name, [stopStay('s1', 'ljubljana'), stopStay('s2', 'lesce')])]);
}

function alternativeGroup(page: Page, name: string): Locator {
  return page.getByRole('group', { name, exact: true });
}

/**
 * Asserts that the visible headings start at level 1 and never skip a level going down, with the levels of item 54: an
 * alternative's stays are level 4 and its sections level 5, and its route starts with a section, so a section heading
 * may follow the alternative's level 3 heading directly.
 */
async function expectJourneyHeadingsInOrder(page: Page): Promise<void> {
  const headings = await page.locator('h1, h2, h3, h4, h5, h6, [role="heading"]').evaluateAll((elements) =>
    elements
      .filter((element) => element.checkVisibility() && !element.closest('[aria-hidden="true"]'))
      .map((element) => {
        const section = element.closest('section[aria-labelledby]');
        const label = section && document.getElementById(section.getAttribute('aria-labelledby')!);
        return {
          level: Number(element.getAttribute('aria-level') ?? element.tagName.slice(1)),
          inAlternatives: label?.textContent?.trim() === 'Alternative routes',
        };
      }),
  );
  const levels = headings.map((heading) => heading.level);
  expect(levels[0]).toBe(1);
  for (let i = 1; i < headings.length; i += 1) {
    const { level, inAlternatives } = headings[i];
    const previous = levels[i - 1];
    const highest = inAlternatives && level === 5 && previous >= 3 ? 5 : previous + 1;
    expect(level, `heading ${i + 1} of ${levels.join(', ')}`).toBeLessThanOrEqual(highest);
  }
}

/**
 * As `expectNoSeriousViolations`, but stay markers that overlap only other stay markers pass "target-size": stays a few
 * kilometres apart share pixels when the view fits a long journey, and the list is the equivalent control of every
 * marker (item 107, the "Equivalent" exception of WCAG 2.5.8). The markers' own 24 × 24 px are checked by the map test.
 */
async function expectNoSeriousViolationsBesideMarkers(page: Page): Promise<void> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const marker = (target: unknown) => /^button\[data-stay-marker=/u.test(String(target));
  const serious = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => {
      const nodes = violation.nodes.filter(
        (node) =>
          violation.id !== 'target-size' ||
          !marker(node.target.join(' ')) ||
          ![...node.any, ...node.all, ...node.none].every(
            (check) =>
              (check.relatedNodes?.length ?? 0) > 0 &&
              check.relatedNodes!.every((related) => marker(related.target.join(' '))),
          ),
      );
      return { violation, nodes };
    })
    .filter(({ nodes }) => nodes.length > 0)
    .map(
      ({ violation, nodes }) =>
        `${violation.id}: ${violation.help} [${nodes.map((n) => n.target.join(' ')).join(', ')}]`,
    );
  expect(serious).toEqual([]);
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('layout', () => {
  test('the page has the title, heading, buttons, map with its text version, legend and status area', async ({
    page,
  }) => {
    await openExample(page);
    await expect(page).toHaveTitle('Ljubljana – Bled – hop!');
    for (const name of ['Edit journey', 'Delete journey', 'Start journey'])
      await expect(button(page, name)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Report', exact: true })).toHaveAttribute(
      'href',
      /\/journeys\/j1\/report$/u,
    );
    const statusArea = page.getByRole('main').getByRole('status');
    expect(await statusArea.count(), 'the page has its status message area').toBeGreaterThanOrEqual(1);
    expect(await precedes(page.getByRole('link', { name: 'Report', exact: true }), statusArea.first())).toBe(true);
    const map = journeyMap(page);
    await expect(map).toBeVisible();
    expect(await fullText(map)).toContain(MAP_TEXT);
    const legend = page.getByRole('list', { name: 'Map legend', exact: true });
    await expect(legend.getByRole('listitem')).toHaveCount(LEGEND.length);
    expect((await legend.getByRole('listitem').allInnerTexts()).map((text) => text.trim())).toEqual(LEGEND);
    await expect(routeList(page)).toBeVisible();
    await expectJourneyHeadingsInOrder(page);
    await expectNoSeriousViolations(page);
  });

  test('the map and its legend follow the theme, also while the page is open', async ({ page }) => {
    const styleRequest = () =>
      page.waitForRequest((request) => request.url() === 'https://tiles.openfreemap.org/styles/liberty');
    const casing = page.locator('.journey-map-legend-line line').first();
    await page.emulateMedia({ colorScheme: 'light' });
    const lightTiles = styleRequest();
    await openExample(page);
    await lightTiles;
    await expect(casing).toHaveAttribute('stroke', '#ffffff');
    await expect.poll(() => mapLuminance(page), { timeout: 15_000 }).toBeGreaterThan(0.6);

    // The dark theme loads the same style again and turns its colours dark.
    const darkTiles = styleRequest();
    await page.emulateMedia({ colorScheme: 'dark' });
    await darkTiles;
    await expect(casing).toHaveAttribute('stroke', '#000000');
    await expect.poll(() => mapLuminance(page), { timeout: 15_000 }).toBeLessThan(0.25);
    await expectNoSeriousViolations(page);
  });

  test('wide screens put the list left of a sticky map; narrow screens the map above the list', async ({
    page,
    isMobile,
  }) => {
    await openExample(page);
    const map = journeyMap(page);
    const list = routeList(page);
    const mapBox = (await map.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    if (isMobile) {
      expect(mapBox.y + mapBox.height, 'the map is above the list').toBeLessThanOrEqual(listBox.y + 1);
      const viewport = page.viewportSize()!;
      expect(mapBox.height).toBeLessThanOrEqual(viewport.height * 0.5 + 1);
    } else {
      expect(listBox.x + listBox.width, 'the list is left of the map').toBeLessThanOrEqual(mapBox.x + 1);
      const sticky = await map.evaluate((element) => {
        for (let node: Element | null = element; node; node = node.parentElement) {
          if (getComputedStyle(node).position === 'sticky') return true;
        }
        return false;
      });
      expect(sticky, 'the map is sticky').toBe(true);
    }
  });

  // The one scenario of items 29a and 36 that uses the map (item 107).
  test('markers, alternative lines and map clicks open popups; "Show in the list" moves to the list', async ({
    page,
  }) => {
    const main = example().journeys[0];
    main.alternatives = [alternative('a2', 's1', 's2', [pointStay('p1', 'Medvode', 46.1414, 14.4114)])];
    const stays = Array.from({ length: 30 }, (_, i) => pointStay(`p${i}`, `Point ${i + 1}`, 46 + i * 0.01, 14.5));
    const value = stored([main, twoStays().journeys[0], journey('full', 'Full', stays)]);
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    const map = journeyMap(page);
    const marker = button(map, 'Stay 2: Kranj');
    await expect(marker).toBeVisible();
    const box = (await marker.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    for (let n = 1; n <= 4; n += 1) {
      await expect(map.getByRole('button', { name: new RegExp(`^Stay ${n}: `, 'u') })).toHaveCount(1);
    }
    const medvode = button(map, 'Via Medvode: Medvode');
    await expect(medvode).toBeVisible();

    // A main stay marker: the buttons of the stay in the list.
    await marker.click();
    const popup = dialog(page, 'Kranj');
    await expect(popup).toBeVisible();
    for (const name of ['Edit Kranj', 'Move up Kranj', 'Move down Kranj', 'Remove Kranj', 'Skip Kranj']) {
      await expect(button(popup, name)).toBeVisible();
    }
    await expectFocusWithin(popup, 'focus moves to the popup');
    await expectNoSeriousViolations(page);
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(marker).toBeFocused();

    await marker.press('Enter');
    await button(popup, 'Close').click();
    await expect(popup).toBeHidden();
    await expect(marker).toBeFocused();

    await marker.click();
    await button(popup, 'Show in the list').click();
    await expect(heading(page, 2, '2. Kranj')).toBeFocused();

    // An alternative stay marker: the buttons of the alternative stay.
    await medvode.click();
    const alternativeStayPopup = dialog(page, 'Medvode');
    await expect(button(alternativeStayPopup, 'Edit Medvode')).toBeVisible();
    await expect(button(alternativeStayPopup, 'Remove Medvode')).toBeVisible();
    await button(alternativeStayPopup, 'Close').click();

    // The alternative's line, half way between Ljubljana and Medvode: "Apply", "Remove" and "Show in the list".
    const from = (await button(map, 'Stay 1: Ljubljana').boundingBox())!;
    const via = (await medvode.boundingBox())!;
    await page.mouse.click(
      (from.x + from.width / 2 + via.x + via.width / 2) / 2,
      (from.y + from.height / 2 + via.y + via.height / 2) / 2,
    );
    const linePopup = dialog(page, 'Via Medvode');
    await expect(linePopup).toBeVisible();
    for (const name of ['Apply Via Medvode', 'Remove Via Medvode', 'Show in the list']) {
      await expect(button(linePopup, name)).toBeVisible();
    }
    await expectNoSeriousViolations(page);
    await button(linePopup, 'Show in the list').click();
    await expect(heading(page, 3, 'Via Medvode')).toBeFocused();

    // A click elsewhere on the map: "Add a stay here".
    await page.goto('/journeys/jt');
    await expect(heading(page, 1, 'Two stays')).toBeVisible();
    // The map takes clicks once it shows the stays, as a user sees it.
    await expect(button(map, 'Stay 1: Ljubljana')).toBeVisible();
    // Focus back on the map scrolls it fully into view, so each click measures the map anew.
    const clickMap = async () => {
      const area = (await map.boundingBox())!;
      await page.mouse.click(area.x + area.width * 0.25, area.y + area.height * 0.75);
    };

    await clickMap();
    const addPopup = dialog(page, 'Add a stay here');
    await expect(addPopup).toBeVisible();
    for (const name of ['Add as stay', 'Add as alternative', 'Cancel']) {
      await expect(button(addPopup, name)).toBeVisible();
    }
    await expect(button(addPopup, 'Add as stay')).toBeFocused();
    expect(await fullText(map)).toContain('Choose how to add this place, or press Escape.');
    await expectNoSeriousViolations(page);
    await page.keyboard.press('Escape');
    await expect(addPopup).toBeHidden();
    await expectFocusWithin(map, 'focus returns to the map');
    expect(await fullText(map)).not.toContain('Choose how to add this place, or press Escape.');

    await clickMap();
    await button(addPopup, 'Cancel').click();
    await expect(addPopup).toBeHidden();
    expect((await storedJourney(page, 'jt'))!.stays).toHaveLength(2);

    await clickMap();
    await button(addPopup, 'Add as stay').click();
    await expect(status(page, /^.+ added as stay \d\.$/u)).toBeVisible();
    expect((await storedJourney(page, 'jt'))!.stays).toHaveLength(3);

    // With 30 stays the popup offers only Cancel.
    await page.goto('/journeys/full');
    await expect(heading(page, 1, 'Full')).toBeVisible();
    await expect(button(map, 'Stay 1: Point 1')).toBeVisible();
    const full = (await map.boundingBox())!;
    await page.mouse.click(full.x + full.width * 0.15, full.y + full.height / 3);
    await expect(addPopup).toContainText('A journey holds at most 30 stays.');
    await expect(button(addPopup, 'Cancel')).toBeVisible();
    await expect(button(addPopup, 'Add as stay')).toHaveCount(0);
    await expect(button(addPopup, 'Add as alternative')).toHaveCount(0);
  });
});

test.describe('adding stays', () => {
  test('"Add a stay" offers places by name, kind and area, typed coordinates, and says when none match', async ({
    page,
  }) => {
    await openJourney(page, twoStays(), 'jt', 'Two stays');
    const input = addStayField(page);
    await expect(input).toHaveAccessibleDescription(/Type at least two letters of a place name, or coordinates\./u);
    await input.fill('Bled');
    await expect(page.getByRole('option', { name: 'Bled, Town or place', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: stopOption('Bled') }).first()).toBeVisible();
    await expectNoSeriousViolations(page);

    await input.fill('Zzqxw');
    await expect(page.getByText('No places found.', { exact: true })).toBeVisible();

    for (const typed of ['46.1, 14.2', '46,1; 14,2']) {
      await input.fill(typed);
      const options = page.getByRole('option');
      await expect(options).toHaveCount(1);
      await expect(options).toHaveAccessibleName('Place at 46.1000, 14.2000, Map point');
    }
    await input.fill('91, 14');
    await expect(page.getByRole('option', { name: /Map point$/u })).toHaveCount(0);
  });

  test('a chosen place is added at the best fit, the field empties and keeps focus', async ({ page }) => {
    await openJourney(page, twoStays(), 'jt', 'Two stays');
    const addTo = page.getByRole('radiogroup', { name: 'Add to', exact: true });
    await expect(addTo.getByRole('radio', { name: 'Main route', exact: true })).toBeChecked();
    await expect(addTo.getByRole('radio', { name: 'New alternative route', exact: true })).not.toBeChecked();
    const position = page.getByRole('combobox', { name: 'Position', exact: true });
    await expect(position).toBeVisible();

    await addStay(page, 'Kranj', stopOption('Kranj'));
    await expect(status(page, 'Kranj added as stay 2.')).toBeVisible();
    await expect(addStayField(page)).toBeFocused();
    await expect(addStayField(page)).toHaveValue('');
    await expectStays(page, ['Ljubljana', 'Kranj', 'Lesce-Bled']);
    // A stop stay shows no nearest stop.
    await expect(stayGroup(page, 2, 'Kranj')).not.toContainText('Nearest stop');

    await addStay(page, 'München Hbf', stopOption('München Hbf'));
    await expect(status(page, 'München Hbf added as stay 4.')).toBeVisible();
    await expectStays(page, ['Ljubljana', 'Kranj', 'Lesce-Bled', 'München Hbf']);

    // "Position" lists the fixed positions and one per stay of the main route.
    await chooseOption(page, position, /^At the start$/u);
    await addStay(page, 'Lesce-Bled', stopOption('Lesce-Bled'));
    await expect(status(page, 'Lesce-Bled added as stay 1.')).toBeVisible();
    await chooseOption(page, position, /^After Kranj$/u);
    await chooseOption(page, position, /^Best fit along the route$/u);
  });

  test('a town or place gets the nearest stop, or says there is none', async ({ page }) => {
    await openJourney(page, twoStays(), 'jt', 'Two stays');
    await addStay(page, 'Bled', /^Bled, Town or place$/u);
    await expect(status(page, /^Bled added as stay \d\.$/u)).toBeVisible();
    const bled = page.getByRole('group', { name: /^Stay \d: Bled$/u });
    await expect(bled.getByText(/^Nearest stop: .+/u)).toBeVisible();
    const stay = (await storedJourney(page, 'jt'))!.stays.find((candidate) => candidate.name === 'Bled')!;
    expect(stay.kind).toBe('place');
    expect(stay.stop).not.toBeNull();

    // A point in the Adriatic Sea: no stop within 5 km.
    await addStay(page, '43.5, 13.5', /^Place at 43\.5000, 13\.5000, Map point$/u);
    const sea = page.getByRole('group', { name: /^Stay \d: Place at 43\.5000, 13\.5000$/u });
    await expect(sea.getByText('No stop near this place.', { exact: true })).toBeVisible();
    expect((await storedJourney(page, 'jt'))!.stays.find((s) => s.kind === 'point')!.stop).toBeNull();
  });

  test('"New alternative route" makes an alternative between the stays around it, or adds to the main route', async ({
    page,
  }) => {
    await openJourney(page, twoStays(), 'jt', 'Two stays');
    const addTo = page.getByRole('radiogroup', { name: 'Add to', exact: true });
    await addTo.getByRole('radio', { name: 'New alternative route', exact: true }).press('Space');
    await chooseOption(page, page.getByRole('combobox', { name: 'Position', exact: true }), /^After Ljubljana$/u);
    await addStay(page, 'Kranj', stopOption('Kranj'));
    await expect(status(page, 'Kranj added as an alternative: Via Kranj.')).toBeVisible();
    await expectStays(page, ['Ljubljana', 'Lesce-Bled']);
    const via = alternativeGroup(page, 'Via Kranj');
    await expect(heading(via, 3, 'Via Kranj')).toBeVisible();
    await expect(via.getByText('Leaves Ljubljana, rejoins at Lesce-Bled.', { exact: true })).toBeVisible();
    await expect(heading(via, 4, 'Kranj')).toBeVisible();
    await expect(heading(via, 5, 'Ljubljana to Kranj')).toBeVisible();
    await expect(heading(via, 5, 'Kranj to Lesce-Bled')).toBeVisible();
    await expect(addTo.getByRole('radio', { name: 'Via Kranj', exact: true })).toBeVisible();

    // Into the existing alternative: "Position" offers its from stay and its own stays.
    await addTo.getByRole('radio', { name: 'Via Kranj', exact: true }).press('Space');
    const position = page.getByRole('combobox', { name: 'Position', exact: true });
    await chooseOption(page, position, /^After Kranj$/u);
    // Outside the region's map data: the stay is named by its coordinates.
    await addStay(page, '45, 13', /^Place at 45\.0000, 13\.0000, Map point$/u);
    await expect(
      status(page, 'Place at 45.0000, 13.0000 added as an alternative: Via Kranj and Place at 45.0000, 13.0000.'),
    ).toBeVisible();

    // At the start there is no stay before it: the stay joins the main route.
    await addTo.getByRole('radio', { name: 'New alternative route', exact: true }).press('Space');
    await chooseOption(page, position, /^At the start$/u);
    await addStay(page, 'Bled', /^Bled, Town or place$/u);
    await expect(status(page, 'Bled added as stay 1: an alternative needs a stay before and after it.')).toBeVisible();
    await expectStays(page, ['Bled', 'Ljubljana', 'Lesce-Bled']);
  });

  test('a stay added to an alternative splits its section and moves its connection to Unclassified', async ({
    page,
  }) => {
    const value = stored([
      journey('ja', 'Alternative', [stopStay('s1', 'ljubljana'), stopStay('s2', 'lesce')], [], {
        alternatives: [
          alternative(
            'a1',
            's1',
            's2',
            [stopStay('k', 'kranj')],
            [connection(ride('r1', 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35')))],
          ),
        ],
      }),
    ]);
    await openJourney(page, value, 'ja', 'Alternative');
    await page
      .getByRole('radiogroup', { name: 'Add to', exact: true })
      .getByRole('radio', { name: 'Via Kranj', exact: true })
      .press('Space');
    await chooseOption(page, page.getByRole('combobox', { name: 'Position', exact: true }), /^After Ljubljana$/u);
    await addStay(page, '45, 13', /^Place at 45\.0000, 13\.0000, Map point$/u);
    const message = status(page, /^Place at 45\.0000, 13\.0000 added as an alternative: /u);
    await expect(message).toBeVisible();
    await expect(message).toContainText('1 connection moved to Unclassified connections.');
    await expect(heading(page, 2, 'Unclassified connections')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Classify Ljubljana – Kranj, /u })).toBeVisible();
    const saved = (await storedJourney(page, 'ja'))!;
    expect(saved.alternatives[0].stays.map((stay) => stay.name)).toEqual(['Place at 45.0000, 13.0000', 'Kranj']);
    expect(saved.alternatives[0].sections.map((section) => section.transport)).toEqual([null, null, null]);
    expect(saved.unclassified).toHaveLength(1);
  });

  test('with 30 stays the field is disabled and says why', async ({ page }) => {
    const stays = Array.from({ length: 30 }, (_, i) => pointStay(`p${i}`, `Point ${i + 1}`, 46 + i * 0.01, 14.5));
    await openJourney(page, stored([journey('full', 'Full', stays)]), 'full', 'Full');
    await expect(addStayField(page)).toBeDisabled();
    await expect(addStayField(page)).toHaveAccessibleDescription(/A journey holds at most 30 stays\./u);
  });
});

test.describe('stays and sections', () => {
  test('the list alternates stays and sections with their headings, times, nights and sights', async ({ page }) => {
    await openExample(page);
    const list = routeList(page);
    await expect(list.getByRole('group', { name: /^Stay \d+: / })).toHaveCount(4);
    await expect(list.getByRole('group', { name: /^Section \d+: / })).toHaveCount(3);
    const order = [
      stayGroup(page, 1, 'Ljubljana'),
      sectionGroup(page, 1, 'Ljubljana', 'Kranj'),
      stayGroup(page, 2, 'Kranj'),
      sectionGroup(page, 2, 'Kranj', 'Lesce-Bled'),
      stayGroup(page, 3, 'Lesce-Bled'),
      sectionGroup(page, 3, 'Lesce-Bled', 'Bled'),
      stayGroup(page, 4, 'Bled'),
    ];
    for (let i = 1; i < order.length; i += 1)
      expect(await precedes(order[i - 1], order[i]), `item ${i + 1}`).toBe(true);
    await expect(heading(order[0], 2, '1. Ljubljana')).toBeVisible();
    await expect(heading(order[1], 3, 'Ljubljana to Kranj')).toBeVisible();

    const first = order[0];
    await expect(first).toContainText(new RegExp(`Departs ${DAY}08:00`, 'u'));
    await expect(first).not.toContainText('Arrives');
    const kranj = order[2];
    await expect(kranj).toContainText('Arrives Tue 1 Dec 08:40');
    await expect(kranj).toContainText('Departs Wed 2 Dec 09:00');
    await expect(kranj).toContainText('1 night');
    await expect(kranj).toContainText('Old town');
    await expect(order[4]).not.toContainText('nights');
    const last = order[6];
    await expect(last).toContainText('Arrives Wed 2 Dec 11:00');
    await expect(last).not.toContainText('Departs');
    await expect(last).toContainText('Lake');
    await expect(last).toContainText('Nearest stop: Bled');

    for (const [i, name] of ['Ljubljana', 'Kranj', 'Lesce-Bled', 'Bled'].entries()) {
      const group = stayGroup(page, i + 1, name);
      for (const action of ['Edit', 'Move up', 'Move down', 'Remove', 'Skip']) {
        await expect(button(group, `${action} ${name}`)).toHaveText(action);
      }
    }
    await expect(button(page, 'Move up Ljubljana')).toBeDisabled();
    await expect(button(page, 'Skip Ljubljana')).toBeDisabled();
    await expect(button(page, 'Move down Bled')).toBeDisabled();
    await expect(button(page, 'Skip Bled')).toBeDisabled();
    await expect(button(page, 'Move down Kranj')).toBeEnabled();
    await expect(button(page, 'Skip Kranj')).toBeEnabled();
  });

  test('"Edit" changes a stay with its zone times, nights and sights, and validates them', async ({ page }) => {
    const value = stored([
      journey('je', 'Edit stays', [
        stopStay('s1', 'ljubljana', { departure: at('08:00') }),
        stopStay('s2', 'kranj', { arrival: at('10:00'), departure: at('12:00', '2026-12-03') }),
        stopStay('s3', 'lesce', { arrival: at('14:00', '2026-12-03') }),
      ]),
    ]);
    await openJourney(page, value, 'je', 'Edit stays');

    await button(page, 'Edit Ljubljana').press('Enter');
    const form = dialog(page, 'Edit stay');
    await expect(field(form, 'Name')).toBeFocused();
    await expect(timeOf(form, 'Arrival')).toHaveCount(0);
    await expect(timeOf(form, 'Departure')).toBeVisible();
    await button(form, 'Cancel').press('Enter');
    await expect(button(page, 'Edit Ljubljana')).toBeFocused();

    await button(page, 'Edit Lesce-Bled').press('Enter');
    await expect(timeOf(form, 'Departure')).toHaveCount(0);
    await expect(timeOf(form, 'Arrival')).toBeVisible();
    await expect(field(form, 'Name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();

    await button(page, 'Edit Kranj').press('Enter');
    await expect(timeOf(form, 'Arrival')).toHaveValue(/^10:00/u);
    await expect(timeOf(form, 'Departure')).toHaveValue(/^12:00/u);
    await expectNoSeriousViolations(page);
    // Both dates set and "Nights" untouched: the nights between them (1 → 3 Dec).
    await setTimeOf(form, 'Departure', '11:00');
    await expect(field(form, 'Nights')).toHaveValue('2');

    await field(form, 'Name').fill('');
    await field(form, 'Nights').fill('366');
    await field(form, 'Sights').fill('x'.repeat(2001));
    await button(form, 'Save').press('Enter');
    await expect(form.getByText('This field is required.', { exact: true })).toBeVisible();
    await expect(form.getByText('Enter a whole number from 0 to 365.', { exact: true })).toBeVisible();
    await expect(form.getByText('Enter at most 2000 characters.', { exact: true })).toBeVisible();
    await field(form, 'Name').fill('a'.repeat(81));
    await expect(form.getByText('Enter at most 80 characters.', { exact: true })).toBeVisible();
    await expect(form).toBeVisible();

    await field(form, 'Name').fill(' Kranj centre ');
    await field(form, 'Nights').fill('2');
    await field(form, 'Sights').fill('Castle\nOld town');
    await button(form, 'Save').press('Enter');
    await expect(form).toBeHidden();
    await expect(button(page, 'Edit Kranj centre')).toBeFocused();
    const kranj = (await storedJourney(page, 'je'))!.stays[1];
    expect(kranj).toMatchObject({ name: 'Kranj centre', nights: 2, sights: 'Castle\nOld town' });
    expect(kranj.departure).toMatch(/\+01:00$/u);
    expect(Date.parse(kranj.departure!)).toBe(Date.parse(at('11:00', '2026-12-03')));
    await expect(stayGroup(page, 2, 'Kranj centre')).toContainText('2 nights');
  });

  test('"Departure" before "Arrival" is an error on "Departure"', async ({ page }) => {
    const value = stored([
      journey('je', 'Same day', [
        stopStay('s1', 'ljubljana'),
        stopStay('s2', 'kranj', { arrival: at('10:00'), departure: at('12:00') }),
        stopStay('s3', 'lesce'),
      ]),
    ]);
    await openJourney(page, value, 'je', 'Same day');
    await button(page, 'Edit Kranj').press('Enter');
    const form = dialog(page, 'Edit stay');
    await setTimeOf(form, 'Departure', '09:00');
    await button(form, 'Save').press('Enter');
    await expect(form.getByText('Departure must be after arrival.', { exact: true })).toBeVisible();
    await expect(form).toBeVisible();
    await button(form, 'Cancel').press('Enter');
    expect((await storedJourney(page, 'je'))!.stays[1].departure).toBe(at('12:00'));
  });

  test('"Move up" and "Move down" reorder stays, keep focus and report what moved out', async ({ page }) => {
    await openExample(page);
    await button(page, 'Move down Kranj').press('Enter');
    await expectStays(page, ['Ljubljana', 'Lesce-Bled', 'Kranj', 'Bled']);
    const message = status(page, /^Kranj is now stay 3\./u);
    await expect(message).toBeVisible();
    await expect(message).toContainText('1 connection moved to Unclassified connections.');
    await expect(message).toContainText('Walk / other transport of Lesce-Bled to Bled removed.');
    await expect(button(page, 'Move down Kranj')).toBeFocused();
    const unclassified = heading(page, 2, 'Unclassified connections');
    await expect(unclassified).toBeVisible();
    await expect(page.getByRole('button', { name: /^Classify Ljubljana – Kranj, /u })).toBeVisible();
    // The section whose stays are still consecutive keeps nothing it did not have; the rest warn.
    await expect(sectionGroup(page, 1, 'Ljubljana', 'Lesce-Bled')).toContainText(
      'Missing transport from Ljubljana to Lesce-Bled',
    );

    // Moving to the last place disables "Move down": focus goes to "Move up".
    await button(page, 'Move down Kranj').press('Enter');
    await expectStays(page, ['Ljubljana', 'Lesce-Bled', 'Bled', 'Kranj']);
    await expect(button(page, 'Move down Kranj')).toBeDisabled();
    await expect(button(page, 'Move up Kranj')).toBeFocused();
    await expect(status(page, /^Kranj is now stay 4\./u)).toBeVisible();
    // Last now: its stored departure is kept, not shown.
    const kranj = (await storedJourney(page, 'j1'))!.stays.find((stay) => stay.id === 's2')!;
    expect(Date.parse(kranj.departure!)).toBe(Date.parse('2026-12-02T09:00:00+01:00'));
    await button(page, 'Edit Kranj').press('Enter');
    const edit = dialog(page, 'Edit stay');
    await expect(timeOf(edit, 'Arrival')).toHaveValue(/^08:40/u);
    await expect(timeOf(edit, 'Departure')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(edit).toBeHidden();

    // Lesce-Bled before Ljubljana: the alternative from Ljubljana to Lesce-Bled no longer fits.
    await button(page, 'Move up Lesce-Bled').press('Enter');
    await expectStays(page, ['Lesce-Bled', 'Ljubljana', 'Bled', 'Kranj']);
    await expect(button(page, 'Move up Lesce-Bled')).toBeDisabled();
    await expect(button(page, 'Move down Lesce-Bled')).toBeFocused();
    // With Kranj moved out from between them the alternative is named "Other way …".
    await expect(status(page, /^Lesce-Bled is now stay 1\./u)).toContainText(
      'Alternative Other way from Ljubljana to Lesce-Bled removed.',
    );
    await expect(page.getByText(NO_ALTERNATIVES, { exact: true })).toBeVisible();
  });

  test('"Remove" asks first and moves focus to the next stay, the previous one, then "Add a stay"', async ({
    page,
  }) => {
    const value = stored([
      journey('jr', 'Removals', [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj'), stopStay('s3', 'lesce')]),
    ]);
    await openJourney(page, value, 'jr', 'Removals');
    const confirm = dialog(page, 'Remove stay?');
    await button(page, 'Remove Kranj').press('Enter');
    await expect(confirm.getByText('Remove Kranj from the journey?', { exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);
    await button(confirm, 'No').press('Enter');
    await expect(button(page, 'Remove Kranj')).toBeFocused();
    await expectStays(page, ['Ljubljana', 'Kranj', 'Lesce-Bled']);

    await button(page, 'Remove Kranj').press('Enter');
    await button(confirm, 'Yes').press('Enter');
    await expectStays(page, ['Ljubljana', 'Lesce-Bled']);
    await expect(button(page, 'Edit Lesce-Bled')).toBeFocused();

    await button(page, 'Remove Lesce-Bled').press('Enter');
    await button(confirm, 'Yes').press('Enter');
    await expect(button(page, 'Edit Ljubljana')).toBeFocused();

    await button(page, 'Remove Ljubljana').press('Enter');
    await button(confirm, 'Yes').press('Enter');
    await expect(addStayField(page)).toBeFocused();
    expect((await storedJourney(page, 'jr'))!.stays).toEqual([]);
  });
});

test.describe('section transport', () => {
  test('a connection lists its rides and walks with times, platform, transfers and plan button', async ({ page }) => {
    const value = example();
    const x1 = value.journeys[0].sections[0].transport!;
    if (x1.kind === 'connection') {
      const r = storedRides(x1)[0];
      r.operator = { id: '1161', name: 'SŽ - Potniški promet, d.o.o.', url: 'https://potniski.sz.si/' };
    }
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    const section = sectionGroup(page, 1, 'Ljubljana', 'Kranj');
    await expect(section).toContainText(new RegExp(`${DAY}08:05 – ${DAY}08:35`, 'u'));
    await expect(section).toContainText('No transfers');
    const legs = section.getByRole('list', { name: 'Rides of Ljubljana to Kranj', exact: true });
    await expect(legs.getByRole('listitem')).toHaveCount(2);
    await expect(legs).toContainText('Walk 40 m, 1 min');
    await expect(legs).toContainText('Train LPV 2418 to Jesenice');
    await expect(legs).toContainText(new RegExp(`${DAY}08:05 Ljubljana – ${DAY}08:35 Kranj`, 'u'));
    await expect(legs).toContainText('Platform 2');
    await expect(legs).toContainText('SŽ - Potniški promet, d.o.o.');
    await expect(button(legs, 'Plan and realisation of Train LPV 2418')).toHaveText('Plan and realisation');
    // The operator's web page is the ticket link.
    const ticket = legs.getByRole('link', { name: 'Buy ticket', exact: true });
    await expect(ticket).toHaveAttribute('href', 'https://potniski.sz.si/');
    await expect(ticket).toHaveAttribute('target', '_blank');
    await expect(
      section.getByRole('button', { name: 'Change transport of Ljubljana to Kranj', exact: true }),
    ).toBeVisible();
    await expect(
      section.getByRole('button', { name: 'Remove transport of Ljubljana to Kranj', exact: true }),
    ).toBeVisible();

    // The unclassified ride has neither a ticket link nor an operator.
    await expect(page.getByRole('link', { name: 'Buy ticket', exact: true })).toHaveCount(1);
  });

  test('a section without transport warns and offers to find one or to mark it as walk or other transport', async ({
    page,
  }) => {
    await openExample(page);
    const section = sectionGroup(page, 2, 'Kranj', 'Lesce-Bled');
    await expect(section).toContainText('Missing transport from Kranj to Lesce-Bled');
    await expect(button(section, 'Find a connection from Kranj to Lesce-Bled')).toHaveText('Find a connection');
    const mark = button(section, 'Mark as walk / hike / other transport from Kranj to Lesce-Bled');
    await expect(mark).toHaveText('Mark as walk / hike / other transport');
    // Missing transport is not a line-up problem.
    await expect(region(page, 'Line-up problems')).toHaveCount(0);

    await mark.press('Enter');
    const form = dialog(page, 'Transport from Kranj to Lesce-Bled');
    const kind = form.getByRole('radiogroup', { name: 'Kind', exact: true });
    await expect(kind.getByRole('radio', { name: 'Walk', exact: true })).toBeChecked();
    await expect(kind.getByRole('radio', { name: 'Hike', exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);

    await kind.getByRole('radio', { name: 'Other transport', exact: true }).press('Space');
    await button(form, 'Save').press('Enter');
    await expect(form.getByText('This field is required.').first()).toBeVisible();
    await expect(form).toBeVisible();
    await field(form, 'Description').fill('x'.repeat(201));
    await expect(form.getByText('Enter at most 200 characters.', { exact: true })).toBeVisible();

    await kind.getByRole('radio', { name: 'Hike', exact: true }).press('Space');
    await field(form, 'Description').fill('Over the hill');
    await button(form, 'Save').press('Enter');
    await expect(form).toBeHidden();
    await expect(mark).toHaveCount(0);
    await expect(section).toContainText('Hike');
    await expect(section).not.toContainText('Missing transport');
    expect((await storedJourney(page, 'j1'))!.sections[1].transport).toMatchObject({
      kind: 'hike',
      description: 'Over the hill',
    });
  });

  test('other transport shows its description and times; "Remove transport" asks and warns again', async ({ page }) => {
    const value = example();
    value.journeys[0].sections[2].transport = {
      kind: 'other',
      description: 'Car share',
      departure: at('11:00', '2026-12-02'),
      arrival: at('11:20', '2026-12-02'),
    };
    value.journeys[0].stays[3].arrival = at('11:30', '2026-12-02');
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    const section = sectionGroup(page, 3, 'Lesce-Bled', 'Bled');
    await expect(section).toContainText('Other transport: Car share');
    await expect(section).toContainText('11:00');
    await expect(section).toContainText('11:20');

    const change = button(section, 'Change transport of Lesce-Bled to Bled');
    await change.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Find a connection', exact: true })).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Mark as walk / hike / other transport', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(change).toBeFocused();

    await button(section, 'Remove transport of Lesce-Bled to Bled').press('Enter');
    const confirm = dialog(page, 'Remove transport?');
    await expect(confirm).toBeVisible();
    await button(confirm, 'Yes').press('Enter');
    await expect(section).toContainText('Missing transport from Lesce-Bled to Bled');
    expect((await storedJourney(page, 'j1'))!.sections[2].transport).toBeNull();
  });

  test('"Find a connection" is disabled when the to stay has no stop to plan to', async ({ page }) => {
    const value = stored([
      journey('jp', 'Point', [stopStay('s1', 'ljubljana'), pointStay('s2', 'Meadow', 43.5, 13.5)]),
    ]);
    await openJourney(page, value, 'jp', 'Point');
    const find = button(page, 'Find a connection from Ljubljana to Meadow');
    await expect(find).toBeDisabled();
    await expect(find).toHaveAccessibleDescription('No stop near Meadow to plan to.');
  });

  test('"Plan and realisation" edits plan times, prices and flags and validates them', async ({ page }) => {
    await openExample(page);
    const opener = button(page, 'Plan and realisation of Train LPV 2418');
    await opener.press('Enter');
    const form = dialog(page, 'Train LPV 2418, Ljubljana – Kranj');
    await expect(form).toBeVisible();
    await expect(timeOf(form, 'Planned departure')).toHaveValue(/^08:05/u);
    await expect(timeOf(form, 'Planned arrival')).toHaveValue(/^08:35/u);
    for (const name of ['Used', 'I have a ticket']) {
      await expect(form.getByRole('checkbox', { name, exact: true })).not.toBeChecked();
    }
    // Item 10 stores the ride as paid.
    await expect(form.getByRole('checkbox', { name: 'Paid', exact: true })).toBeChecked();
    await expect(field(form, 'Planned price')).toHaveValue(/^4[.,]20$/u);
    await expect(form).toContainText('EUR');
    await expect(timeOf(form, 'Actual departure')).toBeVisible();
    await expect(timeOf(form, 'Actual arrival')).toBeVisible();
    await expectNoSeriousViolations(page);

    await field(form, 'Price paid').fill('1.234');
    await field(form, 'Planned price').fill('-1');
    await setTimeOf(form, 'Planned arrival', '08:00');
    await button(form, 'Save').press('Enter');
    await expect(form.getByText('Enter an amount of 0 or more with at most two decimals.').first()).toBeVisible();
    await expect(form.getByText('Arrival must be after departure.', { exact: true })).toBeVisible();
    await expect(form).toBeVisible();

    await setTimeOf(form, 'Planned arrival', '08:40');
    await field(form, 'Planned price').fill('5,5');
    await field(form, 'Price paid').fill('5');
    for (const name of ['Used', 'I have a ticket']) {
      const box = form.getByRole('checkbox', { name, exact: true });
      await box.press('Space');
      await expect(box).toBeChecked();
    }
    await button(form, 'Save').press('Enter');
    await expect(form).toBeHidden();
    await expect(opener).toBeFocused();
    const saved = storedRides((await storedJourney(page, 'j1'))!.sections[0].transport)[0];
    expect(Date.parse(saved.plan.arrival!)).toBe(Date.parse(at('08:40')));
    expect(saved.plan.price).toMatch(/^5\.50?$/u);
    expect(saved.realisation.pricePaid).toMatch(/^5(\.0{1,2})?$/u);
    expect(saved.realisation).toMatchObject({
      used: true,
      usedByUser: true,
      paid: true,
      hasTicket: true,
      departureByUser: false,
      arrivalByUser: false,
    });
  });
});

test.describe('alternatives', () => {
  test('alternatives are named by what they skip or go via', async ({ page }) => {
    const main = [
      stopStay('s1', 'ljubljana'),
      stopStay('s2', 'kranj'),
      stopStay('s3', 'lesce'),
      stopStay('s4', 'bled'),
      stopStay('s5', 'munchen'),
    ];
    const value = stored([
      journey('jn', 'Names', main, [], {
        alternatives: [
          alternative('a1', 's1', 's3'),
          alternative('a2', 's1', 's4'),
          alternative('a3', 's1', 's5'),
          alternative('a4', 's2', 's3'),
          alternative('a5', 's1', 's3', [pointStay('p1', 'Škofja Loka', 46.1655, 14.3064)]),
          alternative('a6', 's1', 's2', [
            pointStay('p2', 'Medvode', 46.1414, 14.4114),
            pointStay('p3', 'Smlednik', 46.1636, 14.4097),
          ]),
        ],
      }),
    ]);
    await openJourney(page, value, 'jn', 'Names');
    await expect(heading(page, 2, 'Alternative routes')).toBeVisible();
    for (const name of [
      'Skip Kranj',
      'Skip Kranj and Lesce-Bled',
      'Skip Kranj, Lesce-Bled and Bled',
      'Other way from Kranj to Lesce-Bled',
      'Via Škofja Loka',
      'Via Medvode and Smlednik',
    ]) {
      const group = alternativeGroup(page, name);
      await expect(heading(group, 3, name)).toBeVisible();
      await expect(button(group, `Apply ${name}`)).toHaveText('Apply');
      await expect(button(group, `Remove ${name}`)).toHaveText('Remove');
    }
    await expect(
      alternativeGroup(page, 'Skip Kranj').getByText('Leaves Ljubljana, rejoins at Lesce-Bled.'),
    ).toBeVisible();
    const via = alternativeGroup(page, 'Via Medvode and Smlednik');
    await expect(heading(via, 4, 'Medvode')).toBeVisible();
    await expect(button(via, 'Edit Medvode')).toBeVisible();
    await expect(button(via, 'Remove Medvode')).toBeVisible();
    await expect(button(via, 'Move up Medvode')).toHaveCount(0);
    await expect(heading(via, 5, 'Ljubljana to Medvode')).toBeVisible();
    await expect(via).toContainText('Missing transport from Medvode to Smlednik');
    await expectJourneyHeadingsInOrder(page);
    await expectNoSeriousViolationsBesideMarkers(page);
  });

  test('"Skip" adds an alternative once, and "Apply" swaps it with the main route', async ({ page }) => {
    await openExample(page);
    await button(page, 'Skip Kranj').press('Enter');
    await expect(status(page, 'This alternative already exists.')).toBeVisible();

    await button(page, 'Skip Lesce-Bled').press('Enter');
    await expect(status(page, 'Alternative Skip Lesce-Bled added.')).toBeVisible();
    const skip = alternativeGroup(page, 'Skip Lesce-Bled');
    await expect(skip.getByText('Leaves Kranj, rejoins at Bled.', { exact: true })).toBeVisible();
    await expect(skip).toContainText('Missing transport from Kranj to Bled');

    await button(page, 'Apply Skip Kranj').press('Enter');
    await expect(status(page, /^Skip Kranj applied\./u)).toBeVisible();
    await expectStays(page, ['Ljubljana', 'Lesce-Bled', 'Bled']);
    await expect(heading(page, 2, '2. Lesce-Bled')).toBeFocused();
    await expect(sectionGroup(page, 1, 'Ljubljana', 'Lesce-Bled')).toContainText('Other transport: Car share');
    const via = alternativeGroup(page, 'Via Kranj');
    await expect(via.getByText('Leaves Ljubljana, rejoins at Lesce-Bled.', { exact: true })).toBeVisible();
    await expect(via.getByRole('list', { name: 'Rides of Ljubljana to Kranj', exact: true })).toContainText(
      'Train LPV 2418 to Jesenice',
    );
    // "Skip Lesce-Bled" left from Kranj, which is no longer a main stay.
    await expect(alternativeGroup(page, 'Skip Lesce-Bled')).toHaveCount(0);
    await expect(status(page, /^Skip Kranj applied\./u)).toContainText('Alternative Skip Lesce-Bled removed.');

    await button(page, 'Apply Via Kranj').press('Enter');
    await expectStays(page, ['Ljubljana', 'Kranj', 'Lesce-Bled', 'Bled']);
    await expect(alternativeGroup(page, 'Skip Kranj')).toBeVisible();
  });

  test('"Remove" of an alternative asks and moves focus to the next, the previous, then the heading', async ({
    page,
  }) => {
    const value = example();
    value.journeys[0].alternatives.push(
      alternative('a2', 's2', 's4'),
      alternative('a3', 's1', 's2', [pointStay('p1', 'Medvode', 46.1414, 14.4114)]),
    );
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    const confirm = dialog(page, 'Remove alternative?');
    await button(page, 'Remove Skip Lesce-Bled').press('Enter');
    await expect(
      confirm.getByText('Remove Skip Lesce-Bled? Its stays and sections are removed.', { exact: true }),
    ).toBeVisible();
    await button(confirm, 'Yes').press('Enter');
    await expect(button(page, 'Apply Via Medvode')).toBeFocused();
    await button(page, 'Remove Via Medvode').press('Enter');
    await button(confirm, 'Yes').press('Enter');
    await expect(button(page, 'Apply Skip Kranj')).toBeFocused();
    await button(page, 'Remove Skip Kranj').press('Enter');
    await button(confirm, 'Yes').press('Enter');
    await expect(heading(page, 2, 'Alternative routes')).toBeFocused();
    await expect(page.getByText(NO_ALTERNATIVES, { exact: true })).toBeVisible();
  });

  test("removing an alternative's last own stay leaves one section and renames it", async ({ page }) => {
    const value = example();
    value.journeys[0].alternatives = [
      alternative(
        'a3',
        's1',
        's2',
        [pointStay('p1', 'Medvode', 46.1414, 14.4114)],
        [
          connection(
            ride('r7', 'e2e-trip-7', 'A6335', 'ljubljanaAp', 'kranj', at('08:10'), at('08:50'), { mode: 'bus' }),
          ),
        ],
      ),
    ];
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    await button(alternativeGroup(page, 'Via Medvode'), 'Remove Medvode').press('Enter');
    await button(dialog(page, 'Remove stay?'), 'Yes').press('Enter');
    const renamed = alternativeGroup(page, 'Other way from Ljubljana to Kranj');
    await expect(renamed).toContainText('Missing transport from Ljubljana to Kranj');
    await expect(status(page, /1 connection moved to Unclassified connections\./u)).toBeVisible();
  });

  test('with 10 alternatives no further alternative is made', async ({ page }) => {
    const value = example();
    value.journeys[0].alternatives = Array.from({ length: 10 }, (_, i) =>
      alternative(`a${i}`, 's1', 's2', [pointStay(`p${i}`, `Village ${i + 1}`, 46.1 + i * 0.01, 14.4)]),
    );
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    await button(page, 'Skip Kranj').press('Enter');
    await expect(status(page, 'A journey holds at most 10 alternative routes.')).toBeVisible();
    await page
      .getByRole('radiogroup', { name: 'Add to', exact: true })
      .getByRole('radio', { name: 'New alternative route', exact: true })
      .press('Space');
    await chooseOption(page, page.getByRole('combobox', { name: 'Position', exact: true }), /^After Kranj$/u);
    await addStay(page, '45, 13', /^Place at 45\.0000, 13\.0000, Map point$/u);
    await expect(status(page, 'A journey holds at most 10 alternative routes.')).toBeVisible();
    expect((await storedJourney(page, 'j1'))!.alternatives).toHaveLength(10);
  });
});

test.describe('unclassified connections and the stored value', () => {
  test('unclassified connections are listed with Classify and Remove, and the section goes with the last one', async ({
    page,
  }) => {
    await openExample(page);
    await expect(heading(page, 2, 'Unclassified connections')).toBeVisible();
    const classify = page.getByRole('button', { name: /^Classify Lesce-Bled – Bled, (Wed 2 Dec )?10:30$/u });
    await expect(classify).toBeVisible();
    // The connection's summary, and the same times on the line of its one ride (item 48).
    const unclassified = page.getByRole('list', { name: 'Unclassified connections', exact: true });
    await expect(unclassified.getByText(new RegExp(`^${DAY}10:30 Lesce-Bled – ${DAY}10:42 Bled$`, 'u'))).toHaveCount(2);
    await expect(page.getByText('Bus 400 to Bled', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Remove Lesce-Bled – Bled, / }).press('Enter');
    const confirm = dialog(page, 'Remove connection?');
    await expect(confirm).toBeVisible();
    await button(confirm, 'Yes').press('Enter');
    await expect(heading(page, 2, 'Unclassified connections')).toHaveCount(0);
    expect((await storedJourney(page, 'j1'))!.unclassified).toEqual([]);
  });

  test('sections, transports, alternatives and connections that break the rules of item 15 are dropped', async ({
    page,
  }) => {
    const base = example().journeys[0];
    const r = storedRides(base.sections[0].transport)[0];
    const without = <T extends object>(value: T, key: keyof T): Partial<T> => {
      const copy: Partial<T> = structuredClone(value);
      delete copy[key];
      return copy;
    };
    const withoutTrip = without(r, 'tripId');
    const fromWithoutPlatform = without(r.from, 'platform');
    const realisationWithoutMissed = without(r.realisation, 'missed');
    const raw = {
      ...base,
      id: 'jx',
      name: 'Rules',
      stays: [...base.stays, { ...base.stays[1] }],
      sections: [
        { id: 'x1', fromStayId: 's1', toStayId: 's2', transport: { kind: 'connection', legs: [withoutTrip] } },
        // A section of a pair that is not consecutive.
        { id: 'x5', fromStayId: 's1', toStayId: 's3', transport: { kind: 'walk', description: null } },
        { id: 'x2', fromStayId: 's2', toStayId: 's3', transport: { kind: 'teleport' } },
        {
          id: 'x3',
          fromStayId: 's3',
          toStayId: 's4',
          transport: {
            kind: 'connection',
            legs: [{ ...r, id: 'r3', from: fromWithoutPlatform, realisation: realisationWithoutMissed }],
          },
        },
      ],
      alternatives: [
        { ...base.alternatives[0] },
        alternative('b1', 'nope', 's3'),
        alternative('b2', 's3', 's1'),
        { ...alternative('b3', 's2', 's4'), sections: [] },
      ],
      unclassified: [
        ...Array.from({ length: 21 }, (_, i) => ({ id: `u${i}`, legs: [{ ...r, id: `ru${i}` }] })),
        { id: 'ux', legs: [withoutTrip] },
      ],
    };
    await openJourney(page, stored([raw as unknown as StoredJourney]), 'jx', 'Rules');
    // The repeated stay id is dropped (rule g).
    await expectStays(page, ['Ljubljana', 'Kranj', 'Lesce-Bled', 'Bled']);
    // A ride without a trip id drops its connection (rule f); a malformed transport reads as none (rule d).
    await expect(sectionGroup(page, 1, 'Ljubljana', 'Kranj')).toContainText(
      'Missing transport from Ljubljana to Kranj',
    );
    await expect(sectionGroup(page, 2, 'Kranj', 'Lesce-Bled')).toContainText(
      'Missing transport from Kranj to Lesce-Bled',
    );
    // A missing platform reads as none; a missing flag as false.
    const third = sectionGroup(page, 3, 'Lesce-Bled', 'Bled');
    await expect(third.getByRole('list', { name: 'Rides of Lesce-Bled to Bled', exact: true })).toBeVisible();
    await expect(third).not.toContainText('Platform');
    // Only the valid alternative stays (rule e).
    await expect(page.getByRole('button', { name: /^Apply / })).toHaveCount(1);
    await expect(alternativeGroup(page, 'Skip Kranj')).toBeVisible();
    // At most 20 unclassified connections (rule h).
    await expect(page.getByRole('button', { name: /^Classify / })).toHaveCount(20);
  });
});

test.describe('line-up check', () => {
  test('gaps, overlaps and late arrivals are noted in their section and counted at the top', async ({ page }) => {
    const value = stored([
      journey(
        'jl',
        'Line-up',
        [
          stopStay('s1', 'ljubljana', { departure: at('08:00') }),
          stopStay('s2', 'kranj', { arrival: at('08:40'), departure: at('09:00') }),
          stopStay('s3', 'lesce', { arrival: at('10:00'), departure: at('10:20') }),
          stopStay('s4', 'bled', { arrival: at('11:00') }),
        ],
        [
          connection(ride('r1', 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35'))),
          connection(ride('r2', 'e2e-trip-2', 'LPV 2420', 'ljubljana', 'lesce', at('08:30'), at('10:30'))),
          null,
        ],
        {
          alternatives: [
            alternative(
              'a1',
              's1',
              's3',
              [],
              [connection(ride('r9', 'e2e-trip-9', 'LPV 2422', 'kranj', 'lesce', at('09:10'), at('09:40')))],
            ),
          ],
        },
      ),
    ]);
    await openJourney(page, value, 'jl', 'Line-up');
    const problems = region(page, 'Line-up problems');
    await expect(problems).toContainText('This journey does not line up: 3 problems.');
    expect(await inLiveRegion(problems), 'the region is not a live region').toBe(false);
    const section = sectionGroup(page, 2, 'Kranj', 'Lesce-Bled');
    const notes = section.getByRole('note');
    await expect(notes).toHaveCount(3);
    await expect(notes.filter({ hasText: 'Gap: the transport starts at Ljubljana, not at Kranj.' })).toHaveCount(1);
    await expect(
      notes.filter({
        hasText: new RegExp(
          `^Overlap: departs at ${DAY}08:30, before the transport from Ljubljana arrives at ${DAY}08:35\\.$`,
          'u',
        ),
      }),
    ).toHaveCount(1);
    await expect(
      notes.filter({
        hasText: new RegExp(`^Arrives at ${DAY}10:30, after the departure from Lesce-Bled at ${DAY}10:20\\.$`, 'u'),
      }),
    ).toHaveCount(1);
    for (const note of await notes.all()) {
      expect(await note.evaluate((element) => !!element.querySelector('svg, i, img, .v-icon')), 'icon').toBe(true);
    }
    // The alternative's gap is shown in the alternative and not counted.
    await expect(
      alternativeGroup(page, 'Skip Kranj')
        .getByRole('note')
        .filter({ hasText: 'Gap: the transport starts at Kranj, not at Ljubljana.' }),
    ).toHaveCount(1);
    await expect(sectionGroup(page, 1, 'Ljubljana', 'Kranj').getByRole('note')).toHaveCount(0);
    await expect(sectionGroup(page, 3, 'Lesce-Bled', 'Bled').getByRole('note')).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await problems.getByRole('link', { name: 'Show the first problem', exact: true }).press('Enter');
    await expect(heading(page, 3, 'Kranj to Lesce-Bled')).toBeFocused();

    await button(page, 'Remove transport of Kranj to Lesce-Bled').press('Enter');
    await button(dialog(page, 'Remove transport?'), 'Yes').press('Enter');
    await expect(problems).toHaveCount(0);
  });

  test('one problem is counted in the singular', async ({ page }) => {
    const value = stored([
      journey(
        'jl',
        'One problem',
        [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj', { departure: at('08:20') }), stopStay('s3', 'lesce')],
        [connection(ride('r1', 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35')))],
      ),
    ]);
    await openJourney(page, value, 'jl', 'One problem');
    await expect(region(page, 'Line-up problems')).toContainText('This journey does not line up: 1 problem.');
  });
});

test.describe('with the keyboard alone', () => {
  test('stays are added by coordinates, moved, skipped, applied, classified and removed without the map', async ({
    page,
  }) => {
    const value = stored([
      journey('jk', 'Keyboard', [stopStay('s1', 'ljubljana'), stopStay('s2', 'lesce')], [], {
        unclassified: example().journeys[0].unclassified,
      }),
    ]);
    await openJourney(page, value, 'jk', 'Keyboard');
    const input = addStayField(page);
    await tabTo(page, input, 300);
    // A point outside the region's map data, far south-west: the best fit is before Ljubljana.
    await page.keyboard.type('43.5, 13.5');
    await expect(page.getByRole('option', { name: 'Place at 43.5000, 13.5000, Map point', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const place = 'Place at 43.5000, 13.5000';
    await expect(status(page, `${place} added as stay 1.`)).toBeVisible();
    await expect(input).toBeFocused();

    await tabTo(page, button(page, `Move down ${place}`), 300);
    await page.keyboard.press('Enter');
    await expectStays(page, ['Ljubljana', place, 'Lesce-Bled']);
    await expect(button(page, `Move down ${place}`)).toBeFocused();
    await expect(status(page, new RegExp(`^${escapeRegExp(place)} is now stay 2\\.`, 'u'))).toBeVisible();

    await tabTo(page, button(page, `Skip ${place}`), 300);
    await page.keyboard.press('Enter');
    await expect(status(page, `Alternative Skip ${place} added.`)).toBeVisible();
    await expect(button(page, `Skip ${place}`)).toBeFocused();

    await tabTo(page, button(page, `Apply Skip ${place}`), 300);
    await page.keyboard.press('Enter');
    await expect(status(page, new RegExp(`^Skip ${escapeRegExp(place)} applied\\.`, 'u'))).toBeVisible();
    await expectStays(page, ['Ljubljana', 'Lesce-Bled']);

    await tabTo(page, page.getByRole('button', { name: /^Classify Lesce-Bled – Bled, / }), 300);
    await page.keyboard.press('Enter');
    const classify = dialog(page, 'Where does this connection go?');
    await expect(classify).toBeVisible();
    const transport = classify.getByRole('radio', { name: 'Transport of a section', exact: true });
    await tabTo(page, classify.getByRole('radio', { checked: true }), 10);
    for (let i = 0; i < 4 && !(await transport.isChecked()); i += 1) await page.keyboard.press('ArrowDown');
    await expect(transport).toBeChecked();
    await tabTo(page, button(classify, 'Save'), 20);
    await page.keyboard.press('Enter');
    await expect(classify).toBeHidden();
    await expect(status(page, /^Added to Keyboard: .+\.$/u)).toBeVisible();

    await tabTo(page, button(page, 'Remove Lesce-Bled'), 300);
    await page.keyboard.press('Enter');
    const confirm = dialog(page, 'Remove stay?');
    await tabTo(page, button(confirm, 'Yes'), 5);
    await page.keyboard.press('Enter');
    await expectStays(page, ['Ljubljana']);
    await expect(button(page, 'Edit Ljubljana')).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });
});

test.describe('the map without animation', () => {
  for (const [experience, reducedMotion] of [
    ['Lively', true],
    ['Simple and large', false],
  ] as const) {
    test(`a new stay fits the view at once in "${experience}"${reducedMotion ? ' with reduced motion' : ''}`, async ({
      page,
    }) => {
      if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
      await seedJourneys(page, twoStays());
      await page.clock.install({ time: new Date(BEFORE_TRIP) });
      await page.goto('/journeys/jt');
      await chooseExperience(page, experience);
      await expect(heading(page, 1, 'Two stays')).toBeVisible();
      const map = journeyMap(page);
      const marker = button(map, 'Stay 1: Ljubljana');
      await expect(marker).toBeVisible();

      await addStay(page, 'Kranj', stopOption('Kranj'));
      await expect(status(page, 'Kranj added as stay 2.')).toBeVisible();
      const offset = async () => {
        const area = (await map.boundingBox())!;
        const box = (await marker.boundingBox())!;
        return { x: box.x - area.x, y: box.y - area.y };
      };
      // Two frames for the jump to render; an animated fit would still move during the next second.
      await page.clock.runFor(32);
      await page.waitForTimeout(100);
      const fitted = await offset();
      await page.clock.runFor(1000);
      await page.waitForTimeout(1000);
      const later = await offset();
      expect(later.x).toBeCloseTo(fitted.x, 0);
      expect(later.y).toBeCloseTo(fitted.y, 0);
    });
  }
});

test.describe('dialogs and the map with axe', () => {
  test('the journey with every transport state, alternatives, unclassified and its dialogs passes axe', async ({
    page,
  }) => {
    // Nine axe scans of the full editor page.
    test.slow();
    const value = example();
    value.journeys[0].sections[1].transport = connection(
      walkLeg('kranj', 'kranj', 10, 1),
      ride('r5', 'e2e-trip-5', 'LPV 2420', 'kranj', 'lesce', at('09:05', '2026-12-02'), at('10:30', '2026-12-02')),
    );
    value.journeys[0].stays[2].departure = at('10:00', '2026-12-02');
    value.journeys[0].stays.push(stopStay('s5', 'munchen'));
    value.journeys[0].sections.push({
      id: 'x4',
      fromStayId: 's4',
      toStayId: 's5',
      transport: {
        kind: 'other',
        description: 'Coach',
        departure: at('12:00', '2026-12-02'),
        arrival: at('18:00', '2026-12-02'),
      },
    });
    await openJourney(page, value, 'j1', 'Ljubljana – Bled');
    await expect(region(page, 'Line-up problems')).toBeVisible();
    await expectNoSeriousViolationsBesideMarkers(page);
    for (const [opener, name] of [
      ['Edit journey', 'Edit journey'],
      ['Delete journey', 'Delete journey?'],
      ['Edit Kranj', 'Edit stay'],
      ['Remove Kranj', 'Remove stay?'],
      ['Mark as walk / hike / other transport from Kranj to Lesce-Bled', 'Transport from Kranj to Lesce-Bled'],
      ['Remove Skip Kranj', 'Remove alternative?'],
      ['Remove transport of Bled to München Hbf', 'Remove transport?'],
    ] as const) {
      const control = button(page, opener);
      if ((await control.count()) === 0) continue;
      await control.press('Enter');
      await expect(dialog(page, name)).toBeVisible();
      await expectNoSeriousViolationsBesideMarkers(page);
      await page.keyboard.press('Escape');
      await expect(dialog(page, name)).toBeHidden();
    }
    await button(page, 'Plan and realisation of Train LPV 2420').press('Enter');
    await expect(dialog(page, 'Train LPV 2420, Kranj – Lesce-Bled')).toBeVisible();
    await expectNoSeriousViolationsBesideMarkers(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'Train LPV 2420, Kranj – Lesce-Bled')).toBeHidden();
    await expect(button(page, 'Plan and realisation of Train LPV 2420')).toBeFocused();

    const change = button(page, 'Change transport of Bled to München Hbf');
    await change.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Find a connection', exact: true })).toBeVisible();
    await expectNoSeriousViolationsBesideMarkers(page);
    await page.keyboard.press('Escape');
    await expect(change).toBeFocused();
  });

  test('"Delete journey" asks and opens My journeys', async ({ page }) => {
    await openExample(page);
    await button(page, 'Delete journey').press('Enter');
    const confirm = dialog(page, 'Delete journey?');
    await expect(
      confirm.getByText('Delete Ljubljana – Bled? Its stays, sections and rides are removed from this device.', {
        exact: true,
      }),
    ).toBeVisible();
    await button(confirm, 'Yes').press('Enter');
    await expect(page).toHaveURL(/\/journeys$/u);
    await expect(heading(page, 1, 'My journeys')).toBeVisible();
  });

  test('"Edit journey" renames the journey and updates the title', async ({ page }) => {
    await openExample(page);
    await button(page, 'Edit journey').press('Enter');
    const form = dialog(page, 'Edit journey');
    await field(form, 'Name').fill('Lakes');
    await button(form, 'Save').press('Enter');
    await expect(heading(page, 1, 'Lakes')).toBeVisible();
    await expect(page).toHaveTitle('Lakes – hop!');
    await expect(button(page, 'Edit journey')).toBeFocused();
  });
});
