import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import { changeSearch, chooseExperience, escapeRegExp, isApiRequest, ljubljanaParts } from './support';

export const ROUTES_KEY = 'hop.routes';
export const RADIUS_KEY = 'hop.routeRadius';
export const JOURNEYS = '/api/v1/journeys';
export const DEPARTURES = '/api/v1/departures';
export const ZONE = 'Europe/Ljubljana';

/** A stop as a saved route stores it. */
export interface RouteStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  modes?: string[];
  time_zone?: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  from: RouteStop;
  to: RouteStop;
}

export interface StoredRoutes {
  version: number;
  routes: SavedRoute[];
}

function stop(id: string, name: string, lat: number, lon: number, modes: string[]): RouteStop {
  return { id, name, lat, lon, modes, time_zone: ZONE };
}

export const STOPS = {
  ljubljana: stop('ijpp_1122804', 'Ljubljana', 46.058509, 14.512924, ['rail', 'bus']),
  kranj: stop('ijpp_1122811', 'Kranj', 46.238955, 14.348073, ['rail']),
  lesce: stop('ijpp_1122816', 'Lesce-Bled', 46.360324, 14.157865, ['rail']),
  jesenice: stop('ijpp_1122836', 'Jesenice', 46.436127, 14.053726, ['rail', 'bus']),
  celje: stop('ijpp_1122888', 'Celje', 46.228481, 15.268323, ['rail', 'bus']),
  koper: stop('ijpp_1123012', 'Koper', 45.538971, 13.738534, ['rail', 'bus']),
  maribor: stop('ijpp_1122913', 'Maribor', 46.562224, 15.658327, ['rail']),
  ptuj: stop('ijpp_1122907', 'Ptuj', 46.422304, 15.878913, ['rail']),
} satisfies Record<string, RouteStop>;

/** The en dash with spaces that joins the two stops of a route name. */
export const DASH = ' – ';

export function route(id: string, name: string, from: RouteStop, to: RouteStop): SavedRoute {
  return { id, name, from: { ...from }, to: { ...to } };
}

/** The fixture routes R1 to R6. */
export const R1 = route('r1', `Kranj${DASH}Ljubljana`, STOPS.kranj, STOPS.ljubljana);
export const R2 = route('r2', `Kranj${DASH}Lesce-Bled`, STOPS.kranj, STOPS.lesce);
export const R3 = route('r3', `Lesce-Bled${DASH}Jesenice`, STOPS.lesce, STOPS.jesenice);
export const R4 = route('r4', `Maribor${DASH}Ptuj`, STOPS.maribor, STOPS.ptuj);
export const R5 = route('r5', `Koper${DASH}Celje`, STOPS.koper, STOPS.celje);
export const R6 = route('r6', 'Commute', STOPS.ljubljana, STOPS.kranj);

/** Routes between made-up stops about 700 km from the browser position, each with its own pair of stop ids. */
export function farRoutes(count: number, prefix = 'far'): SavedRoute[] {
  return Array.from({ length: count }, (_, i) => {
    const from: RouteStop = {
      id: `e2e_${prefix}_${i}_a`,
      name: `Far ${i} A`,
      lat: 40 + i * 0.01,
      lon: 10,
    };
    const to: RouteStop = {
      id: `e2e_${prefix}_${i}_b`,
      name: `Far ${i} B`,
      lat: 40 + i * 0.01,
      lon: 10.05,
    };
    return route(`${prefix}-${i}`, `${from.name}${DASH}${to.name}`, from, to);
  });
}

export function stored(routes: unknown[], version = 1): string {
  return JSON.stringify({ version, routes });
}

/**
 * Sets local storage values before the first page of this tab loads. A reload or a later navigation of the same tab
 * keeps what the app stored since; another tab of the context is not seeded.
 */
export async function seed(page: Page, values: Record<string, string>): Promise<void> {
  await page.addInitScript((entries: Record<string, string>) => {
    try {
      if (window.sessionStorage.getItem('e2e.seeded')) return;
      for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
      window.sessionStorage.setItem('e2e.seeded', '1');
    } catch {
      // A document without storage (about:blank) is not seeded.
    }
  }, values);
}

