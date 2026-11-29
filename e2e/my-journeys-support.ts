import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page, type Route } from '@playwright/test';

import { DASH, type Departure, type Itinerary, type Journeys, type Leg, seed, statusMessage } from './routes-support';
import { chooseExperience, escapeRegExp } from './support';

export { DASH, statusMessage };

export const JOURNEYS_KEY = 'hopwatch.journeys';
export const ZONE = 'Europe/Ljubljana';
/** A moment two days before the fixture journeys of 1 and 2 December 2026: nothing is polled or started. */
export const BEFORE_TRIP = '2026-11-29T12:00:00+01:00';

export const NEWER_VERSION = 'These journeys were saved by a newer version of Hopwatch and cannot be changed here.';
export const EMPTY_JOURNEYS =
  'No journeys yet. Create one with New journey, or plan a connection and press Save as my journey.';
export const FULL = 'My journeys is full (20 journeys). Delete a journey first.';
export const NO_ROOM = 'This device has no room for the change. Delete a journey or an unclassified connection.';

// Stored value (criteria B).

export interface FixtureStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  modes: string[];
  time_zone: string;
}

export interface LegStop {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
  timeZone: string;
  platform: string | null;
}

export interface Realisation {
  used: boolean;
  usedByUser: boolean;
  paid: boolean;
  pricePaid: string | null;
  hasTicket: boolean;
  missed: boolean;
  departure: string | null;
  arrival: string | null;
  departureByUser: boolean;
  arrivalByUser: boolean;
  cancelled: boolean;
  notInTimetable: boolean;
}

export interface RideLeg {
  kind: 'ride';
  id: string;
  tripId: string;
  mode: string;
  line: string | null;
  headsign: string | null;
  operator: { id: string; name: string; url: string | null } | null;
  from: LegStop;
  to: LegStop;
  scheduledDeparture: string;
  scheduledArrival: string;
  ticketUrl: string | null;
  geometry: [number, number][];
  plan: { departure: string | null; arrival: string | null; price: string | null };
  realisation: Realisation;
}

export interface WalkLeg {
  kind: 'walk';
  from: LegStop;
  to: LegStop;
  distanceM: number | null;
  minutes: number | null;
}

export type StoredLeg = RideLeg | WalkLeg;

export type Transport =
  | { kind: 'connection'; legs: StoredLeg[] }
  | { kind: 'walk' | 'hike'; description: string | null; departure: string | null; arrival: string | null }
  | { kind: 'other'; description: string; departure: string; arrival: string };

export interface Stay {
  id: string;
  name: string;
  kind: 'stop' | 'place' | 'address' | 'point';
  lat: number;
  lon: number;
  timeZone?: string;
  stop: FixtureStop | null;
  arrival: string | null;
  departure: string | null;
  nights: number;
  sights: string;
}

export interface Section {
  id: string;
  fromStayId: string;
  toStayId: string;
  transport: Transport | null;
}

export interface Alternative {
  id: string;
  fromStayId: string;
  toStayId: string;
  stays: Stay[];
  sections: Section[];
}

export interface StoredJourney {
  id: string;
  name: string;
  currency: string;
  startedAt: string | null;
  endedAt: string | null;
  reportOpened: boolean;
  stays: Stay[];
  sections: Section[];
  alternatives: Alternative[];
  unclassified: { id: string; legs: StoredLeg[] }[];
}

export interface StoredJourneys {
  version: number;
  activeJourneyId: string | null;
  journeys: StoredJourney[];
}

function stop(id: string, name: string, lat: number, lon: number, modes: string[], zone = ZONE): FixtureStop {
  return { id, name, lat, lon, modes, time_zone: zone };
}

