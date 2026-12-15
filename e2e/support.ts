import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

/**
 * Playwright's `test`; in Firefox every page of the context runs without ARIA element reflection
 * (`Element.prototype.ariaLabelledByElements`) in its own script world. Reading it there after Playwright's role and
 * label selectors have read it in their isolated world crashes the Firefox content process (signal 11); axe,
 * `evaluateAll` and `allInnerTexts` read it in the page world and without it resolve `aria-labelledby` by its ids.
 */
export const test = base.extend({
  context: async ({ context, browserName }, use) => {
    if (browserName === 'firefox') {
      await context.addInitScript(() => {
        delete (Element.prototype as { ariaLabelledByElements?: unknown }).ariaLabelledByElements;
      });
    }
    await use(context);
  },
});

/** Ljubljana railway station, ~20 m from this position (MOTIS stop ijpp_1122804). */
export const NEAR_LJUBLJANA = { latitude: 46.0584, longitude: 14.5127 };
export const NEAREST_STOP = 'Ljubljana';
export const DESTINATION = 'Kranj';
export const OTHER_STOP = 'Lesce-Bled';
/** A bus station with departures every few minutes in service hours. */
export const BUSY_STOP = 'Kranj AP';

export type Experience = 'Simple and large' | 'Lively';

/** The table of departures from `stop`. */
export function departuresList(page: Page, stop: string = NEAREST_STOP): Locator {
  return page.getByRole('table', {
    name: `Departures from ${stop}`,
    exact: true,
  });
}

/**
 * The board of `stop`: its departures, or the notice that none leave within the board's window, which the live
 * timetable gives for a smaller stop at some hours.
 */
export function departuresOrNone(page: Page, stop: string = NEAREST_STOP): Locator {
  return departuresList(page, stop).or(
    page.getByRole('region', { name: stop, exact: true }).getByText(/^No departures in the next \d+ minutes\.$/u),
  );
}

/** Minutes since midnight in Europe/Ljubljana. */
export function ljubljanaMinutesNow(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Ljubljana',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return value('hour') * 60 + value('minute');
}

/**
 * True while the fixture stop has departures in the next 60 minutes. Outside these hours the departure
 * assertions are skipped.
 */
export function inServiceHours(): boolean {
  const minutes = ljubljanaMinutesNow();
  return minutes >= 5 * 60 + 30 && minutes <= 21 * 60;
}

/** Answers the first-start dialog. */
export async function chooseExperience(page: Page, option: Experience = 'Lively'): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Choose your experience' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: option, exact: true }).check();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Names of the menu button and the main navigation in the interface language. */
export interface NavigationNames {
  menu: string;
  navigation: string;
}

const ENGLISH_NAVIGATION: NavigationNames = { menu: 'Menu', navigation: 'Main navigation' };

export function mainNavigation(page: Page, names: NavigationNames = ENGLISH_NAVIGATION): Locator {
  return page.getByRole('navigation', { name: names.navigation, exact: true });
}

/** The app bar button that opens the navigation on narrow screens; absent on wide screens. */
export function menuButton(page: Page, names: NavigationNames = ENGLISH_NAVIGATION): Locator {
  return page.getByRole('banner').getByRole('button', { name: names.menu, exact: true });
}

/** Opens the main navigation from the menu button on narrow screens and returns it; wide screens show it always. */
export async function openNavigation(page: Page, names: NavigationNames = ENGLISH_NAVIGATION): Promise<Locator> {
  const button = menuButton(page, names);
  const navigation = mainNavigation(page, names);
  if (await button.isVisible()) {
    // A navigation still under way when the drawer opens closes it again.
    await expect(async () => {
      if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
      await expect(navigation).toBeInViewport({ ratio: 1, timeout: 1000 });
    }).toPass();
  }
  await expect(navigation).toBeInViewport();
  return navigation;
}