export async function seedRoutes(page: Page, routes: unknown[], radius?: string, version = 1): Promise<void> {
  const values: Record<string, string> = {
    [ROUTES_KEY]: stored(routes, version),
  };
  if (radius !== undefined) values[RADIUS_KEY] = radius;
  await seed(page, values);
}

export async function storedRaw(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), ROUTES_KEY);
}

export async function storedRoutes(page: Page): Promise<SavedRoute[]> {
  const raw = await storedRaw(page);
  if (raw === null) return [];
  return (JSON.parse(raw) as StoredRoutes).routes;
}

/** Opens the journey form when a narrow screen shows it collapsed to its summary. */
export async function openForm(page: Page): Promise<void> {
  const change = changeSearch(page);
  if (await change.isVisible()) await change.click();
}

/** Opens the start screen (the Overview) of a new context and answers the experience dialog. */
export async function openStart(page: Page): Promise<void> {
  await page.goto('/');
  await chooseExperience(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview', exact: true })).toBeVisible();
}

/** Opens the Departures page of a new context, answers the experience dialog and shows the journey form. */
export async function openJourneyForm(page: Page): Promise<void> {
  await page.goto('/departures');
  await chooseExperience(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Departures', exact: true })).toBeVisible();
  await openForm(page);
}

const STOP_NAMES = [...Object.values(STOPS).map((s) => s.name), 'Far \\d+ [AB]'];
const CARD_NAME = new RegExp(
  `^(${STOP_NAMES.map((name) => (name.includes('\\') ? name : escapeRegExp(name))).join('|')}) to ` +
    `(${STOP_NAMES.map((name) => (name.includes('\\') ? name : escapeRegExp(name))).join('|')})$`,
  'u',
);

/** The heading level 2 "My routes" of the route cards on the Overview. */
export function cardsHeading(page: Page): Locator {
  return page.getByRole('heading', {
    level: 2,
    name: 'My routes',
    exact: true,
  });
}

/** Headings of the route cards, in page order. */
export function cardHeadings(page: Page): Locator {
  return page.getByRole('heading', { level: 3, name: CARD_NAME });
}

export async function cardNames(page: Page): Promise<string[]> {
  return (await cardHeadings(page).allInnerTexts()).map((text) => text.trim());
}

/** Waits until the Overview shows exactly these cards, in this order. */
export async function expectCards(page: Page, names: string[]): Promise<void> {
  await expect(cardHeadings(page)).toHaveCount(names.length);
  await expect.poll(() => cardNames(page)).toEqual(names);
}

export function card(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
}

export function connectionsList(cardRegion: Locator): Locator {
  return cardRegion.getByRole('list', {
    name: 'Next connections',
    exact: true,
  });
}

/** Buttons of a card's connections, one per item; the item's reminder bell is not one of them. */
export function connectionButtons(cardRegion: Locator): Locator {
  return connectionsList(cardRegion)
    .getByRole('listitem')
    .getByRole('button', { name: /^(?!Get moving reminder for )/u });
}

export async function buttonNames(buttons: Locator): Promise<string[]> {
  const names: string[] = [];
  for (const button of await buttons.all()) {
    names.push(
      await button.evaluate((element) =>
        (element.getAttribute('aria-label') ?? (element as HTMLElement).innerText).replace(/\s+/g, ' ').trim(),
      ),
    );
  }
  return names;
}

/** The status message the page shows. */
export function statusMessage(page: Page, text: string): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

/** The list "My routes" on /routes. */
export function routesList(page: Page): Locator {
  return page.getByRole('list', { name: 'My routes', exact: true });
}

/** The item of the list "My routes" whose "Rename" button names the route. */
export function routeItem(page: Page, name: string): Locator {
  return routesList(page)
    .getByRole('listitem')
    .filter({
      has: page.getByRole('button', { name: `Rename ${name}`, exact: true }),
    });
}

export async function listedNames(page: Page): Promise<string[]> {
  const names: string[] = [];
  for (const button of await routesList(page)
    .getByRole('button', { name: /^Rename / })
    .all()) {
    const label = await button.evaluate((element) =>
      (element.getAttribute('aria-label') ?? (element as HTMLElement).innerText).replace(/\s+/g, ' ').trim(),
    );
    names.push(label.replace(/^Rename /, ''));
  }
  return names;
}

export const EMPTY_ROUTES = 'No saved routes yet. Choose From and To on Departures and press Save route.';

/** The "Save route" button of the journey form. */
export function saveRoute(page: Page): Locator {
  return page
    .getByRole('form', { name: 'Journey', exact: true })
    .getByRole('button', { name: 'Save route', exact: true });
}

/** The "Save route" button of the journey details. */
export function detailsSaveRoute(page: Page): Locator {
  return page
    .getByRole('region', { name: /^Journey( from .+)?$/u })
    .getByRole('button', { name: 'Save route', exact: true });
}

// Journeys and departures answers.

export interface LegStop {
  id: string;
  name: string;
  scheduled: string;
  expected: string | null;
  platform: string | null;
}

export interface Leg {
  mode: string;
  line: string | null;
  headsign: string | null;
  operator: { id: string; name: string; url: string | null } | null;
  trip_id: string | null;
  from: LegStop;
  to: LegStop;
  delay_minutes: number | null;
  delay_source: string | null;
}

export interface Itinerary {
  id: string;
  scheduled_departure: string;
  expected_departure: string | null;
  scheduled_arrival: string;
  expected_arrival: string | null;
  duration_minutes: number;
  transfers: number;
  legs: Leg[];
}

export interface Journeys {
  itineraries: Itinerary[];
  earlier_cursor: string | null;
  later_cursor: string | null;
}

export interface Departure {
  stop_id: string;
  stop_name: string;
  trip_id: string;
  mode: string;
  line: string;
  headsign: string;
  scheduled_departure: string;
  expected_departure: string | null;
  delay_minutes: number | null;
  platform: string | null;
  next_stops: string[];
  cancelled: boolean;
}

export async function journeysBetween(
  request: APIRequestContext,
  from: RouteStop,
  to: RouteStop,
  time?: string,
): Promise<Journeys> {
  const query = new URLSearchParams({
    from_stop_id: from.id,
    to_stop_id: to.id,
  });
  if (time) query.set('time', time);
  const response = await request.get(`${JOURNEYS}?${query.toString()}`);
  expect(response.status(), response.url()).toBe(200);
  return (await response.json()) as Journeys;
}

export function isJourneysFrom(url: string, stopId: string): boolean {
  return isApiRequest(url, JOURNEYS) && new URL(url).searchParams.get('from_stop_id') === stopId;
}

/** Counts the GET requests for journeys from a stop. */
export function countJourneys(page: Page, stopId: string): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && isJourneysFrom(request.url(), stopId)) count += 1;
  });
  return () => count;
}