/** The fixture stops (e2e/README.md). München Hbf is answered with the zone `UTC`, as DELFI stops are. */
export const FIXTURE_STOPS = {
  ljubljana: stop('ijpp_1122804', 'Ljubljana', 46.05851, 14.51292, ['rail', 'bus']),
  ljubljanaAp: stop('ijpp_1168813', 'Ljubljana AP', 46.05794, 14.5147, ['bus']),
  kranj: stop('ijpp_1122811', 'Kranj', 46.23614, 14.35536, ['rail']),
  lesce: stop('ijpp_1122816', 'Lesce-Bled', 46.35993, 14.15745, ['rail']),
  bled: stop('ijpp_1123395', 'Bled', 46.3688, 14.1141, ['bus']),
  munchen: stop('ijpp_INTL-8000261', 'München Hbf', 48.14033, 11.55848, ['rail'], 'UTC'),
} satisfies Record<string, FixtureStop>;

export type FixtureStopKey = keyof typeof FIXTURE_STOPS;

/** A stop of a stored leg. */
export function legStop(key: FixtureStopKey, platform: string | null = null): LegStop {
  const { id, name, lat, lon } = FIXTURE_STOPS[key];
  return { id, name, lat, lon, timeZone: ZONE, platform };
}

/** "2026-12-01T08:05:00+01:00": a wall clock time on a December 2026 day in Ljubljana (UTC+1). */
export function at(hhmm: string, day = '2026-12-01'): string {
  return `${day}T${hhmm}:00+01:00`;
}

export function realisation(values: Partial<Realisation> = {}): Realisation {
  return {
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
    ...values,
  };
}

export interface RideOptions {
  mode?: string;
  headsign?: string | null;
  platform?: string | null;
  price?: string | null;
  plan?: Partial<RideLeg['plan']>;
  operator?: RideLeg['operator'];
  ticketUrl?: string | null;
  realisation?: Partial<Realisation>;
}

/** A stored ride leg; `departure` and `arrival` are ISO times, plan times default to them. */
export function ride(
  id: string,
  tripId: string,
  line: string | null,
  from: FixtureStopKey | LegStop,
  to: FixtureStopKey | LegStop,
  departure: string,
  arrival: string,
  options: RideOptions = {},
): RideLeg {
  const fromStop = typeof from === 'string' ? legStop(from, options.platform ?? null) : from;
  const toStop = typeof to === 'string' ? legStop(to) : to;
  return {
    kind: 'ride',
    id,
    tripId,
    mode: options.mode ?? 'rail',
    line,
    headsign: options.headsign === undefined ? 'Jesenice' : options.headsign,
    operator: options.operator ?? null,
    from: fromStop,
    to: toStop,
    scheduledDeparture: departure,
    scheduledArrival: arrival,
    ticketUrl: options.ticketUrl ?? null,
    geometry: [],
    plan: { departure, arrival, price: options.price ?? null, ...options.plan },
    realisation: realisation(options.realisation),
  };
}

export function walkLeg(
  from: FixtureStopKey | LegStop,
  to: FixtureStopKey | LegStop,
  distanceM: number,
  minutes: number,
): WalkLeg {
  return {
    kind: 'walk',
    from: typeof from === 'string' ? legStop(from) : from,
    to: typeof to === 'string' ? legStop(to) : to,
    distanceM,
    minutes,
  };
}

export function connection(...legs: StoredLeg[]): Transport {
  return { kind: 'connection', legs };
}

export interface StayOptions {
  name?: string;
  arrival?: string | null;
  departure?: string | null;
  nights?: number;
  sights?: string;
}

/** A stay of kind `stop` at a fixture stop. */
export function stopStay(id: string, key: FixtureStopKey, options: StayOptions = {}): Stay {
  const fixture = FIXTURE_STOPS[key];
  return {
    id,
    name: options.name ?? fixture.name,
    kind: 'stop',
    lat: fixture.lat,
    lon: fixture.lon,
    timeZone: fixture.time_zone === 'UTC' ? undefined : fixture.time_zone,
    stop: { ...fixture },
    arrival: options.arrival ?? null,
    departure: options.departure ?? null,
    nights: options.nights ?? 0,
    sights: options.sights ?? '',
  };
}

