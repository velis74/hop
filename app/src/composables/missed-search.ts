import { shallowRef } from 'vue';

import type { Departure, RideStatus } from '../api/hopwatch-api';

import { zoneOffsetMinutes } from './time-zone';

/** The search reads departures from this long before now. */
export const SEARCH_BEFORE_MS = 2 * 60 * 60 * 1000;
/** Length of the search window: from 2 hours before now to 2 hours after it. */
export const SEARCH_WINDOW_MINUTES = 240;
/** An entered time without a departure at that minute offers the departures this close to it. */
export const NEAR_MINUTES = 15;

const MINUTE_MS = 60 * 1000;
const TIME = /^(\d{1,2})[:.](\d{2})$/u;

/** What the field "Train, line or time" asks for. */
export type MissedQuery = { kind: 'time'; hour: number; minute: number } | { kind: 'line'; line: string };

/** A time (`14:30`, `14.30`, `9:05`), else a line or train number. */
export function parseQuery(input: string): MissedQuery {
  const text = input.trim();
  const match = TIME.exec(text);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 24 && minute < 60) return { kind: 'time', hour, minute };
  }
  return { kind: 'line', line: text };
}

/** `hour:minute` as `HH:MM`. */
export function clockText(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** The instants an entered time stands for. */
export interface TimeTargets {
  /** The instants at which the clock in the stop's zone shows the time: none in a gap, two in an overlap. */
  exact: number[];
  /** The instants the closest departures are measured from: `exact`, or the time read with the offset before a gap. */
  around: number[];
}

/** Instants at which the clock in `zone` shows the wall-clock time `wall` (milliseconds of a UTC date). */
function wallInstants(wall: number, zone?: string): number[] {
  const offsets = new Set([
    zoneOffsetMinutes(new Date(wall - 12 * 60 * MINUTE_MS), zone),
    zoneOffsetMinutes(new Date(wall + 12 * 60 * MINUTE_MS), zone),
  ]);
  const instants = [...offsets]
    .map((offset) => wall - offset * MINUTE_MS)
    .filter((instant) => wall - zoneOffsetMinutes(new Date(instant), zone) * MINUTE_MS === instant);
  return [...new Set(instants)].sort((a, b) => a - b);
}

/**
 * `hour:minute` as local time in `zone` (else the browser's zone) on the day of yesterday, today and tomorrow that
 * puts it nearest to `now`.
 */
export function timeTargets(hour: number, minute: number, now: number, zone?: string): TimeTargets {
  const local = new Date(now + zoneOffsetMinutes(new Date(now), zone) * MINUTE_MS);
  let best: (TimeTargets & { distance: number }) | null = null;
  for (const days of [-1, 0, 1]) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, hour, minute);
    const exact = wallInstants(wall, zone);
    const around = exact.length
      ? exact
      : [wall - zoneOffsetMinutes(new Date(wall - 12 * 60 * MINUTE_MS), zone) * MINUTE_MS];
    const distance = Math.min(...around.map((instant) => Math.abs(instant - now)));
    if (!best || distance < best.distance) best = { exact, around, distance };
  }
  const { exact, around } = best as TimeTargets;
  return { exact, around };
}

/** Milliseconds of `iso` to the start of its minute. */
function minuteOf(iso: string): number {
  return Math.floor(new Date(iso).getTime() / MINUTE_MS) * MINUTE_MS;
}

/** The answer to an entered time among the departures of the search window. */
export interface TimeMatch {
  departures: Departure[];
  /** The departures are the closest ones, not those at the entered minute. */
  closest: boolean;
}

/**
 * The departures scheduled at the minute of `targets`, else those scheduled within {@link NEAR_MINUTES} of it. No
 * departures when the time lies outside the window from `start` to `end` (milliseconds).
 */
export function matchTime(departures: Departure[], targets: TimeTargets, start: number, end: number): TimeMatch {
  const inWindow = targets.around.some((instant) => instant >= start && instant <= end);
  if (!inWindow) return { departures: [], closest: false };
  const exact = departures.filter((departure) => targets.exact.includes(minuteOf(departure.scheduled_departure)));
  if (exact.length) return { departures: exact, closest: false };
  const near = departures.filter((departure) =>
    targets.around.some(
      (instant) => Math.abs(new Date(departure.scheduled_departure).getTime() - instant) <= NEAR_MINUTES * MINUTE_MS,
    ),
  );
  return { departures: near, closest: true };
}

