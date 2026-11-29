import type { RideStatus } from '../api/hopwatch-api';
import { distanceM, walkMinutes, zonedIso } from '../journeys/model';

import type { Reminder, ReminderSettings } from './types';

export const MINUTE_MS = 60 * 1000;
/** The location window opens this many minutes before D − M (covers a walk and a reserve of up to 60 min each). */
export const LOCATION_WINDOW_MINUTES = 120;
/** A reminder is removed this many minutes after its last known departure. */
export const REMOVE_AFTER_MINUTES = 60;
/** A position this close to the boarding stop is at the stop (W = 0). */
export const AT_STOP_M = 30;
/** The farthest stop whose walk is estimated from the distance when there is no planning answer. */
export const ESTIMATED_WALK_MAX_M = 1000;
/** A move at least this far from the position of the last planning request asks again. */
export const REPLAN_DISTANCE_M = 100;
/** A planning answer serves the same rounded position and stop for this long. */
export const PLAN_REUSE_MS = 60 * 1000;
/** Decimals the position is rounded to before it leaves the device (about 100 m). */
export const POSITION_DECIMALS = 3;

/** Reserve minutes for a walk: the percentage of the walk, rounded up. */
export function reserveMinutes(walkMinutes: number, settings: Pick<ReminderSettings, 'reservePercent'>): number {
  return Math.ceil((walkMinutes * settings.reservePercent) / 100);
}

/** Milliseconds of `iso`, cut to whole seconds. */
export function wholeSeconds(iso: string | number): number {
  const time = typeof iso === 'number' ? iso : Date.parse(iso);
  return Math.floor(time / 1000) * 1000;
}

/**
 * The set-off moment S = D − W − R − M as ISO 8601 UTC, for the departure `d` (ISO 8601) and the walking minutes
 * (null when not known: no walk and no reserve).
 */
export function setOffTime(
  d: string,
  walkMinutes: number | null,
  settings: Pick<ReminderSettings, 'minutesBefore' | 'reservePercent'>,
): string {
  const walk = walkMinutes ?? 0;
  const minutes = walk + reserveMinutes(walk, settings) + settings.minutesBefore;
  return new Date(wholeSeconds(d) - minutes * MINUTE_MS).toISOString();
}

/** Start of the location window of a reminder departing at `d` (ms): D − M − 120 min. */
export function locationWindowStart(d: string, settings: Pick<ReminderSettings, 'minutesBefore'>): number {
  return wholeSeconds(d) - (settings.minutesBefore + LOCATION_WINDOW_MINUTES) * MINUTE_MS;
}

/** Time (ms) after which a reminder departing at `d` is removed. */
export function removalTime(d: string): number {
  return wholeSeconds(d) + REMOVE_AFTER_MINUTES * MINUTE_MS;
}

/** Walking minutes estimated from the straight-line distance in metres; null beyond 1000 m (too far). */
export function estimatedWalkMinutes(distance: number): number | null {
  return distance <= ESTIMATED_WALK_MAX_M ? walkMinutes(distance) : null;
}

/** `value` rounded to the decimals a position is sent with. */
export function roundCoordinate(value: number): number {
  const factor = 10 ** POSITION_DECIMALS;
  return Math.round(value * factor) / factor;
}

/** Great-circle distance in metres between a position and the boarding stop. */
export function distanceToStop(position: { lat: number; lon: number }, stop: { lat: number; lon: number }): number {
  return distanceM(position, stop);
}

export interface DepartureFromStatus {
  /** D, ISO 8601 with the stop's offset. */
  expectedDeparture: string;
  /** D minus the scheduled departure in whole minutes; null without a status. */
  delayMinutes: number | null;
  platform: string | null;
}

/**
 * D of a reminder: the status's expected departure at the boarding stop, else its scheduled departure there plus
 * the delay, else the reminder's scheduled departure.
 */
export function departureFromStatus(
  reminder: Pick<Reminder, 'scheduledDeparture' | 'boarding'>,
  status: RideStatus | null,
): DepartureFromStatus {
  const zone = reminder.boarding.timeZone;
  let expected: number | null = null;
  const boarding = status?.boarding;
  if (boarding?.expected_departure) expected = Date.parse(boarding.expected_departure);
  else if (boarding?.scheduled_departure && boarding.delay_minutes !== null) {
    expected = Date.parse(boarding.scheduled_departure) + boarding.delay_minutes * MINUTE_MS;
  }
  if (expected === null || Number.isNaN(expected)) {
    return {
      expectedDeparture: zonedIso(reminder.scheduledDeparture, zone),
      delayMinutes: boarding?.delay_minutes ?? null,
      platform: boarding?.platform ?? null,
    };
  }
  return {
    expectedDeparture: zonedIso(new Date(expected).toISOString(), zone),
    delayMinutes: Math.round((expected - Date.parse(reminder.scheduledDeparture)) / MINUTE_MS),
    platform: boarding?.platform ?? null,
  };
}

/** The ride of the status is cancelled, or no longer calls at the boarding stop. */
export function statusCancelled(status: RideStatus | null): boolean {
  return !!status && (status.cancelled || status.state === 'cancelled' || status.boarding.cancelled);
}

/** The ride of the status has left the boarding stop or reached its end. */
export function statusDeparted(status: RideStatus | null): boolean {
  return !!status && (status.state === 'departed' || status.state === 'arrived');
}