/** A map point stay without a stop near it. */
export function pointStay(id: string, name: string, lat: number, lon: number, options: StayOptions = {}): Stay {
  return {
    id,
    name,
    kind: 'point',
    lat,
    lon,
    timeZone: ZONE,
    stop: null,
    arrival: options.arrival ?? null,
    departure: options.departure ?? null,
    nights: options.nights ?? 0,
    sights: options.sights ?? '',
  };
}

/** The stays of the fixture stops (item 18). */
export const FIXTURE_STAYS = {
  ljubljana: stopStay('s-lj', 'ljubljana'),
  kranj: stopStay('s-kr', 'kranj'),
  lesce: stopStay('s-lb', 'lesce'),
  munchen: stopStay('s-mu', 'munchen'),
  bledStop: stopStay('s-bs', 'bled'),
};

/**
 * A journey whose sections chain its stays; `transports[i]` is the transport of the section after stay i
 * (section ids `x1`, `x2`, …).
 */
export function journey(
  id: string,
  name: string,
  stays: Stay[],
  transports: (Transport | null)[] = [],
  extra: Partial<StoredJourney> = {},
): StoredJourney {
  const sections: Section[] = stays.slice(1).map((to, i) => ({
    id: `x${i + 1}`,
    fromStayId: stays[i].id,
    toStayId: to.id,
    transport: transports[i] ?? null,
  }));
  return {
    id,
    name,
    currency: 'EUR',
    startedAt: null,
    endedAt: null,
    reportOpened: false,
    stays,
    sections,
    alternatives: [],
    unclassified: [],
    ...extra,
  };
}

/** An alternative whose sections chain `from → stays… → to` (section ids `<id>-x1`, …). */
export function alternative(
  id: string,
  fromStayId: string,
  toStayId: string,
  stays: Stay[] = [],
  transports: (Transport | null)[] = [],
): Alternative {
  const chain = [fromStayId, ...stays.map((s) => s.id), toStayId];
  return {
    id,
    fromStayId,
    toStayId,
    stays,
    sections: chain.slice(1).map((to, i) => ({
      id: `${id}-x${i + 1}`,
      fromStayId: chain[i],
      toStayId: to,
      transport: transports[i] ?? null,
    })),
  };
}

export function stored(journeys: StoredJourney[], activeJourneyId: string | null = null, version = 1): StoredJourneys {
  return { version, activeJourneyId, journeys };
}

function fixtureFile<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;
}

/** The example of item 10, as e2e seeds it: journey "Ljubljana – Bled" (j1). */
export function example(): StoredJourneys {
  return fixtureFile<StoredJourneys>('my-journeys-example.json');
}

/** Journeys without stays named "Journey 1", "Journey 2", … */
export function emptyJourneys(count: number, prefix = 'j'): StoredJourney[] {
  return Array.from({ length: count }, (_, i) => journey(`${prefix}${i + 1}`, `Journey ${i + 1}`, []));
}

/** Seeds `hopwatch.journeys` (and other values) before the first page of the tab loads (as `hopwatch.routes`). */
export async function seedJourneys(
  page: Page,
  value: StoredJourneys | string,
  others: Record<string, string> = {},
): Promise<void> {
  await seed(page, { [JOURNEYS_KEY]: typeof value === 'string' ? value : JSON.stringify(value), ...others });
}

export async function storedRaw(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), JOURNEYS_KEY);
}

export async function storedJourneys(page: Page): Promise<StoredJourneys | null> {
  const raw = await storedRaw(page);
  return raw === null ? null : (JSON.parse(raw) as StoredJourneys);
}

export async function storedJourney(page: Page, id: string): Promise<StoredJourney | undefined> {
  return (await storedJourneys(page))?.journeys.find((candidate) => candidate.id === id);
}

/** Ride legs of a stored connection. */
export function storedRides(transport: Transport | null | undefined): RideLeg[] {
  if (!transport || transport.kind !== 'connection') return [];
  return transport.legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
}

/**
 * Installs the clock at `now` (it then runs on) and opens `path` in a new context, answering the experience dialog.
 * Without `now` the browser keeps the real time.
 */
