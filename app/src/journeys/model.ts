import type { Itinerary, LegStop, RideStatus } from '../api/hop-api';
import { knownZone, toZonedIso } from '../composables/time-zone';

import {
  type Alternative,
  type ConnectionLeg,
  type Journey,
  type JourneyLegStop,
  type OtherTransport,
  type RideLeg,
  type RouteRef,
  type Section,
  type Stay,
  type StayKind,
  type StayStop,
  type RideRealisation,
  type WalkLeg,
  type WalkTransport,
  GEOMETRY_DECIMALS,
  MAX_GEOMETRY_POINTS,
  MAX_NIGHTS,
} from './types';

/** Pure rules of journeys: no storage, no requests, no texts. Times are milliseconds since the epoch. */

export interface LatLon {
  lat: number;
  lon: number;
}

/** Trip statuses of rides, by ride id; a ride without an answer is absent. */
export type RideStatuses = Readonly<Record<string, RideStatus | undefined>>;

/** A time with the zone it is shown in (undefined: the device zone). */
export interface ZonedTime {
  iso: string;
  zone: string | undefined;
}

/** A ride and where it lies in a journey. */
export interface RideLocation {
  route: RouteRef;
  sectionId: string;
  /** Index of the ride in its section's legs. */
  legIndex: number;
  ride: RideLeg;
}

export interface SectionRef {
  route: RouteRef;
  sectionId: string;
}

/** Where a new stay or pair of stays goes: before `index` of the route's stays (`stays.length`: at the end). */
export interface BestFitPosition {
  index: number;
  /** Growth of the route's straight-line length in metres. */
  addedM: number;
}

/** The derived name of an alternative; the page formats it with the locale's list format. */
export type AlternativeName =
  { kind: 'skip'; stays: string[] } | { kind: 'via'; stays: string[] } | { kind: 'otherWay'; from: string; to: string };

/** A line-up problem of a section; names are stay or stop names, times as shown. */
export type LineUpProblem =
  | { kind: 'gapStart'; route: RouteRef; sectionId: string; stop: string; stay: string }
  | { kind: 'gapEnd'; route: RouteRef; sectionId: string; stop: string; stay: string }
  | {
      kind: 'overlap';
      route: RouteRef;
      sectionId: string;
      departure: ZonedTime;
      previousFrom: string;
      previousArrival: ZonedTime;
    }
  | {
      kind: 'lateArrival';
      route: RouteRef;
      sectionId: string;
      arrival: ZonedTime;
      stay: string;
      stayDeparture: ZonedTime;
    };

/** How a connection's ends match the stays of a journey. */
export interface ConnectionMatch {
  /** The empty section the connection fills: main route first, then alternatives in stored order. */
  fill: SectionRef | null;
  /** The main stay the connection's start matches, else null. */
  startStayId: string | null;
  /** The main stay the connection's end matches, else null. */
  endStayId: string | null;
  /** False when both ends match main stays that are not consecutive ("New stays" disabled). */
  newStaysAllowed: boolean;
  /** Defaults of "Leaves from" and "Rejoins at": the main stays nearest to the first boarding and last exit stop. */
  nearestFromStayId: string | null;
  nearestToStayId: string | null;
}

/** The current item of an active journey; times are expected when known, else scheduled or own. */
export type CurrentItem =
  | {
      kind: 'ride';
      sectionId: string;
      ride: RideLeg;
      departure: number;
      arrival: number;
      underWay: boolean;
    }
  | {
      kind: 'transport';
      sectionId: string;
      transport: WalkTransport | OtherTransport;
      departure: number;
      arrival: number;
      underWay: boolean;
    };

export interface CurrentState {
  current: CurrentItem | null;
  /** The previous ride, for 10 minutes after its arrival while the current item has not begun. */
  arrived: { sectionId: string; ride: RideLeg; arrival: number } | null;
  /** No item is left: "All rides of this journey have arrived." */
  done: boolean;
}

/** A transfer between two rides. */
export interface Transfer {
  /** The first ride's exit stop. */
  exitStop: JourneyLegStop;
  /** The second ride's boarding stop; differs from `exitStop` when the stops are not the same. */
  boardingStop: JourneyLegStop;
  from: RideLocation;
  to: RideLocation;
  /** Minutes of the walk legs between the two rides. */
  walkMinutes: number;
  /** Departure of the second − arrival of the first − walk minutes; expected times when known. */
  minutes: number;
}

export type ComingUpItem =
  | { kind: 'transfer'; transfer: Transfer; missed: boolean }
  | { kind: 'stay'; stay: Stay; arrival: ZonedTime | null; nights: number };

/** One line of "Delay impact". */
export type TransferMargin =
  | { kind: 'margin'; transfer: Transfer; minutes: number }
  | { kind: 'missed'; transfer: Transfer; minutes: number }
  | { kind: 'cancelled'; transfer: Transfer }
  | { kind: 'dependsOnMissed'; transfer: Transfer };

export interface DelayImpact {
  /** Line-up problems from the current section on switch the advice off. */
  off: boolean;
  /** The current ride is cancelled or marked missed: "<ride> from <boarding stop>: missed". */
  currentMissed: RideLocation | null;
  margins: TransferMargin[];
  /** "<from stay> to <to stay>" names of an untimed walk/hike that ends the list, else null. */
  untimedSection: { from: string; to: string } | null;
}

/** "Your paid ride" and how to reach it. */
export type PaidRideSearch =
  | { kind: 'reachable'; paidRide: RideLocation; departure: number }
  | { kind: 'cancelled'; paidRide: RideLocation }
  | {
      kind: 'catchUp';
      paidRide: RideLocation;
      /** Expected (else scheduled) departure of the paid ride. */
      departure: number;
      /** Start of the search: the current ride's exit stop, the device position or the boarding stop. */
      start: { kind: 'stop'; stop: JourneyLegStop } | { kind: 'position'; lat: number; lon: number };
      startTime: number;
      /** The catch-up must arrive by this time: departure − 2 min. */
      deadline: number;
      /** `same`: the start is the boarding stop; `walk`: walkable; `search`: a planner search; `noStop`: none. */
      candidate:
        | { kind: 'same'; catches: boolean }
        | { kind: 'walk'; minutes: number }
        | { kind: 'search'; toStopId: string }
        | { kind: 'noStop' };
      /** The current ride (on board) or the cancelled or missed ride the rider is not on. */
      current?: RideLocation;
      /** The rider is on `current` and the search starts at its exit stop. */
      onBoard?: boolean;
    };

/** An alternative the rider can still reach after missing a ride. */
export interface ReachableAlternative {
  alternativeId: string;
  /** First departure of the alternative. */
  departure: number;
}

/** What decides whether an alternative is reachable after a missed ride. */
export type ReachabilityCheck =
  | { kind: 'direct'; alternativeId: string; departure: number; reachable: boolean }
  | {
      kind: 'search';
      alternativeId: string;
      fromStopId: string;
      toStopId: string;
      /** The search's itinerary must arrive by this time: first departure − 2 min. */
      deadline: number;
      departure: number;
    }
  | { kind: 'none'; alternativeId: string };

/** A new stay before it gets an id. */
export interface StayDraft {
  name: string;
  kind: StayKind;
  lat: number;
  lon: number;
  timeZone?: string;
  stop: StayStop | null;
  arrival?: string | null;
  departure?: string | null;
  nights?: number;
  sights?: string;
}

/** A new alternative before it gets ids: `sections` has one transport per section, `stays.length + 1` entries. */
export interface AlternativeDraft {
  fromStayId: string;
  toStayId: string;
  stays: StayDraft[];
  sections: (Section['transport'] | null)[];
}

const EARTH_RADIUS_M = 6371008.8;
const ID_MATCH_DISTANCE_M = 500;

/** Great-circle distance in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A zone usable for a stay: known to the browser and not `UTC`, unless `UTC` is the device zone. */
export function usableZone(zone: string | null | undefined): string | undefined {
  const known = knownZone(zone);
  if (!known) return undefined;
  if (known === 'UTC' && Intl.DateTimeFormat().resolvedOptions().timeZone !== 'UTC') return undefined;
  return known;
}

