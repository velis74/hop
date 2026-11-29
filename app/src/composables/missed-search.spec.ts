import { describe, expect, it } from 'vitest';

import type { Departure, RideStatus, TripStop } from '../api/hopwatch-api';

import { announcedKey, clockText, countdown, matchTime, parseQuery, rideFacts, timeTargets } from './missed-search';

const ZONE = 'Europe/Ljubljana';
const MINUTE = 60_000;

function departure(scheduled: string, overrides: Partial<Departure> = {}): Departure {
  return {
    trip_id: `trip-${scheduled}`,
    stop_id: 'si:1',
    stop_name: 'Ljubljana',
    time_zone: ZONE,
    mode: 'rail',
    line: 'LPV 2418',
    headsign: 'Jesenice',
    operator: null,
    scheduled_departure: scheduled,
    expected_departure: null,
    delay_minutes: null,
    delay_source: null,
    platform: null,
    next_stops: [],
    cancelled: false,
    ...overrides,
  };
}

function tripStop(overrides: Partial<TripStop> = {}): TripStop {
  return {
    id: 'si:1',
    name: 'Ljubljana',
    lat: 46,
    lon: 14.5,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: '2026-11-29T14:32:00+01:00',
    expected_departure: '2026-11-29T14:35:00+01:00',
    time_zone: ZONE,
    delay_minutes: 3,
    delay_source: 'official',
    platform: '4',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function status(overrides: Partial<RideStatus> = {}): RideStatus {
  return {
    trip_id: 'trip-1',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: tripStop(),
    exit: tripStop({ id: 'si:9', name: 'Jesenice', scheduled_departure: null, expected_departure: null }),
    ...overrides,
  };
}

describe('parseQuery', () => {
  it('reads 14:30, 14.30 and 9:05 as times', () => {
    expect(parseQuery(' 14:30 ')).toEqual({ kind: 'time', hour: 14, minute: 30 });
    expect(parseQuery('14.30')).toEqual({ kind: 'time', hour: 14, minute: 30 });
    expect(parseQuery('9:05')).toEqual({ kind: 'time', hour: 9, minute: 5 });
  });

  it('reads anything else, digits only included, as a line or train', () => {
    for (const text of ['LPV 2418', 'A6375', '2418', '1430', '24:00', '9:5', '14:60']) {
      expect(parseQuery(text)).toEqual({ kind: 'line', line: text });
    }
    expect(parseQuery('  IC 502 ')).toEqual({ kind: 'line', line: 'IC 502' });
  });

  it('writes a time with two digits each', () => {
    expect(clockText(9, 5)).toBe('09:05');
  });
});

describe('timeTargets', () => {
  it('takes the time on the day that puts it nearest to now', () => {
    const now = Date.parse('2026-11-29T12:00:00+01:00');
    expect(timeTargets(14, 32, now, ZONE).exact).toEqual([Date.parse('2026-11-29T14:32:00+01:00')]);
    const afterMidnight = Date.parse('2026-11-30T00:30:00+01:00');
    expect(timeTargets(23, 50, afterMidnight, ZONE).exact).toEqual([Date.parse('2026-11-29T23:50:00+01:00')]);
    const beforeMidnight = Date.parse('2026-11-29T23:40:00+01:00');
    expect(timeTargets(0, 20, beforeMidnight, ZONE).exact).toEqual([Date.parse('2026-11-30T00:20:00+01:00')]);
  });

  it('reads the time in the zone of the stop', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(timeTargets(14, 0, now, 'Europe/London').exact).toEqual([Date.parse('2026-11-29T14:00:00Z')]);
    expect(timeTargets(14, 0, now, 'Europe/Helsinki').exact).toEqual([Date.parse('2026-11-29T14:00:00+02:00')]);
  });

  it('gives both occurrences of a time on the day of the change to standard time', () => {
    const now = Date.parse('2026-10-25T01:00:00+02:00');
    expect(timeTargets(2, 30, now, ZONE).exact).toEqual([
      Date.parse('2026-10-25T02:30:00+02:00'),
      Date.parse('2026-10-25T02:30:00+01:00'),
    ]);
  });

  it('gives no exact instant for a time that does not exist on the day of the change to summer time', () => {
    const now = Date.parse('2026-03-29T01:30:00+01:00');
    const targets = timeTargets(2, 30, now, ZONE);
    expect(targets.exact).toEqual([]);
    expect(targets.around).toEqual([Date.parse('2026-03-29T02:30:00+01:00')]);
  });
});

describe('matchTime', () => {
  const now = Date.parse('2026-11-29T12:00:00+01:00');
  const start = now - 120 * MINUTE;
  const end = now + 120 * MINUTE;
  const list = [
    departure('2026-11-29T12:10:00+01:00'),
    departure('2026-11-29T12:10:00+01:00', { trip_id: 'bus', line: '6' }),
    departure('2026-11-29T12:40:00+01:00'),
    departure('2026-11-29T13:30:00+01:00'),
  ];

  it('answers with the departures scheduled at that minute', () => {
    const match = matchTime(list, timeTargets(12, 10, now, ZONE), start, end);
    expect(match.closest).toBe(false);
    expect(match.departures.map((item) => item.line)).toEqual(['LPV 2418', '6']);
  });

  it('counts a departure at that minute whatever its seconds', () => {
    const match = matchTime([departure('2026-11-29T13:30:40+01:00')], timeTargets(13, 30, now, ZONE), start, end);
    expect(match.departures).toHaveLength(1);
  });

  it('offers the departures within 15 minutes when none is at that minute', () => {
    const match = matchTime(list, timeTargets(12, 25, now, ZONE), start, end);
    expect(match.closest).toBe(true);
    expect(match.departures.map((item) => item.scheduled_departure)).toEqual([
      '2026-11-29T12:10:00+01:00',
      '2026-11-29T12:10:00+01:00',
      '2026-11-29T12:40:00+01:00',
    ]);
    expect(matchTime(list, timeTargets(13, 10, now, ZONE), start, end).departures).toEqual([]);
  });

  it('finds nothing for a time outside the search window', () => {
    const late = [departure('2026-11-29T15:00:00+01:00')];
    expect(matchTime(late, timeTargets(15, 0, now, ZONE), start, end).departures).toEqual([]);
  });
});

describe('countdown', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');

  it('counts whole minutes, rounded down', () => {
    expect(countdown(now + 5 * MINUTE + 59_000, now)).toEqual({ kind: 'in', minutes: 5 });
    expect(countdown(now - 7 * MINUTE - 30_000, now)).toEqual({ kind: 'ago', minutes: 7 });
  });

  it('says now while the departure is less than one minute away', () => {
    expect(countdown(now + 59_000, now)).toEqual({ kind: 'now' });
    expect(countdown(now - 59_000, now)).toEqual({ kind: 'now' });
    expect(countdown(now + MINUTE, now)).toEqual({ kind: 'in', minutes: 1 });
  });
});