export async function openAt(page: Page, path: string, now?: string): Promise<void> {
  if (now) await page.clock.install({ time: new Date(now) });
  await page.goto(path);
  await chooseExperience(page);
}

// Builders from /api/v1/journeys (item 18).

/** ISO 8601 of `iso` as wall clock time of `zone` with that zone's offset at that moment. */
export function inZone(iso: string, zone: string): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/u.exec(value('timeZoneName'));
  const offset = match ? `${match[1]}${match[2].padStart(2, '0')}:${match[3] ?? '00'}` : '+00:00';
  const day = `${value('year')}-${value('month')}-${value('day')}`;
  return `${day}T${value('hour')}:${value('minute')}:${value('second')}${offset}`;
}

function apiLegStop(stopValue: Leg['from']): LegStop {
  const api = stopValue as Leg['from'] & { lat: number; lon: number; time_zone?: string };
  return {
    id: api.id ?? null,
    name: api.name,
    lat: api.lat,
    lon: api.lon,
    timeZone: api.time_zone && api.time_zone !== 'UTC' ? api.time_zone : ZONE,
    platform: api.platform,
  };
}

export function apiRides(itinerary: Itinerary): Leg[] {
  return itinerary.legs.filter((leg) => leg.mode !== 'walk');
}

/** The connection a journey stores for an itinerary, with ride ids r1, r2, … (geometry left out). */
export function connectionFromItinerary(itinerary: Itinerary): Transport {
  let rideNumber = 0;
  const legs = itinerary.legs.map((leg): StoredLeg => {
    const api = leg as Leg & { distance_m?: number | null };
    const from = apiLegStop(leg.from);
    const to = apiLegStop(leg.to);
    if (leg.mode === 'walk') {
      return {
        kind: 'walk',
        from,
        to,
        distanceM: api.distance_m ?? null,
        minutes: Math.round((Date.parse(leg.to.scheduled) - Date.parse(leg.from.scheduled)) / 60_000),
      };
    }
    rideNumber += 1;
    return ride(
      `r${rideNumber}`,
      leg.trip_id ?? '',
      leg.line,
      from,
      to,
      inZone(leg.from.scheduled, from.timeZone),
      inZone(leg.to.scheduled, to.timeZone),
      { mode: leg.mode, headsign: leg.headsign, operator: leg.operator },
    );
  });
  return { kind: 'connection', legs };
}

/** Stop of a fixture stay, for a stored stop of an itinerary stop. */
function stayAt(id: string, stopValue: LegStop): Stay {
  return {
    id,
    name: stopValue.name,
    kind: stopValue.id ? 'stop' : 'point',
    lat: stopValue.lat,
    lon: stopValue.lon,
    timeZone: stopValue.timeZone,
    stop: stopValue.id
      ? {
          id: stopValue.id,
          name: stopValue.name,
          lat: stopValue.lat,
          lon: stopValue.lon,
          modes: [],
          time_zone: stopValue.timeZone,
        }
      : null,
    arrival: null,
    departure: null,
    nights: 0,
    sights: '',
  };
}

/** The journey "Save as my journey" creates for an itinerary (item 60). */
export function journeyFromItinerary(id: string, itinerary: Itinerary): StoredJourney {
  const transport = connectionFromItinerary(itinerary);
  const rides = storedRides(transport);
  const first = rides[0];
  const last = rides[rides.length - 1];
  const from = { ...stayAt('s1', first.from), departure: first.scheduledDeparture };
  const to = { ...stayAt('s2', last.to), arrival: last.scheduledArrival };
  return journey(id, `${first.from.name}${DASH}${last.to.name}`, [from, to], [transport]);
}

// Replayed answers (criteria "Determinism").

export interface HttpAnswer {
  http: number;
  body: unknown;
}

export interface TripStatusStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  scheduled_arrival: string | null;
  expected_arrival: string | null;
  scheduled_departure: string | null;
  expected_departure: string | null;
  time_zone: string;
  delay_minutes: number | null;
  delay_source: string | null;
  platform: string | null;
  cancelled: boolean;
  passed: boolean;
}