/** The zone of a new stay: the first usable of the candidates (leg, stop, place), else undefined (device zone). */
export function chooseStayZone(...candidates: (string | null | undefined)[]): string | undefined {
  for (const candidate of candidates) {
    const zone = usableZone(candidate);
    if (zone) return zone;
  }
  return undefined;
}

/** The zone a stay's times are shown in; undefined: the device zone. */
export function stayZone(stay: Pick<Stay, 'timeZone'>): string | undefined {
  return usableZone(stay.timeZone);
}

/** Whether `stop` matches `stay`: same id as the stay's stop, or within 500 m of the stay. */
export function stopMatchesStay(stop: Pick<JourneyLegStop, 'id' | 'lat' | 'lon'>, stay: Stay): boolean {
  if (stop.id !== null && stay.stop?.id === stop.id) return true;
  return distanceM(stop, stay) <= ID_MATCH_DISTANCE_M;
}

/** The ride legs of `legs`. */
export function ridesOf(legs: readonly ConnectionLeg[]): RideLeg[] {
  return legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
}

/** The stays of a route in order: the main stays, or `from`, the alternative's stays and `to`. */
export function routeStays(journey: Journey, route: RouteRef): Stay[] {
  if (route.kind === 'main') return journey.stays;
  const alternative = journey.alternatives.find((entry) => entry.id === route.alternativeId);
  if (!alternative) return [];
  const from = journey.stays.find((stay) => stay.id === alternative.fromStayId);
  const to = journey.stays.find((stay) => stay.id === alternative.toStayId);
  return from && to ? [from, ...alternative.stays, to] : [];
}

/** The sections of a route in order. */
export function routeSections(journey: Journey, route: RouteRef): Section[] {
  if (route.kind === 'main') return journey.sections;
  return journey.alternatives.find((entry) => entry.id === route.alternativeId)?.sections ?? [];
}

/** Every ride of the main route in order. */
export function mainRides(journey: Journey): RideLocation[] {
  return sectionRides(journey.sections, { kind: 'main' });
}

/** Every ride of the journey: main route first, then the alternatives in stored order. */
export function allRides(journey: Journey): RideLocation[] {
  return [
    ...mainRides(journey),
    ...journey.alternatives.flatMap((alternative) =>
      sectionRides(alternative.sections, { kind: 'alternative', alternativeId: alternative.id }),
    ),
  ];
}

function sectionRides(sections: readonly Section[], route: RouteRef): RideLocation[] {
  const result: RideLocation[] = [];
  for (const section of sections) {
    if (section.transport?.kind !== 'connection') continue;
    section.transport.legs.forEach((leg, legIndex) => {
      if (leg.kind === 'ride') result.push({ route, sectionId: section.id, legIndex, ride: leg });
    });
  }
  return result;
}

/** The ride `rideId` of the main route or an alternative, else null. */
export function findRide(journey: Journey, rideId: string): RideLocation | null {
  return allRides(journey).find((entry) => entry.ride.id === rideId) ?? null;
}

/** The default name of a journey saved from a connection: "<first boarding stop> – <last exit stop>". */
export function connectionJourneyName(legs: readonly ConnectionLeg[]): string {
  const rides = ridesOf(legs);
  const first = rides[0] ?? legs[0];
  const last = rides[rides.length - 1] ?? legs[legs.length - 1];
  return `${first.from.name} – ${last.to.name}`;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
/** A stop within this distance of another is the same place for the paid-ride search. */
const SAME_STOP_DISTANCE_M = 50;
/** Rule b of the paid-ride search: a boarding stop within this distance is walked to. */
const WALKABLE_DISTANCE_M = 1000;
const WALK_SPEED_M_PER_S = 1.2;
const WALK_DETOUR_FACTOR = 1.3;
/** Margin a catch-up needs before the paid ride's departure. */
const CATCH_MARGIN_MS = 2 * MINUTE_MS;
const ARRIVED_SHOWN_MS = 10 * MINUTE_MS;

/* ------------------------------------------------------------------------------------------------------------ */
/* Stored connections                                                                                            */
/* ------------------------------------------------------------------------------------------------------------ */

/** The realisation of a new ride: every flag false, no prices or actual times. */
export function defaultRealisation(): RideRealisation {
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
  };
}

function planarDistance(point: [number, number], start: [number, number], end: [number, number]): number {
  const scale = Math.cos((start[0] * Math.PI) / 180);
  const [px, py] = [point[1] * scale, point[0]];
  const [ax, ay] = [start[1] * scale, start[0]];
  const [bx, by] = [end[1] * scale, end[0]];
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

interface Span {
  start: number;
  end: number;
  index: number;
  distance: number;
}

function farthestPoint(points: [number, number][], start: number, end: number): Span {
  let index = -1;
  let distance = -1;
  for (let i = start + 1; i < end; i += 1) {
    const d = planarDistance(points[i], points[start], points[end]);
    if (d > distance) {
      distance = d;
      index = i;
    }
  }
  return { start, end, index, distance };
}

/**
 * The path rounded to `GEOMETRY_DECIMALS` decimals without repeated points, reduced to at most `max` points: the
 * first and last point and those farthest from the simplified line (Douglas–Peucker order).
 */
export function reduceGeometry(points: readonly [number, number][], max = MAX_GEOMETRY_POINTS): [number, number][] {
  const factor = 10 ** GEOMETRY_DECIMALS;
  const round = (value: number) => Math.round(value * factor) / factor;
  const rounded: [number, number][] = [];
  for (const [lat, lon] of points) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const point: [number, number] = [round(lat), round(lon)];
    const last = rounded[rounded.length - 1];
    if (!last || last[0] !== point[0] || last[1] !== point[1]) rounded.push(point);
  }
  if (rounded.length <= max) return rounded;
  if (max < 2) return rounded.slice(0, Math.max(0, max));
  const keep = new Set([0, rounded.length - 1]);
  const spans = [farthestPoint(rounded, 0, rounded.length - 1)];
  while (keep.size < max && spans.length) {
    let best = 0;
    for (let i = 1; i < spans.length; i += 1) if (spans[i].distance > spans[best].distance) best = i;
    const [span] = spans.splice(best, 1);
    keep.add(span.index);
    if (span.index - span.start > 1) spans.push(farthestPoint(rounded, span.start, span.index));
    if (span.end - span.index > 1) spans.push(farthestPoint(rounded, span.index, span.end));
  }
  return [...keep].sort((a, b) => a - b).map((index) => rounded[index]);
}

/** A stop of a planner leg as stored; a `UTC` or unknown zone is stored as null. */
export function journeyLegStop(stop: LegStop): JourneyLegStop {
  return {
    id: stop.id || null,
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    timeZone: usableZone(stop.time_zone) ?? null,
    platform: stop.platform ?? null,
  };
}

/** `iso` as ISO 8601 local time in `zone` (else the device zone) with that zone's offset. */
export function zonedIso(iso: string, zone: string | null | undefined): string {
  return toZonedIso(new Date(iso), usableZone(zone));
}

/** Whether every ride of the itinerary has a trip id; a stored ride without one drops its connection on reading. */
export function itineraryStorable(itinerary: Itinerary): boolean {
  return itinerary.legs.every((leg) => leg.mode === 'walk' || !!leg.trip_id);
}

/**
 * The legs of a planner itinerary as stored: times with each stop's offset, new ride ids from `newId`,
 * plan times = timetable times, the default realisation, geometry reduced (`geometry: false` stores none).
 */
export function connectionFromItinerary(
  itinerary: Itinerary,
  newId: () => string,
  options: { geometry?: boolean } = {},
): ConnectionLeg[] {
  return itinerary.legs.map((leg): ConnectionLeg => {
    const from = journeyLegStop(leg.from);
    const to = journeyLegStop(leg.to);
    if (leg.mode === 'walk') {
      const minutes = Math.round((Date.parse(leg.to.scheduled) - Date.parse(leg.from.scheduled)) / MINUTE_MS);
      return {
        kind: 'walk',
        from,
        to,
        distanceM: leg.distance_m === null ? null : Math.round(leg.distance_m),
        minutes: Number.isFinite(minutes) ? Math.max(0, minutes) : 0,
      };
    }
    const scheduledDeparture = zonedIso(leg.from.scheduled, from.timeZone);
    const scheduledArrival = zonedIso(leg.to.scheduled, to.timeZone);
    return {
      kind: 'ride',
      id: newId(),
      tripId: leg.trip_id ?? '',
      mode: leg.mode,
      line: leg.line,
      headsign: leg.headsign,
      operator: leg.operator ? { ...leg.operator } : null,
      from,
      to,
      scheduledDeparture,
      scheduledArrival,
      ticketUrl: leg.ticket_url,
      geometry: options.geometry === false ? [] : reduceGeometry(leg.geometry),
      plan: { departure: scheduledDeparture, arrival: scheduledArrival, price: null },
      realisation: defaultRealisation(),
    };
  });
}