/** Closes the navigation drawer of narrow screens with Escape; the rail of wide screens stays. */
export async function closeNavigation(page: Page, names: NavigationNames = ENGLISH_NAVIGATION): Promise<void> {
  const button = menuButton(page, names);
  if (!(await button.isVisible()) || (await button.getAttribute('aria-expanded')) !== 'true') return;
  await page.keyboard.press('Escape');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
}

/** Follows a link of the main navigation. */
export async function navigateTo(page: Page, link: string): Promise<void> {
  await (await openNavigation(page)).getByRole('link', { name: link, exact: true }).click();
}

/**
 * Waits until the page's running finite animations and transitions (e.g. list items fading in) have finished, including
 * those that start while others finish (nested colour transitions after a theme change). A paused animation (e.g. a
 * hidden progress bar) does not finish until it plays.
 */
export async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (let round = 0; round < 20; round += 1) {
      // Firefox creates a transition started by the last change only at the next frame.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const running = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity,
        );
      if (!running.length) return;
      await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
    }
  });
}

/**
 * Asserts that axe finds no serious or critical WCAG 2.2 A/AA violations on the page. Finite animations finish first:
 * text half faded in fails the contrast check.
 */
export async function expectNoSeriousViolations(page: Page): Promise<void> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => {
      const targets = violation.nodes.map((node) => node.target.join(' ')).join(', ');
      return `${violation.id}: ${violation.help} [${targets}]`;
    });
  expect(serious).toEqual([]);
}

/** Asserts that the visible headings start at level 1 and never skip a level going down. */
export async function expectHeadingsInOrder(page: Page): Promise<void> {
  const levels = await page
    .locator('h1, h2, h3, h4, h5, h6, [role="heading"]')
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.checkVisibility() && !element.closest('[aria-hidden="true"]'))
        .map((element) => Number(element.getAttribute('aria-level') ?? element.tagName.slice(1))),
    );
  expect(levels.length).toBeGreaterThan(0);
  expect(levels[0]).toBe(1);
  for (let i = 1; i < levels.length; i += 1) {
    expect(levels[i], `heading ${i + 1} of ${levels.join(', ')}`).toBeLessThanOrEqual(levels[i - 1] + 1);
  }
}

/**
 * Presses Tab until the target, or one of the elements it matches, has focus; then Shift+Tab when Tab does not reach
 * it. Headless Firefox has no browser toolbar to tab through: past the last element focus returns to the element after
 * the starting point, not to the start of the page, so the elements before the starting point are reached only
 * backwards.
 */
export async function tabTo(page: Page, target: Locator, maxPresses = 60): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < maxPresses; i += 1) {
      await page.keyboard.press(key);
      const focused = await target.evaluateAll((elements) =>
        elements.some((element) => element === document.activeElement || element.contains(document.activeElement)),
      );
      if (focused) return;
    }
  }
  throw new Error(`Tab and Shift+Tab did not reach ${target.toString()} in ${maxPresses} presses each`);
}

/** Chooses an option of a labelled select, native or ARIA combobox. */
export async function chooseOption(page: Page, field: Locator, option: RegExp): Promise<void> {
  if (await field.evaluate((element) => element.tagName === 'SELECT')) {
    const labels = await field.locator('option').allTextContents();
    const label = labels.find((text) => option.test(text.trim()));
    expect(label, `option ${option.toString()} in ${labels.join(', ')}`).toBeDefined();
    await field.selectOption({ label: label!.trim() });
    return;
  }
  // A combobox input may sit under its field's decoration (Vuetify sets `pointer-events: none` on it), so the
  // click goes to the field's position, as a pointer user's does. A click outside the viewport reaches nothing.
  await expect(field).toBeVisible();
  await expect(field).toBeEnabled();
  await field.scrollIntoViewIfNeeded();
  const box = await field.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  // The options of this field's own popup: the menu of another field may still be closing.
  const popupId = await field.getAttribute('aria-controls');
  const popup = popupId ? page.locator(`[id="${popupId}"]`) : page;
  const choice = popup.getByRole('option', { name: option });
  await expect(choice).toBeVisible();
  // The menu has finished opening, as a user sees it before choosing.
  await settleAnimations(page);
  await choice.click();
}