/** GET /api/v1/trips/{trip_id}/status. */
export interface RideStatus {
  trip_id: string;
  state: 'upcoming' | 'departed' | 'arrived' | 'cancelled';
  cancelled: boolean;
  real_time: boolean;
  ticket_url: string | null;
  boarding: TripStatusStop;
  exit: TripStatusStop;
}

export type StatusAnswer = RideStatus | HttpAnswer;

export interface Answers {
  /** By trip id; a list answers its entries in turn and then repeats the last one. Unknown trips get a 503. */
  statuses: Record<string, StatusAnswer | StatusAnswer[]>;
  journeys: Journeys | HttpAnswer | ((url: URL) => Journeys | HttpAnswer);
  departures: Departure[] | HttpAnswer | ((url: URL) => Departure[] | HttpAnswer);
}

export interface Replayed {
  /** Answers, which a test may change while it runs. */
  answers: Answers;
  statusRequests: { tripId: string; url: URL }[];
  journeysRequests: URL[];
  departuresRequests: URL[];
}

const UNAVAILABLE: HttpAnswer = {
  http: 503,
  body: {
    detail: 'The timetable is not available right now.',
    detail_code: 'hopwatch.timetable_unavailable',
    detail_params: {},
    field_errors: {},
  },
};

export function tripNotFound(tripId: string): HttpAnswer {
  return {
    http: 404,
    body: {
      detail: `Trip ${tripId} not found`,
      detail_code: 'hopwatch.trip_not_found',
      detail_params: { trip_id: tripId },
      field_errors: {},
    },
  };
}

function isHttp(answer: unknown): answer is HttpAnswer {
  return typeof answer === 'object' && answer !== null && 'http' in answer;
}

async function fulfil(route: Route, answer: unknown): Promise<void> {
  if (isHttp(answer)) await route.fulfill({ status: answer.http, json: answer.body });
  else await route.fulfill({ json: answer });
}

const STATUS_PATH = /^\/api\/v1\/trips\/([^/]+)\/status$/u;

/**
 * Answers every /api/v1/trips/{id}/status, /api/v1/journeys and /api/v1/departures request of the page from `answers`,
 * whatever the real time, and records the requests.
 */