describe('rideFacts', () => {
  it('takes the departure before the trip status is known', () => {
    const facts = rideFacts(
      departure('2026-11-29T14:32:00+01:00', {
        expected_departure: '2026-11-29T14:34:00+01:00',
        delay_minutes: 2,
        platform: '3',
      }),
      null,
    );
    expect(facts).toEqual({
      departs: '2026-11-29T14:34:00+01:00',
      scheduled: '2026-11-29T14:32:00+01:00',
      delayMinutes: 2,
      platform: '3',
      cancelled: false,
      arrived: false,
      lastStop: null,
    });
  });

  it('takes the boarding stop and the state of the trip status', () => {
    const facts = rideFacts(departure('2026-11-29T14:32:00+01:00'), status());
    expect(facts.departs).toBe('2026-11-29T14:35:00+01:00');
    expect(facts.delayMinutes).toBe(3);
    expect(facts.platform).toBe('4');
    expect(facts.lastStop).toBe('Jesenice');
    expect(rideFacts(departure('2026-11-29T14:32:00+01:00'), status({ state: 'cancelled' })).cancelled).toBe(true);
    expect(rideFacts(departure('2026-11-29T14:32:00+01:00'), status({ state: 'arrived' })).arrived).toBe(true);
  });
});

describe('announcedKey', () => {
  const facts = rideFacts(departure('2026-11-29T14:32:00+01:00'), status());
  const before = Date.parse('2026-11-29T14:20:00+01:00');

  it('stays the same while only the time passes', () => {
    expect(announcedKey(facts, before)).toBe(announcedKey(facts, before + 5 * MINUTE));
  });

  it('changes with the delay, the platform, the cancellation and the departure', () => {
    const key = announcedKey(facts, before);
    expect(announcedKey({ ...facts, delayMinutes: 5 }, before)).not.toBe(key);
    expect(announcedKey({ ...facts, platform: '2' }, before)).not.toBe(key);
    expect(announcedKey({ ...facts, cancelled: true }, before)).not.toBe(key);
    expect(announcedKey(facts, Date.parse('2026-11-29T14:40:00+01:00'))).not.toBe(key);
  });
});