/** Makes the document report the given visibility and fires visibilitychange. */
export async function setVisibility(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((isHidden) => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => isHidden,
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (isHidden ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

// Times.

/** UTC offset of Europe/Ljubljana at `at` as "+01:00". */
export function ljubljanaOffset(at: Date): string {
  const name =
    new Intl.DateTimeFormat('en-GB', {
      timeZone: ZONE,
      timeZoneName: 'longOffset',
    })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name);
  if (!match) return '+00:00';
  return `${match[1]}${match[2].padStart(2, '0')}:${match[3] ?? '00'}`;
}

/** ISO 8601 time of `at` in Europe/Ljubljana with its offset. */
export function ljubljanaIso(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const day = `${value('year')}-${value('month')}-${value('day')}`;
  return `${day}T${value('hour')}:${value('minute')}:${value('second')}${ljubljanaOffset(at)}`;
}

/** A moment given by a Ljubljana calendar day (YYYY-MM-DD) and wall clock time. */
export function ljubljanaMoment(day: string, hour: number, minute: number): Date {
  const guess = new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
  return new Date(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00${ljubljanaOffset(guess)}`,
  );
}

/** The Ljubljana calendar day after `day`. */
export function nextDay(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** "Mon 30 Nov" for a moment, in Europe/Ljubljana. */
export function shortDate(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(at);
}

/** Minutes since midnight in Ljubljana of `at`. */
export function minutesOfDay(at: Date): number {
  const { hour, minute } = ljubljanaParts(at);
  return hour * 60 + minute;
}

/** Difference of two clock times in minutes, across midnight. */
export function clockDistance(a: number, b: number): number {
  const difference = Math.abs(a - b) % 1440;
  return Math.min(difference, 1440 - difference);
}

export function parseClock(text: string): number {
  const [hour, minute] = text.split(/[:.]/).map(Number);
  return hour * 60 + minute;
}