export async function replay(page: Page, answers: Partial<Answers> = {}): Promise<Replayed> {
  const replayed: Replayed = {
    answers: {
      statuses: answers.statuses ?? {},
      journeys: answers.journeys ?? { itineraries: [], earlier_cursor: null, later_cursor: null },
      departures: answers.departures ?? [],
    },
    statusRequests: [],
    journeysRequests: [],
    departuresRequests: [],
  };
  const served = new Map<string, number>();
  await page.route(
    (url) => STATUS_PATH.test(url.pathname),
    async (route) => {
      const url = new URL(route.request().url());
      const tripId = decodeURIComponent(STATUS_PATH.exec(url.pathname)![1]);
      replayed.statusRequests.push({ tripId, url });
      const entry = replayed.answers.statuses[tripId];
      if (entry === undefined) return fulfil(route, UNAVAILABLE);
      if (!Array.isArray(entry)) return fulfil(route, entry);
      const index = served.get(tripId) ?? 0;
      served.set(tripId, index + 1);
      return fulfil(route, entry[Math.min(index, entry.length - 1)]);
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/journeys',
    async (route) => {
      const url = new URL(route.request().url());
      replayed.journeysRequests.push(url);
      const { journeys } = replayed.answers;
      return fulfil(route, typeof journeys === 'function' ? journeys(url) : journeys);
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/departures',
    async (route) => {
      const url = new URL(route.request().url());
      replayed.departuresRequests.push(url);
      const { departures } = replayed.answers;
      return fulfil(route, typeof departures === 'function' ? departures(url) : departures);
    },
  );
  return replayed;
}

function statusStop(
  legStopValue: LegStop,
  times: { scheduledArrival?: string; scheduledDeparture?: string },
  delay: number | null,
  values: Partial<TripStatusStop>,
): TripStatusStop {
  const shift = (iso: string | undefined) =>
    iso && delay !== null ? inZone(new Date(Date.parse(iso) + delay * 60_000).toISOString(), ZONE) : null;
  return {
    id: legStopValue.id ?? '',
    name: legStopValue.name,
    lat: legStopValue.lat,
    lon: legStopValue.lon,
    scheduled_arrival: times.scheduledArrival ?? null,
    expected_arrival: shift(times.scheduledArrival),
    scheduled_departure: times.scheduledDeparture ?? null,
    expected_departure: shift(times.scheduledDeparture),
    time_zone: ZONE,
    delay_minutes: delay,
    delay_source: delay === null ? null : 'realtime',
    platform: legStopValue.platform,
    cancelled: false,
    passed: false,
    ...values,
  };
}

export interface StatusOptions {
  /** Minutes late at both stops; `null` answers timetable times without real-time data. */
  delay?: number | null;
  /** Departure delay when it differs from the arrival delay. */
  departureDelay?: number | null;
  platform?: string | null;
  exitCancelled?: boolean;
}

/** A status of a stored ride in the given state. */
export function rideStatus(rideLeg: RideLeg, state: RideStatus['state'], options: StatusOptions = {}): RideStatus {
  const delay = options.delay === undefined ? 0 : options.delay;
  const departureDelay = options.departureDelay === undefined ? delay : options.departureDelay;
  const cancelled = state === 'cancelled';
  const realTime = delay !== null && state !== 'arrived';
  const boardingStop = { ...rideLeg.from, platform: options.platform ?? rideLeg.from.platform };
  return {
    trip_id: rideLeg.tripId,
    state,
    cancelled,
    real_time: realTime,
    ticket_url: null,
    boarding: statusStop(
      boardingStop,
      { scheduledDeparture: rideLeg.scheduledDeparture },
      realTime ? departureDelay : null,
      {
        passed: state === 'departed' || state === 'arrived',
        cancelled,
      },
    ),
    exit: statusStop(rideLeg.to, { scheduledArrival: rideLeg.scheduledArrival }, realTime ? delay : null, {
      passed: state === 'arrived',
      cancelled: cancelled || !!options.exitCancelled,
    }),
  };
}

/** A /api/v1/journeys answer of the given itineraries. */
export function journeysAnswer(...itineraries: Itinerary[]): Journeys {
  return { itineraries, earlier_cursor: null, later_cursor: null };
}

/** A one-ride itinerary between fixture stops; times are ISO with offset and answered in UTC as the API does. */
export function apiItinerary(
  id: string,
  tripId: string,
  mode: string,
  line: string,
  from: FixtureStopKey,
  to: FixtureStopKey,
  departure: string,
  arrival: string,
): Itinerary {
  const apiStop = (key: FixtureStopKey, time: string) => {
    const fixture = FIXTURE_STOPS[key];
    return {
      id: fixture.id,
      name: fixture.name,
      lat: fixture.lat,
      lon: fixture.lon,
      scheduled: new Date(time).toISOString().replace('.000Z', 'Z'),
      expected: null,
      time_zone: ZONE,
      platform: null,
    };
  };
  const leg = {
    mode,
    line,
    headsign: 'Jesenice',
    operator: null,
    trip_id: tripId,
    from: apiStop(from, departure),
    to: apiStop(to, arrival),
    delay_minutes: null,
    delay_source: null,
    intermediate_stops: [],
    geometry: [],
    distance_m: null,
    ticket_url: null,
  };
  return {
    id,
    scheduled_departure: leg.from.scheduled,
    expected_departure: null,
    scheduled_arrival: leg.to.scheduled,
    expected_arrival: null,
    duration_minutes: Math.round((Date.parse(arrival) - Date.parse(departure)) / 60_000),
    transfers: 0,
    legs: [leg as unknown as Leg],
  };
}

// Recorded fixtures of G item 83a.

/** A text, or an unanchored pattern matched against the whole text of the region. */
export type Expectation = string | { pattern: string };

export interface DelayFixture {
  name: string;
  description: string;
  now: string;
  geolocation: boolean;
  storage: StoredJourneys;
  statuses: Record<string, StatusAnswer>;
  journeys: Journeys | HttpAnswer;
  departures: Departure[];
  expect: {
    delayImpact: Expectation[];
    paidRide: Expectation[];
    offerButtons?: string[];
    journeysRequested?: boolean;
    /** `position` (from_lat/from_lon) or the stop id of `from_stop_id`. */
    searchFrom?: string;
    searchTo?: string;
  };
}

export const DELAY_FIXTURE_NAMES = [
  'holds',
  'missed-catch-up',
  'missed-alternative',
  'nothing-catches',
  'walkable',
  'paid-cancelled',
  'current-cancelled',
  'search-fails',
] as const;

export function delayFixture(name: (typeof DELAY_FIXTURE_NAMES)[number] | 'margin'): DelayFixture {
  const file = name === 'margin' ? 'my-journeys-margin.json' : `my-journeys-delay-${name}.json`;
  return { name, ...fixtureFile<Omit<DelayFixture, 'name'>>(file) };
}

export const DELAY_FIXTURES: DelayFixture[] = DELAY_FIXTURE_NAMES.map(delayFixture);

export interface ReportFixture {
  description: string;
  storage: StoredJourneys;
  fileName: string;
  csv: string;
}

export function reportFixture(): ReportFixture {
  return fixtureFile<ReportFixture>('my-journeys-report.json');
}

export function matcher(expectation: Expectation): string | RegExp {
  return typeof expectation === 'string' ? expectation : new RegExp(expectation.pattern, 'u');
}

// Page helpers.

/** The list "My journeys" on /journeys. */
export function myJourneysList(page: Page): Locator {
  return page.getByRole('list', { name: 'My journeys', exact: true });
}

/** The item of the list "My journeys" whose "Rename" button names the journey. */
export function journeyItem(page: Page, name: string): Locator {
  return myJourneysList(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `Rename ${name}`, exact: true }) });
}