/** Searches for a stop through the "From" field and chooses it. */
export async function pickStop(page: Page, name: string): Promise<void> {
  await chooseStop(page, 'From', name);
}

/** Labels of the stop search fields of the Departures page form. */
export type StopField = 'From' | 'To';

export const STOP_IDS: Record<string, string> = {
  [NEAREST_STOP]: 'ijpp_1122804',
  [DESTINATION]: 'ijpp_1122811',
  [OTHER_STOP]: 'ijpp_1122816',
  [BUSY_STOP]: 'ijpp_1121237',
};

/** Ids of the two stops named BUSY_STOP, one on each side of the road; the stop search returns either. */
export const BUSY_STOP_IDS = ['ijpp_1121237', 'ijpp_1121238'];

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Matches an accessible name that is the stop name, optionally followed by details after a comma or a line break. */
export function stopNamePattern(name: string): RegExp {
  // Hidden text in a name may add a space before its separator: "Ljubljana , Train, 21 m".
  return new RegExp(`^${escapeRegExp(name)}(?! *[\\p{L}\\p{N}])`, 'u');
}

export function stopField(page: Page, label: StopField): Locator {
  return page.getByRole('combobox', { name: label, exact: true });
}

/** Types into a stop search field and chooses the stop with exactly that name. */
export async function chooseStop(page: Page, label: StopField, name: string): Promise<void> {
  await searchStop(page, label, name);
  await expectStopShown(page, label, name);
}

/** Types into a stop search field and chooses the stop, without reading the field back (it may collapse). */
export async function searchStop(page: Page, label: StopField, name: string): Promise<void> {
  const field = stopField(page, label);
  await expect(field).toBeVisible();
  await expect(field).toBeEnabled();
  await field.fill(name);
  await page
    .getByRole('option', { name: stopNamePattern(name) })
    .first()
    .click();
}

/** Text a stop field shows: its own value, or the selection drawn next to it inside the same field. */
export async function stopFieldText(field: Locator): Promise<string> {
  return field.evaluate((element) => {
    const input = element as HTMLInputElement;
    if (input.value) return input.value;
    const others = (node: Element) =>
      Array.from(node.querySelectorAll('[role="combobox"], input:not([type="hidden"])')).some(
        (other) => other !== element && !element.contains(other),
      );
    let container: Element = element;
    for (let i = 0; i < 6 && container.parentElement && !others(container.parentElement); i += 1) {
      container = container.parentElement;
    }
    return (container as HTMLElement).innerText ?? container.textContent ?? '';
  });
}

export async function expectStopShown(page: Page, label: StopField, name: string): Promise<void> {
  const field = stopField(page, label);
  await expect
    .poll(() => stopFieldText(field), { message: `${label} shows ${name}` })
    .toMatch(new RegExp(`(^|\\n)\\s*${escapeRegExp(name)}\\s*($|\\n|,)`));
}

/** Empties a stop field with its clear button, or by deleting its text when it has none. */
export async function clearStop(page: Page, label: StopField): Promise<void> {
  const field = stopField(page, label);
  const clear = page.getByRole('button', {
    name: new RegExp(`^clear\\b.*\\b${label}$`, 'i'),
  });
  if ((await clear.count()) > 0) {
    await clear.first().click();
  } else {
    await field.fill('');
    await field.press('Backspace');
    await field.press('Escape');
  }
}

/** The departures board; its name names the From stop. */
export function departuresBoard(page: Page): Locator {
  return page.getByRole('table', { name: /^Departures from /u });
}

/** The table of itineraries, named by the "Journeys" heading. */
export function journeysList(page: Page): Locator {
  return page.getByRole('table', { name: 'Journeys', exact: true });
}

/** Rendered itinerary rows of the journey table (not its header row). */
export function itineraryItems(list: Locator): Locator {
  return list.locator('[role="row"].df-anchored');
}

/** The row of the itinerary `id` in the journey table, wherever the list's order puts it. */
export function itineraryItem(list: Locator, id: string): Locator {
  return list.locator(`[role="row"].df-anchored[data-pk=${JSON.stringify(id)}]`);
}