/** A new stay at a leg stop: kind `stop`, or `point` for a stop without id. */
export function stayDraftFromLegStop(
  stop: JourneyLegStop,
  mode: RideLeg['mode'] | null,
  times: { arrival?: string | null; departure?: string | null } = {},
): StayDraft {
  const timeZone = chooseStayZone(stop.timeZone);
  return {
    name: stop.name,
    kind: stop.id ? 'stop' : 'point',
    lat: stop.lat,
    lon: stop.lon,
    ...(timeZone ? { timeZone } : {}),
    stop: stop.id
      ? {
          id: stop.id,
          name: stop.name,
          lat: stop.lat,
          lon: stop.lon,
          modes: mode ? [mode] : [],
          ...(stop.timeZone ? { time_zone: stop.timeZone } : {}),
        }
      : null,
    arrival: times.arrival ?? null,
    departure: times.departure ?? null,
    nights: 0,
    sights: '',
  };
}

/** The first boarding and last exit stop of a connection: its first and last ride's, else its first and last leg's. */
export function connectionEnds(
  legs: readonly ConnectionLeg[],
): { boarding: JourneyLegStop; exit: JourneyLegStop } | null {
  if (!legs.length) return null;
  const rides = ridesOf(legs);
  return {
    boarding: (rides[0] ?? legs[0]).from,
    exit: (rides[rides.length - 1] ?? legs[legs.length - 1]).to,
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Positions and names                                                                                           */
/* ------------------------------------------------------------------------------------------------------------ */

function insertionGrowth(stays: readonly LatLon[], index: number, inserted: readonly LatLon[]): number {
  let inner = 0;
  for (let i = 1; i < inserted.length; i += 1) inner += distanceM(inserted[i - 1], inserted[i]);
  const before = stays[index - 1];
  const after = stays[index];
  const first = inserted[0];
  const last = inserted[inserted.length - 1];
  return (
    inner +
    (before ? distanceM(before, first) : 0) +
    (after ? distanceM(last, after) : 0) -
    (before && after ? distanceM(before, after) : 0)
  );
}

function bestInsertion(
  stays: readonly LatLon[],
  inserted: readonly LatLon[],
  first: number,
  last: number,
): BestFitPosition {
  let best: BestFitPosition = { index: first, addedM: Infinity };
  for (let index = first; index <= last; index += 1) {
    const addedM = insertionGrowth(stays, index, inserted);
    // A tie takes the later position.
    if (addedM <= best.addedM) best = { index, addedM };
  }
  return best.addedM === Infinity ? { index: first, addedM: 0 } : best;
}

/**
 * Where one new stay grows the route's straight-line length least, comparing every position including
 * first and last; a tie takes the later position. `range` (indices into `stays`, an alternative's `from` and `to`)
 * limits the positions to between them.
 */
export function bestFitPosition(
  stays: readonly LatLon[],
  point: LatLon,
  range?: { first: number; last: number },
): BestFitPosition {
  if (range) return bestInsertion(stays, [point], range.first + 1, range.last);
  return bestInsertion(stays, [point], 0, stays.length);
}

/** Where two consecutive new stays `first`, `second` grow the route's length least ("New stays"). */
export function bestFitPairPosition(stays: readonly LatLon[], first: LatLon, second: LatLon): BestFitPosition {
  return bestInsertion(stays, [first, second], 0, stays.length);
}

function stayIndex(journey: Journey, stayId: string): number {
  return journey.stays.findIndex((stay) => stay.id === stayId);
}

/** The main stays an alternative bypasses: those strictly between its `from` and `to`. */
export function bypassedMainStays(journey: Journey, fromStayId: string, toStayId: string): Stay[] {
  const from = stayIndex(journey, fromStayId);
  const to = stayIndex(journey, toStayId);
  return from >= 0 && to > from ? journey.stays.slice(from + 1, to) : [];
}

/**
 * The derived name of an alternative: "Via" its own stays, else "Skip" the bypassed main stays, else
 * "Other way" between `from` and `to`.
 */
export function alternativeName(journey: Journey, alternative: Alternative): AlternativeName {
  if (alternative.stays.length) return { kind: 'via', stays: alternative.stays.map((stay) => stay.name) };
  const bypassed = bypassedMainStays(journey, alternative.fromStayId, alternative.toStayId);
  if (bypassed.length) return { kind: 'skip', stays: bypassed.map((stay) => stay.name) };
  const name = (id: string) => journey.stays.find((stay) => stay.id === id)?.name ?? '';
  return { kind: 'otherWay', from: name(alternative.fromStayId), to: name(alternative.toStayId) };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Matching connections and line-up                                                                              */
/* ------------------------------------------------------------------------------------------------------------ */

/** Whether the connection starts at `stay`: its first leg's `from` or its first ride's boarding stop. */
export function connectionStartsAt(legs: readonly ConnectionLeg[], stay: Stay): boolean {
  if (!legs.length) return false;
  const ride = ridesOf(legs)[0];
  return stopMatchesStay(legs[0].from, stay) || (!!ride && stopMatchesStay(ride.from, stay));
}

/** Whether the connection ends at `stay`: its last leg's `to` or its last ride's exit stop. */
export function connectionEndsAt(legs: readonly ConnectionLeg[], stay: Stay): boolean {
  if (!legs.length) return false;
  const rides = ridesOf(legs);
  const ride = rides[rides.length - 1];
  return stopMatchesStay(legs[legs.length - 1].to, stay) || (!!ride && stopMatchesStay(ride.to, stay));
}

function matchDistance(stop: JourneyLegStop, stay: Stay): number {
  return stop.id !== null && stay.stop?.id === stop.id ? 0 : distanceM(stop, stay);
}

function nearestStay(stays: readonly Stay[], stop: JourneyLegStop, only?: (stay: Stay) => boolean): Stay | null {
  let best: Stay | null = null;
  let bestDistance = Infinity;
  for (const stay of stays) {
    if (only && !only(stay)) continue;
    const distance = matchDistance(stop, stay);
    if (distance < bestDistance) {
      best = stay;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * How the connection's ends match the journey's stays. Of several matching main stays the
 * nearest is taken (a matching stop id counts as distance 0).
 */
export function matchConnection(journey: Journey, legs: readonly ConnectionLeg[]): ConnectionMatch {
  const ends = connectionEnds(legs);
  if (!ends) {
    return {
      fill: null,
      startStayId: null,
      endStayId: null,
      newStaysAllowed: true,
      nearestFromStayId: null,
      nearestToStayId: null,
    };
  }
  const routes: RouteRef[] = [
    { kind: 'main' },
    ...journey.alternatives.map((alternative): RouteRef => ({ kind: 'alternative', alternativeId: alternative.id })),
  ];
  let fill: SectionRef | null = null;
  for (const route of routes) {
    const stays = routeStays(journey, route);
    const sections = routeSections(journey, route);
    const index = sections.findIndex(
      (section, i) =>
        section.transport === null &&
        !!stays[i + 1] &&
        connectionStartsAt(legs, stays[i]) &&
        connectionEndsAt(legs, stays[i + 1]),
    );
    if (index >= 0) {
      fill = { route, sectionId: sections[index].id };
      break;
    }
  }
  const start = nearestStay(journey.stays, ends.boarding, (stay) => connectionStartsAt(legs, stay));
  const end = nearestStay(journey.stays, ends.exit, (stay) => connectionEndsAt(legs, stay));
  const startIndex = start ? stayIndex(journey, start.id) : -1;
  const endIndex = end ? stayIndex(journey, end.id) : -1;
  return {
    fill,
    startStayId: start?.id ?? null,
    endStayId: end?.id ?? null,
    newStaysAllowed: !(start && end) || endIndex === startIndex + 1,
    nearestFromStayId: nearestStay(journey.stays, ends.boarding)?.id ?? null,
    nearestToStayId: nearestStay(journey.stays, ends.exit)?.id ?? null,
  };
}

interface PlannedTimes {
  departure: ZonedTime | null;
  arrival: ZonedTime | null;
}

function zoned(iso: string | null | undefined, zone: string | null | undefined): ZonedTime | null {
  return iso && Number.isFinite(Date.parse(iso)) ? { iso, zone: usableZone(zone) } : null;
}

/** Plan times of a section's transport (conventions: plan times, own times of walks and other transport). */
function plannedTimes(section: Section, from: Stay | undefined, to: Stay | undefined): PlannedTimes {
  const transport = section.transport;
  if (!transport) return { departure: null, arrival: null };
  if (transport.kind === 'connection') {
    const rides = ridesOf(transport.legs);
    const first = rides[0];
    const last = rides[rides.length - 1];
    return {
      departure: first ? zoned(first.plan.departure, first.from.timeZone) : null,
      arrival: last ? zoned(last.plan.arrival, last.to.timeZone) : null,
    };
  }
  return {
    departure: zoned(transport.departure, from?.timeZone),
    arrival: zoned(transport.arrival, to?.timeZone),
  };
}

function routeLineUpProblems(journey: Journey, route: RouteRef): LineUpProblem[] {
  const stays = routeStays(journey, route);
  const sections = routeSections(journey, route);
  const lastMainStayId = journey.stays[journey.stays.length - 1]?.id;
  const problems: LineUpProblem[] = [];
  let previous: { times: PlannedTimes; from: Stay } | null = null;
  sections.forEach((section, index) => {
    const from = stays[index];
    const to = stays[index + 1];
    if (!from || !to) return;
    const transport = section.transport;
    if (transport?.kind === 'connection' && transport.legs.length) {
      const ends = connectionEnds(transport.legs);
      if (ends && !connectionStartsAt(transport.legs, from)) {
        problems.push({ kind: 'gapStart', route, sectionId: section.id, stop: ends.boarding.name, stay: from.name });
      }
      if (ends && !connectionEndsAt(transport.legs, to)) {
        problems.push({ kind: 'gapEnd', route, sectionId: section.id, stop: ends.exit.name, stay: to.name });
      }
    }
    const times = plannedTimes(section, from, to);
    if (previous?.times.arrival && times.departure) {
      if (Date.parse(times.departure.iso) < Date.parse(previous.times.arrival.iso)) {
        problems.push({
          kind: 'overlap',
          route,
          sectionId: section.id,
          departure: times.departure,
          previousFrom: previous.from.name,
          previousArrival: previous.times.arrival,
        });
      }
    }
    // The last main stay's departure is not used.
    if (times.arrival && to.departure && to.id !== lastMainStayId) {
      if (Date.parse(times.arrival.iso) > Date.parse(to.departure)) {
        problems.push({
          kind: 'lateArrival',
          route,
          sectionId: section.id,
          arrival: times.arrival,
          stay: to.name,
          stayDeparture: { iso: to.departure, zone: stayZone(to) },
        });
      }
    }
    previous = transport ? { times, from } : null;
  });
  return problems;
}

/**
 * Line-up problems of the main route, then of every alternative in stored order, using plan times only.
 * Missing transport is not a problem; an overlap compares a section with the previous section of the same route.
 */
export function lineUpProblems(journey: Journey): LineUpProblem[] {
  return [
    ...routeLineUpProblems(journey, { kind: 'main' }),
    ...journey.alternatives.flatMap((alternative) =>
      routeLineUpProblems(journey, { kind: 'alternative', alternativeId: alternative.id }),
    ),
  ];
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Dates                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * The dates of the list item: from the earliest of the first stay's departure and the first main ride's
 * planned departure to the latest of the last stay's arrival and the last main ride's planned arrival, each with
 * its zone; one side alone stands for both; null when there is none.
 */
export function journeyDateRange(journey: Journey): { start: ZonedTime; end: ZonedTime } | null {
  const stays = journey.stays;
  const rides = mainRides(journey).map((entry) => entry.ride);
  const firstStay = stays.length > 1 ? stays[0] : undefined;
  const lastStay = stays.length > 1 ? stays[stays.length - 1] : undefined;
  const firstRide = rides[0];
  const lastRide = rides[rides.length - 1];
  const starts = [
    firstStay ? zoned(firstStay.departure, firstStay.timeZone) : null,
    firstRide ? zoned(firstRide.plan.departure, firstRide.from.timeZone) : null,
  ].filter((time): time is ZonedTime => time !== null);
  const ends = [
    lastStay ? zoned(lastStay.arrival, lastStay.timeZone) : null,
    lastRide ? zoned(lastRide.plan.arrival, lastRide.to.timeZone) : null,
  ].filter((time): time is ZonedTime => time !== null);
  const earliest = starts.reduce<ZonedTime | null>(
    (best, time) => (!best || Date.parse(time.iso) < Date.parse(best.iso) ? time : best),
    null,
  );
  const latest = ends.reduce<ZonedTime | null>(
    (best, time) => (!best || Date.parse(time.iso) > Date.parse(best.iso) ? time : best),
    null,
  );
  const start = earliest ?? latest;
  const end = latest ?? earliest;
  return start && end ? { start, end } : null;
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** Days since the epoch of the calendar date of `instant` in `zone` (else the device zone). */
export function calendarDay(instant: number, zone: string | undefined): number {
  const key = zone ?? '';
  let format = dayFormatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    if (zone) dayFormatters.set(key, format);
  }
  const parts: Record<string, number> = {};
  for (const part of format.formatToParts(instant)) if (part.type !== 'literal') parts[part.type] = Number(part.value);
  return Math.round(Date.UTC(parts.year, parts.month - 1, parts.day) / (24 * HOUR_MS));
}

/** Calendar nights between `arrival` and `departure` in `zone`, 0–365; 0 when either is malformed. */
export function nightsBetween(arrival: string, departure: string, zone: string | undefined): number {
  const start = Date.parse(arrival);
  const end = Date.parse(departure);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  const zoneUsed = usableZone(zone);
  const nights = calendarDay(end, zoneUsed) - calendarDay(start, zoneUsed);
  return Math.max(0, Math.min(MAX_NIGHTS, nights));
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Statuses and the items of the main route                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */

/** Departure of a ride for delay advice: the trip status's expected departure when polled, else the scheduled one. */
export function expectedDeparture(ride: RideLeg, statuses: RideStatuses): number {
  const expected = statuses[ride.id]?.boarding.expected_departure;
  return Date.parse(expected ?? ride.scheduledDeparture);
}

/** Arrival of a ride for delay advice: the trip status's expected arrival when polled, else the scheduled one. */
export function expectedArrival(ride: RideLeg, statuses: RideStatuses): number {
  const expected = statuses[ride.id]?.exit.expected_arrival;
  return Date.parse(expected ?? ride.scheduledArrival);
}

/** The ride is cancelled: marked so, or its status says the ride or its boarding stop is cancelled. */
export function isRideCancelled(ride: RideLeg, statuses: RideStatuses): boolean {
  const status = statuses[ride.id];
  return (
    ride.realisation.cancelled || !!status?.cancelled || status?.state === 'cancelled' || !!status?.boarding.cancelled
  );
}

/** Cancelled rides, rides marked missed and rides no longer in the timetable are never current. */
function isSkipped(ride: RideLeg, statuses: RideStatuses): boolean {
  return isRideCancelled(ride, statuses) || ride.realisation.missed || ride.realisation.notInTimetable;
}

type RouteItem =
  | {
      kind: 'ride';
      sectionIndex: number;
      location: RideLocation;
      departure: number;
      arrival: number;
      skipped: boolean;
      underWay: boolean;
      finished: boolean;
    }
  | {
      kind: 'transport';
      sectionIndex: number;
      section: Section;
      transport: WalkTransport | OtherTransport;
      departure: number;
      arrival: number;
      skipped: false;
      underWay: boolean;
      finished: boolean;
    };

/** The rides and timed walk/hike or other-transport sections of the main route in order. */
function mainItems(journey: Journey, now: number, statuses: RideStatuses): RouteItem[] {
  const items: RouteItem[] = [];
  journey.sections.forEach((section, sectionIndex) => {
    const transport = section.transport;
    if (!transport) return;
    if (transport.kind === 'connection') {
      transport.legs.forEach((leg, legIndex) => {
        if (leg.kind !== 'ride') return;
        const departure = expectedDeparture(leg, statuses);
        const arrival = expectedArrival(leg, statuses);
        const state = statuses[leg.id]?.state;
        const skipped = isSkipped(leg, statuses);
        items.push({
          kind: 'ride',
          sectionIndex,
          location: { route: { kind: 'main' }, sectionId: section.id, legIndex, ride: leg },
          departure,
          arrival,
          skipped,
          underWay: !skipped && (state === 'departed' || (state !== 'arrived' && departure <= now && now < arrival)),
          finished: state === 'arrived' || (state !== 'departed' && arrival <= now),
        });
      });
      return;
    }
    const departure = Date.parse(transport.departure ?? '');
    const arrival = Date.parse(transport.arrival ?? '');
    // An untimed walk/hike is never current.
    if (!Number.isFinite(departure) || !Number.isFinite(arrival)) return;
    items.push({
      kind: 'transport',
      sectionIndex,
      section,
      transport,
      departure,
      arrival,
      skipped: false,
      underWay: departure <= now && now < arrival,
      finished: arrival <= now,
    });
  });
  return items;
}

function toCurrentItem(item: RouteItem): CurrentItem {
  if (item.kind === 'ride') {
    return {
      kind: 'ride',
      sectionId: item.location.sectionId,
      ride: item.location.ride,
      departure: item.departure,
      arrival: item.arrival,
      underWay: item.underWay,
    };
  }
  return {
    kind: 'transport',
    sectionId: item.section.id,
    transport: item.transport,
    departure: item.departure,
    arrival: item.arrival,
    underWay: item.underWay,
  };
}

function sameItem(item: RouteItem, current: CurrentItem): boolean {
  if (item.kind === 'ride') return current.kind === 'ride' && current.ride.id === item.location.ride.id;
  return current.kind === 'transport' && current.sectionId === item.section.id;
}

/**
 * The current item at `now`: the first main ride or timed walk/hike or other-transport section under
 * way, else the next one to begin. A polled ride with `state` `departed` is under way regardless of times, one with
 * `arrived` is over. The previous ride shows as arrived for 10 minutes while the current item has not begun.
 */
export function currentState(journey: Journey, now: number, statuses: RideStatuses): CurrentState {
  const items = mainItems(journey, now, statuses).filter((item) => !item.skipped);
  let index = items.findIndex((item) => item.underWay);
  if (index < 0) index = items.findIndex((item) => !item.finished && item.departure > now);
  const current = index >= 0 ? toCurrentItem(items[index]) : null;
  const previous = (index >= 0 ? items.slice(0, index) : items).at(-1);
  const arrived =
    previous?.kind === 'ride' && previous.finished && now < previous.arrival + ARRIVED_SHOWN_MS && !current?.underWay
      ? { sectionId: previous.location.sectionId, ride: previous.location.ride, arrival: previous.arrival }
      : null;
  return { current, arrived, done: current === null };
}

/** Whether `ride` departs within the status polling window at `now`. */
function inPollingWindow(ride: RideLeg, now: number, statuses: RideStatuses): boolean {
  const departure = Date.parse(ride.scheduledDeparture);
  if (departure >= now - 2.5 * HOUR_MS && departure <= now + 30 * MINUTE_MS) return true;
  return departure < now && expectedArrival(ride, statuses) >= now - 2 * HOUR_MS;
}

/**
 * Rides whose status is requested at `now`: main and alternative rides departing (scheduled) between
 * now − 2 h 30 min and now + 30 min, or departed and arriving (expected when known) within the last 2 hours or
 * later. Rides no longer in the timetable are left out.
 */
export function ridesToPoll(journey: Journey, now: number, statuses: RideStatuses): RideLocation[] {
  return allRides(journey).filter(
    (entry) => !entry.ride.realisation.notInTimetable && inPollingWindow(entry.ride, now, statuses),
  );
}

/**
 * Rides of the active journey whose status journey mode requests at `now` whatever the polling window: the current
 * ride, the next main ride after the current item and "your paid ride".
 */
export function journeyModeRides(journey: Journey, now: number, statuses: RideStatuses): RideLocation[] {
  const rides: RideLocation[] = [];
  const current = currentState(journey, now, statuses).current;
  if (current) {
    const items = mainItems(journey, now, statuses).filter((item) => !item.skipped);
    const index = items.findIndex((item) => sameItem(item, current));
    const here = items[index];
    if (here?.kind === 'ride') rides.push(here.location);
    const next = index >= 0 ? items.slice(index + 1).find((item) => item.kind === 'ride') : undefined;
    if (next?.kind === 'ride') rides.push(next.location);
  }
  const paid = paidRideSearch(journey, now, statuses, null)?.paidRide;
  if (paid && !rides.some((entry) => entry.ride.id === paid.ride.id)) rides.push(paid);
  return rides;
}

/**
 * Rides of the active journey whose status is requested at `now` while it is not on screen: the current ride, the
 * previous current ride `previousRideId`, whose passed boarding stop marks it used, and the last main ride while it is
 * in the polling window, whose expected arrival sets the automatic end.
 */
export function offScreenRides(
  journey: Journey,
  now: number,
  statuses: RideStatuses,
  previousRideId: string | null = null,
): RideLocation[] {
  const main = mainRides(journey);
  const current = currentState(journey, now, statuses).current;
  const rides = main.filter(
    (entry) => (current?.kind === 'ride' && entry.ride.id === current.ride.id) || entry.ride.id === previousRideId,
  );
  const last = main.at(-1);
  if (
    last &&
    !last.ride.realisation.notInTimetable &&
    inPollingWindow(last.ride, now, statuses) &&
    !rides.some((entry) => entry.ride.id === last.ride.id)
  ) {
    rides.push(last);
  }
  return rides;
}

/**
 * The journey to start automatically at `now`, else null: not ended, its next main ride departs
 * (scheduled) within 3 hours or a main ride is under way, and its last main ride's arrival + 30 min has not passed.
 * Of several, the one whose next ride departs earliest. The caller checks that no journey is active.
 */
export function autoStartCandidate(journeys: readonly Journey[], now: number, statuses: RideStatuses): Journey | null {
  let best: { journey: Journey; departure: number } | null = null;
  for (const journey of journeys) {
    if (journey.endedAt) continue;
    const end = autoEndTime({ ...journey, startedAt: null }, statuses);
    if (end === null || end <= now) continue;
    const items = mainItems(journey, now, statuses).filter((item) => item.kind === 'ride' && !item.skipped);
    const underWay = items.find((item) => item.underWay);
    const next = items.find((item) => item.kind === 'ride' && Date.parse(item.location.ride.scheduledDeparture) >= now);
    let departure: number | null = null;
    if (underWay) departure = underWay.departure;
    else if (next?.kind === 'ride') {
      const scheduled = Date.parse(next.location.ride.scheduledDeparture);
      if (scheduled - now <= 3 * HOUR_MS) departure = scheduled;
    }
    if (departure !== null && (!best || departure < best.departure)) best = { journey, departure };
  }
  return best?.journey ?? null;
}

/**
 * The moment the journey ends by itself: 30 minutes after the arrival of its last main ride (expected
 * when known, else scheduled); null without main rides or when that moment is not after `startedAt`.
 */
export function autoEndTime(journey: Journey, statuses: RideStatuses): number | null {
  const last = mainRides(journey).at(-1);
  if (!last) return null;
  const end = expectedArrival(last.ride, statuses) + 30 * MINUTE_MS;
  if (!Number.isFinite(end)) return null;
  if (journey.startedAt && end <= Date.parse(journey.startedAt)) return null;
  return end;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Transfers and "Coming up"                                                                                     */
/* ------------------------------------------------------------------------------------------------------------ */

function transferBetween(
  from: RideLocation,
  to: RideLocation,
  walkMinutesBetween: number,
  statuses: RideStatuses,
): Transfer {
  const minutes =
    Math.round((expectedDeparture(to.ride, statuses) - expectedArrival(from.ride, statuses)) / MINUTE_MS) -
    walkMinutesBetween;
  return {
    exitStop: from.ride.to,
    boardingStop: to.ride.from,
    from,
    to,
    walkMinutes: walkMinutesBetween,
    minutes,
  };
}

/**
 * Every transfer of the main route in order: consecutive rides of one section, and the last ride of a
 * section with the first ride of the next when the stay between has 0 nights.
 */
function mainTransfers(journey: Journey, statuses: RideStatuses): Transfer[] {
  const transfers: Transfer[] = [];
  let previous: RideLocation | null = null;
  let walk = 0;
  journey.sections.forEach((section, sectionIndex) => {
    const transport = section.transport;
    if (sectionIndex > 0 && (journey.stays[sectionIndex]?.nights ?? 0) > 0) previous = null;
    if (transport?.kind !== 'connection') {
      previous = null;
      return;
    }
    if (!previous) walk = 0;
    transport.legs.forEach((leg, legIndex) => {
      if (leg.kind === 'walk') {
        walk += leg.minutes;
        return;
      }
      const location: RideLocation = { route: { kind: 'main' }, sectionId: section.id, legIndex, ride: leg };
      if (previous) transfers.push(transferBetween(previous, location, walk, statuses));
      previous = location;
      walk = 0;
    });
  });
  return transfers;
}

/** Whether a transfer's exit and boarding stops are one stop for its text: same id or same name. */
export function transferAtOneStop(transfer: Pick<Transfer, 'exitStop' | 'boardingStop'>): boolean {
  const { exitStop, boardingStop } = transfer;
  return (exitStop.id !== null && exitStop.id === boardingStop.id) || exitStop.name === boardingStop.name;
}

function sectionIndexOf(journey: Journey, sectionId: string): number {
  return journey.sections.findIndex((section) => section.id === sectionId);
}

/** Transfers of the main route from the current item on, up to the end of the journey. */
export function transfersAhead(journey: Journey, state: CurrentState, statuses: RideStatuses): Transfer[] {
  const current = state.current;
  if (!current) return [];
  const transfers = mainTransfers(journey, statuses);
  if (current.kind === 'ride') {
    const order = mainRides(journey).map((entry) => entry.ride.id);
    const position = order.indexOf(current.ride.id);
    return transfers.filter((transfer) => order.indexOf(transfer.from.ride.id) >= position);
  }
  const sectionIndex = sectionIndexOf(journey, current.sectionId);
  return transfers.filter((transfer) => sectionIndexOf(journey, transfer.from.sectionId) > sectionIndex);
}

/** The arrival at the to stay of a main section: its last ride (expected when known), else its own times. */
function sectionArrival(journey: Journey, sectionIndex: number, statuses: RideStatuses): ZonedTime | null {
  const section = journey.sections[sectionIndex];
  const stay = journey.stays[sectionIndex + 1];
  const transport = section?.transport;
  if (transport?.kind === 'connection') {
    const last = ridesOf(transport.legs).at(-1);
    if (last) {
      const iso = statuses[last.id]?.exit.expected_arrival ?? last.scheduledArrival;
      return { iso, zone: stay ? stayZone(stay) : usableZone(last.to.timeZone) };
    }
  } else if (transport?.arrival) {
    return zoned(transport.arrival, stay?.timeZone);
  }
  return stay ? zoned(stay.arrival, stay.timeZone) : null;
}

/**
 * "Coming up" after the current item: the transfers and the stays arrived at, in route order, up to the end of the
 * journey; a stay comes before the transfer made at it. A transfer is missed when its next ride is in
 * `missedRideIds`; without `missedRideIds`, when its margin is below 0.
 */
export function comingUp(
  journey: Journey,
  state: CurrentState,
  statuses: RideStatuses,
  missedRideIds?: ReadonlySet<string>,
): ComingUpItem[] {
  const current = state.current;
  if (!current) return [];
  const startSection = sectionIndexOf(journey, current.sectionId);
  if (startSection < 0) return [];
  const transfers = transfersAhead(journey, state, statuses);
  const missed = (transfer: Transfer) => missedRideIds?.has(transfer.to.ride.id) ?? transfer.minutes < 0;
  const items: ComingUpItem[] = [];
  for (let index = startSection; index < journey.sections.length; index += 1) {
    const sectionId = journey.sections[index].id;
    for (const transfer of transfers) {
      if (transfer.to.sectionId === sectionId) items.push({ kind: 'transfer', transfer, missed: missed(transfer) });
    }
    const stay = journey.stays[index + 1];
    if (stay)
      items.push({ kind: 'stay', stay, arrival: sectionArrival(journey, index, statuses), nights: stay.nights });
  }
  return items;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Delay impact                                                                                                  */
/* ------------------------------------------------------------------------------------------------------------ */

interface DelayChain {
  state: CurrentState;
  /** The ride the chain starts at: the current ride, or the cancelled or missed ride before the current item. */
  start: RideLocation;
  /** The rider is not on `start` (it is cancelled or marked missed). */
  missed: boolean;
  /** Arrival delay of the current ride, carried to rides that are not polled. */
  carryMs: number;
  startSectionIndex: number;
  margins: TransferMargin[];
  untimedSection: { from: string; to: string } | null;
}

function noNightBetween(journey: Journey, fromSection: number, toSection: number): boolean {
  for (let index = fromSection + 1; index <= toSection; index += 1) {
    if ((journey.stays[index]?.nights ?? 0) > 0) return false;
  }
  return true;
}

/** The cancelled or missed main ride right before the current item, from which the delay advice starts. */
function missedAnchor(journey: Journey, now: number, statuses: RideStatuses, state: CurrentState): RouteItem | null {
  const items = mainItems(journey, now, statuses);
  const current = state.current;
  const currentIndex = current ? items.findIndex((item) => sameItem(item, current)) : items.length;
  const previous = items[currentIndex - 1];
  if (previous?.kind !== 'ride' || !previous.skipped || previous.location.ride.realisation.notInTimetable) return null;
  if (current) {
    if (current.underWay) return null;
    const currentItem = items[currentIndex];
    return noNightBetween(journey, previous.sectionIndex, currentItem.sectionIndex) ? previous : null;
  }
  return previous.arrival > now ? previous : null;
}

function delayChain(journey: Journey, now: number, statuses: RideStatuses): DelayChain | null {
  const state = currentState(journey, now, statuses);
  const anchor = missedAnchor(journey, now, statuses, state);
  let start: RideLocation;
  let carryMs = 0;
  if (anchor?.kind === 'ride') {
    start = anchor.location;
  } else if (state.current?.kind === 'ride') {
    const ride = state.current.ride;
    const found = findRide(journey, ride.id);
    if (!found) return null;
    start = found;
    if (statuses[ride.id]) carryMs = expectedArrival(ride, statuses) - Date.parse(ride.scheduledArrival);
  } else {
    return null;
  }
  const startSectionIndex = sectionIndexOf(journey, start.sectionId);
  const margins: TransferMargin[] = [];
  let untimedSection: { from: string; to: string } | null = null;
  let previous: RideLocation | null = start;
  let missedSeen = !!anchor;
  let walk = 0;
  let carry = carryMs;
  const visit = (location: RideLocation) => {
    const ride = location.ride;
    if (previous) {
      const prior = previous.ride;
      const arrival = statuses[prior.id]
        ? expectedArrival(prior, statuses)
        : Date.parse(prior.scheduledArrival) + carry;
      const transfer: Transfer = {
        exitStop: prior.to,
        boardingStop: ride.from,
        from: previous,
        to: location,
        walkMinutes: walk,
        minutes: Math.round((expectedDeparture(ride, statuses) - arrival) / MINUTE_MS) - walk,
      };
      if (missedSeen) margins.push({ kind: 'dependsOnMissed', transfer });
      else if (isRideCancelled(ride, statuses)) {
        margins.push({ kind: 'cancelled', transfer });
        missedSeen = true;
      } else if (transfer.minutes < 0) {
        margins.push({ kind: 'missed', transfer, minutes: -transfer.minutes });
        missedSeen = true;
      } else margins.push({ kind: 'margin', transfer, minutes: transfer.minutes });
    }
    previous = location;
    walk = 0;
  };
  for (let index = startSectionIndex; index < journey.sections.length; index += 1) {
    const section = journey.sections[index];
    const transport = section.transport;
    if (index > startSectionIndex) {
      // After a night the delay no longer carries forward.
      if ((journey.stays[index]?.nights ?? 0) > 0) break;
      const names = { from: journey.stays[index]?.name ?? '', to: journey.stays[index + 1]?.name ?? '' };
      if (!transport || (transport.kind !== 'connection' && (!transport.departure || !transport.arrival))) {
        untimedSection = names;
        break;
      }
      if (transport.kind !== 'connection') {
        // A timed walk/hike or other transport is a fixed item with its own times.
        previous = null;
        carry = 0;
        walk = 0;
        continue;
      }
    }
    if (transport?.kind !== 'connection') continue;
    transport.legs.forEach((leg, legIndex) => {
      if (index === startSectionIndex && legIndex <= start.legIndex) return;
      if (leg.kind === 'walk') walk += leg.minutes;
      else visit({ route: { kind: 'main' }, sectionId: section.id, legIndex, ride: leg });
    });
  }
  return { state, start, missed: !!anchor, carryMs, startSectionIndex, margins, untimedSection };
}

/**
 * The delay impact at `now`, null when it is not shown: shown when the current ride arrives
 * later than scheduled, when it or a following ride is cancelled, or when it is marked missed. The margins run up to
 * the next stay with at least one night; `off` while the main route does not line up from the current section on.
 */
export function delayImpact(journey: Journey, now: number, statuses: RideStatuses): DelayImpact | null {
  const chain = delayChain(journey, now, statuses);
  if (!chain) return null;
  const delayed = chain.carryMs > 0;
  if (!chain.missed && !delayed && !chain.margins.some((margin) => margin.kind === 'cancelled')) return null;
  const off = lineUpProblems(journey).some(
    (problem) => problem.route.kind === 'main' && sectionIndexOf(journey, problem.sectionId) >= chain.startSectionIndex,
  );
  return {
    off,
    currentMissed: chain.missed ? chain.start : null,
    margins: chain.margins,
    untimedSection: chain.untimedSection,
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Alternatives ahead, paid rides, reachability                                                                  */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * Ids of the alternatives offered ahead: those leaving from the current section's from stay while its
 * first ride has not departed, or from a later main stay; ordered by their `from` stay, then stored order.
 */
export function alternativesAhead(journey: Journey, state: CurrentState, now: number): string[] {
  const current = state.current;
  if (!current) return [];
  const sectionIndex = sectionIndexOf(journey, current.sectionId);
  if (sectionIndex < 0) return [];
  const section = journey.sections[sectionIndex];
  let fromCurrent: boolean;
  if (current.kind === 'ride') {
    const first = section.transport?.kind === 'connection' ? ridesOf(section.transport.legs)[0] : undefined;
    fromCurrent = first?.id === current.ride.id && !current.underWay && current.departure > now;
  } else {
    fromCurrent = !current.underWay;
  }
  const firstIndex = fromCurrent ? sectionIndex : sectionIndex + 1;
  return journey.alternatives
    .map((alternative, order) => ({ alternative, order, from: stayIndex(journey, alternative.fromStayId) }))
    .filter((entry) => entry.from >= firstIndex)
    .sort((a, b) => a.from - b.from || a.order - b.order)
    .map((entry) => entry.alternative.id);
}

/** Walking minutes for a straight-line distance: the distance × 1.3 at 1.2 m/s, rounded up. */
export function walkMinutes(distance: number): number {
  return Math.ceil((distance * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_S / 60);
}

function itineraryArrival(itinerary: Itinerary): number {
  return Date.parse(itinerary.expected_arrival ?? itinerary.scheduled_arrival);
}

/** The itinerary arriving earliest among those arriving by `deadline` whose rides all have a trip id, else null. */
export function pickCatchUpItinerary(itineraries: readonly Itinerary[], deadline: number): Itinerary | null {
  let best: Itinerary | null = null;
  for (const itinerary of itineraries) {
    if (!itineraryStorable(itinerary)) continue;
    const arrival = itineraryArrival(itinerary);
    if (arrival <= deadline && (!best || arrival < itineraryArrival(best))) best = itinerary;
  }
  return best;
}

/** Whether a search answer arrives by `deadline`. */
export function searchReaches(itineraries: readonly Itinerary[], deadline: number): boolean {
  return itineraries.some((itinerary) => itineraryArrival(itinerary) <= deadline);
}

function isPaid(ride: RideLeg): boolean {
  return ride.realisation.paid;
}

/**
 * "Your paid ride" and its search at `now`, null without delay impact, while it is off, or without
 * a paid ride ahead in it. The paid ride is the current ride when it is paid and cancelled or missed, else the first
 * paid ride of the delay impact's transfers that is missed, cancelled or depends on a missed transfer, else the first
 * paid ride whose transfer holds.
 */
export function paidRideSearch(
  journey: Journey,
  now: number,
  statuses: RideStatuses,
  position: LatLon | null,
): PaidRideSearch | null {
  const impact = delayImpact(journey, now, statuses);
  const chain = impact && !impact.off ? delayChain(journey, now, statuses) : null;
  if (!chain) return null;
  let paidRide: RideLocation | null = null;
  let holds = false;
  if (chain.missed && isPaid(chain.start.ride)) {
    paidRide = chain.start;
  } else {
    const paidMargins = chain.margins.filter((entry) => isPaid(entry.transfer.to.ride));
    const margin = paidMargins.find((entry) => entry.kind !== 'margin') ?? paidMargins[0];
    if (margin) {
      paidRide = margin.transfer.to;
      holds = margin.kind === 'margin';
    }
  }
  if (!paidRide) return null;
  const departure = expectedDeparture(paidRide.ride, statuses);
  if (isRideCancelled(paidRide.ride, statuses)) return { kind: 'cancelled', paidRide };
  if (holds) return { kind: 'reachable', paidRide, departure };
  const current = chain.start;
  const onBoard = !chain.missed;
  const start: Extract<PaidRideSearch, { kind: 'catchUp' }>['start'] = onBoard
    ? { kind: 'stop', stop: current.ride.to }
    : position
      ? { kind: 'position', lat: position.lat, lon: position.lon }
      : { kind: 'stop', stop: current.ride.from };
  const startTime = onBoard ? expectedArrival(current.ride, statuses) : now;
  const deadline = departure - CATCH_MARGIN_MS;
  const target = paidRide.ride.from;
  const startPoint: LatLon = start.kind === 'stop' ? start.stop : start;
  const distance = distanceM(startPoint, target);
  const sameId = start.kind === 'stop' && start.stop.id !== null && start.stop.id === target.id;
  let candidate: Extract<PaidRideSearch, { kind: 'catchUp' }>['candidate'];
  if (sameId || distance <= SAME_STOP_DISTANCE_M) {
    candidate = { kind: 'same', catches: departure > startTime + CATCH_MARGIN_MS };
  } else if (distance <= WALKABLE_DISTANCE_M && startTime + walkMinutes(distance) * MINUTE_MS <= deadline) {
    candidate = { kind: 'walk', minutes: walkMinutes(distance) };
  } else if (target.id) {
    candidate = { kind: 'search', toStopId: target.id };
  } else {
    candidate = { kind: 'noStop' };
  }
  return { kind: 'catchUp', paidRide, departure, start, startTime, deadline, candidate, current, onBoard };
}

function firstDeparture(alternative: Alternative, statuses: RideStatuses): number | null {
  const transport = alternative.sections[0]?.transport;
  if (!transport) return null;
  if (transport.kind === 'connection') {
    const ride = ridesOf(transport.legs)[0];
    return ride ? expectedDeparture(ride, statuses) : null;
  }
  const time = Date.parse(transport.departure ?? '');
  return Number.isFinite(time) ? time : null;
}

function lastArrival(alternative: Alternative, statuses: RideStatuses): number | null {
  const transport = alternative.sections[alternative.sections.length - 1]?.transport;
  if (!transport) return null;
  if (transport.kind === 'connection') {
    const ride = ridesOf(transport.legs).at(-1);
    return ride ? expectedArrival(ride, statuses) : null;
  }
  const time = Date.parse(transport.arrival ?? '');
  return Number.isFinite(time) ? time : null;
}

/**
 * Ids of the alternatives that catch the paid ride of a catch-up search: the alternative rejoins at the
 * from stay of the paid ride's section, whose first ride the paid ride is; it departs at least 2 minutes after the
 * rider's expected arrival at its `from` stay and arrives at least 2 minutes before the paid ride departs.
 */
export function alternativesCatchingPaidRide(
  journey: Journey,
  search: PaidRideSearch,
  now: number,
  statuses: RideStatuses,
): string[] {
  if (search.kind !== 'catchUp') return [];
  const chain = delayChain(journey, now, statuses);
  if (!chain) return [];
  const paidSection = journey.sections.find((section) => section.id === search.paidRide.sectionId);
  const paidSectionIndex = sectionIndexOf(journey, search.paidRide.sectionId);
  if (!paidSection || paidSection.transport?.kind !== 'connection') return [];
  if (ridesOf(paidSection.transport.legs)[0]?.id !== search.paidRide.ride.id) return [];
  const rejoin = journey.stays[paidSectionIndex];
  const currentIndex = chain.startSectionIndex;
  const underWay = chain.state.current?.kind === 'ride' && chain.state.current.underWay;
  const riderArrival = (fromIndex: number): number | null => {
    if (fromIndex === currentIndex) return chain.missed || !underWay ? now : null;
    if (chain.missed || fromIndex < currentIndex) return null;
    const transport = journey.sections[fromIndex - 1]?.transport;
    const last = transport?.kind === 'connection' ? ridesOf(transport.legs).at(-1) : undefined;
    if (!last) return null;
    return statuses[last.id] ? expectedArrival(last, statuses) : Date.parse(last.scheduledArrival) + chain.carryMs;
  };
  return journey.alternatives
    .filter((alternative) => {
      if (alternative.toStayId !== rejoin?.id) return false;
      const arrivalAtFrom = riderArrival(stayIndex(journey, alternative.fromStayId));
      const departure = firstDeparture(alternative, statuses);
      const arrival = lastArrival(alternative, statuses);
      if (arrivalAtFrom === null || departure === null || arrival === null) return false;
      return departure >= arrivalAtFrom + CATCH_MARGIN_MS && arrival <= search.departure - CATCH_MARGIN_MS;
    })
    .map((alternative) => alternative.id);
}

function cloneLegs(legs: readonly ConnectionLeg[]): ConnectionLeg[] {
  return JSON.parse(JSON.stringify(legs)) as ConnectionLeg[];
}

function locateCurrent(
  journey: Journey,
  search: Extract<PaidRideSearch, { kind: 'catchUp' }>,
  state: CurrentState,
): { current: RideLocation; onBoard: boolean } {
  if (search.current) return { current: search.current, onBoard: search.onBoard ?? true };
  const item = state.current;
  if (item?.kind === 'ride') {
    const found = findRide(journey, item.ride.id);
    if (found) return { current: found, onBoard: true };
  }
  throw new Error('The catch-up search names no current ride.');
}

/**
 * The alternative "Via <exit stop>" of a catch-up: from the current section's from stay, with a 0-night
 * stop stay at the current ride's exit stop (left out when the exit stop matches a main stay, which is then `from`);
 * the first section holds the current section's legs up to the current ride, the second the catch-up and the paid
 * ride's section from the paid ride on; `to` is the paid ride's section's to stay. When the rider is not on the
 * current ride, the alternative has no own stay and one section: the legs before that ride, the catch-up and the
 * paid ride's legs.
 */
export function catchUpAlternative(
  journey: Journey,
  search: Extract<PaidRideSearch, { kind: 'catchUp' }>,
  state: CurrentState,
  catchUp: { kind: 'connection'; legs: ConnectionLeg[] } | { kind: 'walk'; minutes: number },
): AlternativeDraft {
  const { current, onBoard } = locateCurrent(journey, search, state);
  const currentIndex = sectionIndexOf(journey, current.sectionId);
  const paidIndex = sectionIndexOf(journey, search.paidRide.sectionId);
  const currentSection = journey.sections[currentIndex];
  const paidSection = journey.sections[paidIndex];
  const currentLegs = currentSection.transport?.kind === 'connection' ? currentSection.transport.legs : [];
  const paidLegs = paidSection.transport?.kind === 'connection' ? paidSection.transport.legs : [];
  const target = search.paidRide.ride.from;
  const walkStart: JourneyLegStop =
    search.start.kind === 'stop'
      ? search.start.stop
      : { ...current.ride.from, id: null, lat: search.start.lat, lon: search.start.lon, platform: null };
  const catchUpLegs: ConnectionLeg[] =
    catchUp.kind === 'connection'
      ? cloneLegs(catchUp.legs)
      : [
          {
            kind: 'walk',
            from: { ...walkStart },
            to: { ...target },
            distanceM: Math.round(distanceM(walkStart, target)),
            minutes: catchUp.minutes,
          } satisfies WalkLeg,
        ];
  const onward = cloneLegs(paidLegs.slice(search.paidRide.legIndex));
  const toStayId = journey.stays[paidIndex + 1]?.id ?? journey.stays[journey.stays.length - 1].id;
  const fromStay = journey.stays[currentIndex];
  if (!onBoard) {
    return {
      fromStayId: fromStay.id,
      toStayId,
      stays: [],
      sections: [
        {
          kind: 'connection',
          legs: [...cloneLegs(currentLegs.slice(0, current.legIndex)), ...catchUpLegs, ...onward],
        },
      ],
    };
  }
  const exit = current.ride.to;
  const matched = journey.stays.find(
    (stay, index) => index > currentIndex && index <= paidIndex && stopMatchesStay(exit, stay),
  );
  if (matched) {
    return {
      fromStayId: matched.id,
      toStayId,
      stays: [],
      sections: [{ kind: 'connection', legs: [...catchUpLegs, ...onward] }],
    };
  }
  return {
    fromStayId: fromStay.id,
    toStayId,
    stays: [
      stayDraftFromLegStop(exit, current.ride.mode, {
        arrival: current.ride.plan.arrival ?? current.ride.scheduledArrival,
      }),
    ],
    sections: [
      { kind: 'connection', legs: cloneLegs(currentLegs.slice(0, current.legIndex + 1)) },
      { kind: 'connection', legs: [...catchUpLegs, ...onward] },
    ],
  };
}

/** Names of the main stays an alternative draft bypasses (", skips <stay list>"), empty when none. */
export function bypassedStays(journey: Journey, draft: AlternativeDraft): string[] {
  return bypassedMainStays(journey, draft.fromStayId, draft.toStayId).map((stay) => stay.name);
}

function sameStop(a: JourneyLegStop, b: JourneyLegStop): boolean {
  if (a.id !== null && a.id === b.id) return true;
  return distanceM(a, b) <= ID_MATCH_DISTANCE_M;
}

/**
 * What decides whether each alternative is reachable after the missed main ride `rideId`: alternatives
 * leaving from the missed ride's section's from stay or a later one. One whose first ride boards at the missed
 * ride's boarding stop is reachable when it departs after `now`; otherwise a search from that boarding stop must
 * reach its first boarding stop by its first departure − 2 min; without stop ids or a first ride, none.
 */
export function reachabilityChecks(journey: Journey, rideId: string, now: number): ReachabilityCheck[] {
  const missed = findRide(journey, rideId);
  if (!missed || missed.route.kind !== 'main') return [];
  const fromIndex = sectionIndexOf(journey, missed.sectionId);
  return journey.alternatives
    .filter((alternative) => stayIndex(journey, alternative.fromStayId) >= fromIndex)
    .map((alternative): ReachabilityCheck => {
      const first = alternative.sections
        .map((section) => (section.transport?.kind === 'connection' ? ridesOf(section.transport.legs)[0] : undefined))
        .find((ride): ride is RideLeg => !!ride);
      if (!first) return { kind: 'none', alternativeId: alternative.id };
      const departure = Date.parse(first.scheduledDeparture);
      if (sameStop(first.from, missed.ride.from) || departure <= now) {
        return { kind: 'direct', alternativeId: alternative.id, departure, reachable: departure > now };
      }
      if (!missed.ride.from.id || !first.from.id) return { kind: 'none', alternativeId: alternative.id };
      return {
        kind: 'search',
        alternativeId: alternative.id,
        fromStopId: missed.ride.from.id,
        toStopId: first.from.id,
        deadline: departure - CATCH_MARGIN_MS,
        departure,
      };
    });
}