/** Where the ride is relative to now at the boarding stop. */
export type Countdown = { kind: 'in'; minutes: number } | { kind: 'now' } | { kind: 'ago'; minutes: number };

/**
 * Whole minutes from `now` to the expected departure `departs` (milliseconds), rounded down; "now" while it is less
 * than one minute before or after now.
 */
export function countdown(departs: number, now: number): Countdown {
  const difference = departs - now;
  if (Math.abs(difference) < MINUTE_MS) return { kind: 'now' };
  const minutes = Math.floor(Math.abs(difference) / MINUTE_MS);
  return difference > 0 ? { kind: 'in', minutes } : { kind: 'ago', minutes };
}

/** What the answer panel says about a ride: from its departure, updated from its trip status. */
export interface RideFacts {
  /** Expected (else scheduled) departure at the boarding stop, ISO 8601. */
  departs: string;
  scheduled: string;
  delayMinutes: number | null;
  platform: string | null;
  cancelled: boolean;
  arrived: boolean;
  /** Name of the ride's last stop, known from the trip status. */
  lastStop: string | null;
}

/** The real-time part of {@link RideFacts}. */
export type LiveTimes = Pick<RideFacts, 'departs' | 'delayMinutes' | 'platform'>;

/**
 * The facts of `departure`, updated from `status`. A ride that has arrived, whose status carries only scheduled times,
 * keeps the expected departure, delay and platform last known: `known`, else those of `departure`.
 */
export function rideFacts(departure: Departure, status: RideStatus | null, known: LiveTimes | null = null): RideFacts {
  if (!status) {
    return {
      departs: departure.expected_departure ?? departure.scheduled_departure,
      scheduled: departure.scheduled_departure,
      delayMinutes: departure.delay_minutes,
      platform: departure.platform,
      cancelled: departure.cancelled,
      arrived: false,
      lastStop: null,
    };
  }
  const { boarding } = status;
  const scheduled = boarding.scheduled_departure ?? departure.scheduled_departure;
  if (status.state === 'arrived' && !status.real_time) {
    const last = known ?? {
      departs: departure.expected_departure ?? scheduled,
      delayMinutes: departure.delay_minutes,
      platform: departure.platform,
    };
    return {
      ...last,
      platform: last.platform ?? boarding.platform,
      scheduled,
      cancelled: false,
      arrived: true,
      lastStop: status.exit.name,
    };
  }
  return {
    departs: boarding.expected_departure ?? scheduled,
    scheduled,
    delayMinutes: boarding.delay_minutes,
    platform: boarding.platform,
    cancelled: status.state === 'cancelled',
    arrived: status.state === 'arrived',
    lastStop: status.exit.name,
  };
}

/** The facts whose change the panel announces: the state, the delay, the platform and the cancellation. */
export function announcedKey(facts: RideFacts, now: number): string {
  let state: string = facts.cancelled ? 'cancelled' : facts.arrived ? 'arrived' : 'upcoming';
  if (state === 'upcoming' && countdown(new Date(facts.departs).getTime(), now).kind === 'ago') state = 'departed';
  return [state, facts.delayMinutes, facts.platform, facts.cancelled].join('|');
}

/** What the answer panel shows. */
export type MissedOutcome =
  | { kind: 'searching' }
  | { kind: 'failed' }
  | { kind: 'none'; text: string }
  | { kind: 'choices'; intro: string; departures: Departure[] }
  | { kind: 'ride'; departure: Departure };

/** A key naming a departure: its stop, trip and scheduled departure. */
export function departureKey(departure: Pick<Departure, 'stop_id' | 'trip_id' | 'scheduled_departure'>): string {
  return `${departure.stop_id}|${departure.trip_id}|${departure.scheduled_departure}`;
}

/** The panel shown: one at a time on the page, a new search closes the previous one. */
export const shownMissedPanel = shallowRef<symbol | null>(null);