/** The card of a journey row: the button that selects the journey for the map. */
export function journeyCard(item: Locator): Locator {
  return item.locator('.journey-card-select');
}

/** Selects the journey of a row; a selected journey shows its legs and its save buttons. */
export async function selectJourney(item: Locator): Promise<void> {
  const card = journeyCard(item);
  if ((await card.getAttribute('aria-pressed')) !== 'true') await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
}

export function isApiRequest(url: string, pathname: string): boolean {
  return new URL(url).pathname === pathname;
}

/** Calendar day (YYYY-MM-DD), hour and minute of a moment in Europe/Ljubljana. */
export function ljubljanaParts(date: Date): {
  day: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Ljubljana',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    day: `${value('year')}-${value('month')}-${value('day')}`,
    hour: Number(value('hour')),
    minute: Number(value('minute')),
  };
}

/** Rendered departure rows of a departures table (not its header row). */
export function departureItems(list: Locator): Locator {
  return list.locator('[role="row"].df-anchored');
}

export function randomEmail(): string {
  return `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

export function randomPassword(): string {
  return `Hw-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** A stop of a ride as GET /api/v1/trips/{trip_id} answers it. */
export interface TripStop {
  id: string;
  name: string;
  scheduled_arrival: string | null;
  expected_arrival: string | null;
  scheduled_departure: string | null;
  expected_departure: string | null;
  delay_minutes: number | null;
  platform: string | null;
  cancelled: boolean;
  passed: boolean;
}

/** One ride as GET /api/v1/trips/{trip_id} answers it. */
export interface Trip {
  trip_id: string;
  mode: string;
  line: string;
  headsign: string;
  operator: { id: string; name: string; url: string | null } | null;
  cancelled: boolean;
  bikes_allowed: boolean | null;
  wheelchair_accessible: boolean | null;
  ticket_url: string | null;
  stops: TripStop[];
}

export const TRIPS = '/api/v1/trips/';

/** Waits for the ride answer the details view loads. */
export async function tripResponse(page: Page): Promise<Trip> {
  const response = await page.waitForResponse(
    (candidate) => new URL(candidate.url()).pathname.startsWith(TRIPS) && candidate.request().method() === 'GET',
  );
  expect(response.status(), response.url()).toBe(200);
  return (await response.json()) as Trip;
}

/** The control of a list item (departure or itinerary) that opens its details. */
export function detailsControl(item: Locator): Locator {
  return item.getByRole('link', { name: /\bdetails\b/i }).or(item.getByRole('button', { name: /\bdetails\b/i }));
}

/** Hours and minutes of an ISO time in Europe/Ljubljana, as the app shows them (en-GB, 24 h). */
export function hhmm(iso: string): string {
  const { hour, minute } = ljubljanaParts(new Date(iso));
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Waits until a visible heading has focus and returns its text. */
export async function focusedHeading(page: Page): Promise<string> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const element = document.activeElement;
          if (!element || !element.checkVisibility()) return false;
          return /^H[1-6]$/.test(element.tagName) || element.getAttribute('role') === 'heading';
        }),
      { message: 'a visible heading has focus' },
    )
    .toBe(true);
  return page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim());
}

/** Asserts that a live region names the view whose heading has focus. */
export async function expectViewAnnounced(page: Page, heading: string): Promise<void> {
  const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();
  const expected = normalise(heading);
  await expect
    .poll(
      async () =>
        (
          await page
            .locator('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')
            .allTextContents()
        ).some((text) => normalise(text).includes(expected)),
      { message: `a live region announces "${expected}"` },
    )
    .toBe(true);
}

/** The map region. */
export function mapRegion(page: Page): Locator {
  return page.getByRole('region', { name: 'Map', exact: true });
}

/** The one-line summary of the collapsed form and its "Change" button. */
export function changeSearch(page: Page): Locator {
  return page.getByRole('button', { name: 'Change', exact: true });
}