/** Names of the listed journeys, in page order. */
export async function listedJourneys(page: Page): Promise<string[]> {
  // One snapshot: per-button locators wait for a button that a deletion removed in between.
  const labels = await myJourneysList(page)
    .getByRole('button', { name: /^Rename / })
    .evaluateAll((buttons) =>
      buttons.map((element) =>
        (element.getAttribute('aria-label') ?? (element as HTMLElement).innerText).replace(/\s+/g, ' ').trim(),
      ),
    );
  return labels.map((label) => label.replace(/^Rename /, ''));
}

export function dialog(page: Page, name: string): Locator {
  return page.getByRole('dialog', { name, exact: true });
}

export function region(scope: Page | Locator, name: string): Locator {
  return scope.getByRole('region', { name, exact: true });
}

export function heading(scope: Page | Locator, level: number, name: string): Locator {
  return scope.getByRole('heading', { level, name, exact: true });
}

export function button(scope: Page | Locator, name: string): Locator {
  return scope.getByRole('button', { name, exact: true });
}

/** The list "Stays and sections" of the journey page. */
export function routeList(page: Page): Locator {
  return page.getByRole('list', { name: 'Stays and sections', exact: true });
}

export function stayGroup(page: Page, n: number, name: string): Locator {
  return page.getByRole('group', { name: `Stay ${n}: ${name}`, exact: true });
}

export function sectionGroup(page: Page, n: number, from: string, to: string): Locator {
  return page.getByRole('group', { name: `Section ${n}: ${from} to ${to}`, exact: true });
}

/** Waits until the main list shows exactly these stays in this order. */
export async function expectStays(page: Page, names: string[]): Promise<void> {
  for (const [i, name] of names.entries()) await expect(stayGroup(page, i + 1, name)).toBeVisible();
  await expect(routeList(page).getByRole('group', { name: /^Stay \d+: / })).toHaveCount(names.length);
}

