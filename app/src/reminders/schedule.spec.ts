import { describe, expect, it } from 'vitest';

import type { RideStatus, TripStop } from '../api/hopwatch-api';

import {
  departureFromStatus,
  estimatedWalkMinutes,
  locationWindowStart,
  removalTime,
  reserveMinutes,
  roundCoordinate,
  setOffTime,
  statusCancelled,
  statusDeparted,
} from './schedule';
import type { ReminderStop } from './types';

/** ISO 8601 of a local time on 1 December 2026 in Ljubljana. */
function at(time: string): string {
  return `2026-12-01T${time}:00+01:00`;
}

/** Local time in Ljubljana (HH:MM) of an ISO 8601 instant. */
function local(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Ljubljana',
  }).format(new Date(iso));
}

const LJUBLJANA: ReminderStop = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  timeZone: 'Europe/Ljubljana',
};

function boardingStop(overrides: Partial<TripStop> = {}): TripStop {
  return {
    id: LJUBLJANA.id as string,
    name: 'Ljubljana',
    lat: LJUBLJANA.lat,
    lon: LJUBLJANA.lon,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: '2026-12-01T07:30:00Z',
    expected_departure: null,
    time_zone: 'Europe/Ljubljana',
    delay_minutes: null,
    delay_source: null,
    platform: '2',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function rideStatus(overrides: Partial<RideStatus> = {}, boarding: Partial<TripStop> = {}): RideStatus {
  return {
    trip_id: 'e2e-lpv-2418',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: boardingStop(boarding),
    exit: boardingStop({ id: 'ijpp_1122811', name: 'Kranj' }),
    ...overrides,
  };
}

describe('setOffTime', () => {
  it.each([
    ['a: on time, walk 6 min', '08:30', 6, 20, 3, '08:19'],
    ['b: delayed by 4 min', '08:34', 6, 20, 3, '08:23'],
    ['c: location off', '08:30', null, 20, 3, '08:27'],
    ['d: long walk, half reserve', '08:30', 25, 50, 5, '07:47'],
    ['e: no reserve, no minutes before', '08:30', 10, 0, 0, '08:20'],
    ['f: 2 min early', '08:28', 6, 20, 3, '08:17'],
    ['g: estimated walk of 8 min', '08:30', 8, 20, 3, '08:17'],
    ['h: too far to walk', '08:30', null, 20, 3, '08:27'],
  ])('%s', (_name, departure, walk, reservePercent, minutesBefore, expected) => {
    const setOff = setOffTime(at(departure), walk, { minutesBefore, reservePercent });

    expect(local(setOff)).toBe(expected);
    expect(setOff).toMatch(/Z$/u);
  });

  it('counts whole seconds of the departure', () => {
    expect(setOffTime('2026-12-01T08:30:00.900+01:00', null, { minutesBefore: 0, reservePercent: 0 })).toBe(
      '2026-12-01T07:30:00.000Z',
    );
  });
});

describe('the parts of the computation', () => {
  it('rounds the reserve up to whole minutes', () => {
    expect(reserveMinutes(6, { reservePercent: 20 })).toBe(2);
    expect(reserveMinutes(25, { reservePercent: 50 })).toBe(13);
    expect(reserveMinutes(10, { reservePercent: 0 })).toBe(0);
    expect(reserveMinutes(10, { reservePercent: 30 })).toBe(3);
  });

  it('estimates a walk of up to 1000 m as 1.3 × the distance at 1.2 m/s', () => {
    expect(estimatedWalkMinutes(400)).toBe(8);
    expect(estimatedWalkMinutes(1000)).toBe(19);
    expect(estimatedWalkMinutes(1001)).toBeNull();
  });

  it('opens the location window two hours before D − M', () => {
    expect(locationWindowStart(at('08:30'), { minutesBefore: 3 })).toBe(Date.parse(at('06:27')));
  });

  it('removes a reminder an hour after its departure', () => {
    expect(removalTime(at('08:34'))).toBe(Date.parse(at('09:34')));
  });

  it('rounds a position to 3 decimals', () => {
    expect([roundCoordinate(46.0621), roundCoordinate(14.5129)]).toEqual([46.062, 14.513]);
  });
});

describe('departureFromStatus', () => {
  const reminder = { scheduledDeparture: at('08:30'), boarding: LJUBLJANA };

  it('takes the expected departure at the boarding stop', () => {
    const found = departureFromStatus(
      reminder,
      rideStatus({}, { expected_departure: '2026-12-01T07:34:00Z', delay_minutes: 4 }),
    );

    expect(found).toEqual({ expectedDeparture: at('08:34'), delayMinutes: 4, platform: '2' });
  });

  it('adds the delay to the scheduled departure without an expected one', () => {
    const found = departureFromStatus(reminder, rideStatus({}, { delay_minutes: -2 }));

    expect(found.expectedDeparture).toBe(at('08:28'));
    expect(found.delayMinutes).toBe(-2);
  });

  it('keeps the scheduled departure without a status or without real-time data', () => {
    expect(departureFromStatus(reminder, null)).toEqual({
      expectedDeparture: at('08:30'),
      delayMinutes: null,
      platform: null,
    });
    expect(departureFromStatus(reminder, rideStatus()).delayMinutes).toBeNull();
  });

  it('names cancelled and departed rides', () => {
    expect(statusCancelled(rideStatus({ cancelled: true }))).toBe(true);
    expect(statusCancelled(rideStatus({}, { cancelled: true }))).toBe(true);
    expect(statusCancelled(rideStatus({ state: 'cancelled' }))).toBe(true);
    expect(statusCancelled(rideStatus())).toBe(false);
    expect(statusCancelled(null)).toBe(false);
    expect(statusDeparted(rideStatus({ state: 'departed' }))).toBe(true);
    expect(statusDeparted(rideStatus({ state: 'arrived' }))).toBe(true);
    expect(statusDeparted(rideStatus())).toBe(false);
  });
});