/** The combobox "Add a stay". */
export function addStayField(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Add a stay', exact: true });
}

/** Types into "Add a stay" and chooses the first option whose accessible name matches. */
export async function addStay(page: Page, text: string, option: RegExp): Promise<void> {
  const field = addStayField(page);
  await expect(field).toBeEnabled();
  await field.fill(text);
  const choice = page.getByRole('option', { name: option }).first();
  await expect(choice).toBeVisible();
  await choice.click();
}

/** Option names of a stop of the place search: "<name>, Stop" or "<name>, <area>, Stop". */
export function stopOption(name: string): RegExp {
  return new RegExp(`^${escapeRegExp(name)}, (?:[^,]+, )?Stop$`, 'u');
}

/** Asserts that a polite live region or a status message says `text` (the app-level region of item 103 among them). */
export async function expectAnnounced(page: Page, text: string | RegExp): Promise<void> {
  const normalise = (value: string) => value.replace(/\s+/g, ' ').trim();
  await expect
    .poll(
      async () =>
        (await page.locator('[aria-live="polite"], [role="status"]').allTextContents())
          .map(normalise)
          .some((value) => (typeof text === 'string' ? value.includes(text) : text.test(value))),
      { message: `a live region says ${String(text)}` },
    )
    .toBe(true);
}

/** True when the element or one of its ancestors is a live region. */
export async function inLiveRegion(locator: Locator): Promise<boolean> {
  return locator.evaluate(
    (element) => !!element.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]'),
  );
}

/** Waits until focus is inside `locator` (or on it). */
export async function expectFocusWithin(locator: Locator, message?: string): Promise<void> {
  await expect
    .poll(() => locator.evaluate((element) => element.contains(document.activeElement)), { message })
    .toBe(true);
}

/** Whether `first` precedes `second` in the document. */
export async function precedes(first: Locator, second: Locator): Promise<boolean> {
  return first.evaluate(
    (element, other) => !!(element.compareDocumentPosition(other!) & Node.DOCUMENT_POSITION_FOLLOWING),
    await second.elementHandle(),
  );
}

/** Text of an element including visually hidden parts, whitespace collapsed. */
export async function fullText(locator: Locator): Promise<string> {
  return (await locator.evaluate((element) => element.textContent ?? '')).replace(/\s+/g, ' ').trim();
}

/** A text field of a dialog, as a textbox or a spinbutton. */
export function field(scope: Locator, name: string): Locator {
  return scope.getByRole('textbox', { name, exact: true }).or(scope.getByRole('spinbutton', { name, exact: true }));
}

/** The time part of a date and time field ("<label> Time", as the planner's "Depart at"). */
export function timeOf(scope: Locator, label: string): Locator {
  return scope.getByRole('combobox', { name: `${label} Time`, exact: true });
}

/** Sets the time part of a date and time field, keeping its date. */
export async function setTimeOf(scope: Locator, label: string, hhmm: string): Promise<void> {
  const time = timeOf(scope, label);
  await expect(time).toBeVisible();
  await time.fill(hhmm);
  await time.press('Tab');
}

/** The status message area of the page with this text. */
export function status(page: Page, text: string | RegExp): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

/** Fills the device storage up to about `slack` free characters with a filler key. */
export async function fillStorage(page: Page, slack: number): Promise<void> {
  await page.evaluate((free) => {
    const key = 'e2e.filler';
    window.localStorage.removeItem(key);
    let size = 1;
    // Grows the filler to the quota, then gives back `free` characters.
    for (;;) {
      try {
        window.localStorage.setItem(key, 'x'.repeat(size * 2));
        size *= 2;
      } catch {
        break;
      }
    }
    let step = size;
    while (step >= 1) {
      try {
        window.localStorage.setItem(key, 'x'.repeat(size + step));
        size += step;
      } catch {
        // Too large; try a smaller step.
      }
      step = Math.floor(step / 2);
    }
    window.localStorage.setItem(key, 'x'.repeat(Math.max(0, size - free)));
  }, slack);
}
