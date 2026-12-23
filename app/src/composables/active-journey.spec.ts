import { describe, expect, it } from 'vitest';

import type { RideStatus, TripStop } from '../api/hop-api';
import type { RideLeg } from '../journeys/types';
import { itinerary, journeysPage } from '../test-journeys';
import { apiError, mockApi } from '../test-utils';

import { announcedDelay, planPages, relookupRide, rideDeparture, type SeenTimes, statusUpdate } from './active-journey';

const ZONE = 'Europe/Ljubljana';

function ride(overrides: Partial<RideLeg> = {}, realisation: Partial<RideLeg['realisation']> = {}): RideLeg {
  return {
    kind: 'ride',
    id: 'r1',
    tripId: 'e2e-trip-1',
    mode: 'rail',
    line: 'LPV 2418',
    headsign: 'Jesenice',
    operator: null,
    from: { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.0586, lon: 14.513, timeZone: ZONE, platform: '2' },
    to: { id: 'ijpp_1122811', name: 'Kranj', lat: 46.23614, lon: 14.35536, timeZone: ZONE, platform: null },
    scheduledDeparture: '2026-12-01T08:05:00+01:00',
    scheduledArrival: '2026-12-01T08:35:00+01:00',
    ticketUrl: null,
    geometry: [],
    plan: { departure: '2026-12-01T08:05:00+01:00', arrival: '2026-12-01T08:35:00+01:00', price: null },
    realisation: {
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
      ...realisation,
    },
    ...overrides,
  };
}

function tripStop(overrides: Partial<TripStop> = {}): TripStop {
  return {
    id: 'ijpp_1122804',
    name: 'Ljubljana',
    lat: 46.0586,
    lon: 14.513,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: '2026-12-01T08:05:00+01:00',
    expected_departure: '2026-12-01T08:08:00+01:00',
    time_zone: ZONE,
    delay_minutes: 3,
    delay_source: 'official',
    platform: '3',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function status(
  boarding: Partial<TripStop> = {},
  exit: Partial<TripStop> = {},
  overrides: Partial<RideStatus> = {},
): RideStatus {
  return {
    trip_id: 'e2e-trip-1',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: tripStop(boarding),
    exit: tripStop({
      id: 'ijpp_1122811',
      name: 'Kranj',
      scheduled_arrival: '2026-12-01T08:35:00+01:00',
      expected_arrival: '2026-12-01T08:38:00+01:00',
      scheduled_departure: null,
      expected_departure: null,
      platform: null,
      ...exit,
    }),
    ...overrides,
  };
}

describe('statusUpdate', () => {
  it('takes the actual departure only once the boarding stop is passed', () => {
    const seen: SeenTimes = {};
    expect(statusUpdate(ride(), status(), seen, false)?.actualDeparture).toBeUndefined();
    const update = statusUpdate(ride(), status({ passed: true }), seen, false);
    expect(update?.actualDeparture).toBe('2026-12-01T08:08:00+01:00');
  });

  it('takes the actual arrival from the last expected arrival seen before the ride arrived', () => {
    const seen: SeenTimes = {};
    statusUpdate(ride(), status({ passed: true }, { expected_arrival: '2026-12-01T08:40:00+01:00' }), seen, false);
    const arrived = status(
      { passed: true, expected_departure: '2026-12-01T08:05:00+01:00' },
      { passed: true, expected_arrival: '2026-12-01T08:35:00+01:00' },
      { state: 'arrived', real_time: false },
    );
    const update = statusUpdate(ride(), arrived, seen, false);
    expect(update?.actualArrival).toBe('2026-12-01T08:40:00+01:00');
    expect(update?.actualDeparture).toBeUndefined();
  });

  it('leaves the actual times empty when no real-time answer was seen', () => {
    const arrived = status({ passed: true }, { passed: true }, { state: 'arrived', real_time: false });
    const update = statusUpdate(ride(), arrived, {}, false);
    expect(update?.actualArrival).toBeUndefined();
    expect(update?.actualDeparture).toBeUndefined();
  });

  it('marks a cancelled ride and carries the platforms', () => {
    const update = statusUpdate(
      ride(),
      status({}, { platform: '1' }, { state: 'cancelled', cancelled: true }),
      {},
      false,
    );
    expect(update).toMatchObject({ rideId: 'r1', cancelled: true, fromPlatform: '3', toPlatform: '1' });
  });

  it('marks the current ride used once its boarding stop is passed', () => {
    expect(statusUpdate(ride(), status({ passed: true }), {}, true)?.used).toBe(true);
    expect(statusUpdate(ride(), status({ passed: true }), {}, false)?.used).toBeUndefined();
    expect(statusUpdate(ride(), status({ passed: false }), {}, true)?.used).toBeUndefined();
  });

  it('never marks a ride used that is marked missed or whose "Used" the user set', () => {
    expect(statusUpdate(ride({}, { missed: true }), status({ passed: true }), {}, true)?.used).toBeUndefined();
    expect(statusUpdate(ride({}, { usedByUser: true }), status({ passed: true }), {}, true)?.used).toBeUndefined();
  });
});

describe('announcedDelay', () => {
  it('is the departure delay before departure and the arrival delay on board', () => {
    expect(announcedDelay(status({ delay_minutes: 3 }, { delay_minutes: 5 }))).toBe(3);
    expect(announcedDelay(status({ delay_minutes: 3, passed: true }, { delay_minutes: 5 }))).toBe(5);
  });

  it('is unknown without real-time data or for a cancelled ride', () => {
    expect(announcedDelay(undefined)).toBeNull();
    expect(announcedDelay(status({}, {}, { real_time: false }))).toBeNull();
    expect(announcedDelay(status({}, {}, { state: 'cancelled' }))).toBeNull();
  });
});

describe('rideDeparture', () => {
  it('is the ride as a departure from its boarding stop with the status times', () => {
    const departure = rideDeparture(ride(), status());
    expect(departure).toMatchObject({
      trip_id: 'e2e-trip-1',
      stop_id: 'ijpp_1122804',
      stop_name: 'Ljubljana',
      line: 'LPV 2418',
      headsign: 'Jesenice',
      scheduled_departure: '2026-12-01T08:05:00+01:00',
      expected_departure: '2026-12-01T08:08:00+01:00',
      delay_minutes: 3,
      platform: '3',
      time_zone: ZONE,
      cancelled: false,
    });
  });
});

describe('relookupRide', () => {
  it('chooses the headsign among departures of one line at the same minute', async () => {
    const { line, headsign, scheduledDeparture } = ride();
    const departure = { line, scheduled_departure: scheduledDeparture };
    mockApi('get', '/departures', [
      { ...departure, trip_id: 'other-branch', headsign: 'Elsewhere' },
      { ...departure, trip_id: 'own-branch', headsign },
    ]);
    expect(await relookupRide(ride())).toEqual({ rideId: 'r1', tripId: 'own-branch' });
    expect(await relookupRide({ ...ride(), headsign: 'Unknown' })).toEqual({ rideId: 'r1' });
  });

  it('replaces the trip id with the departure of the same line and scheduled time', async () => {
    const requests = mockApi('get', '/departures', [
      { trip_id: 'other', line: 'LPV 2418', scheduled_departure: '2026-12-01T08:04:00+01:00' },
      { trip_id: 'new-trip', line: 'LPV 2418', scheduled_departure: '2026-12-01T07:05:00Z' },
    ]);
    expect(await relookupRide(ride())).toEqual({ rideId: 'r1', tripId: 'new-trip' });
    const params = requests[0].url.searchParams;
    expect(params.getAll('stop_id')).toEqual(['ijpp_1122804']);
    expect(params.get('start')).toBe('2026-12-01T08:04:00+01:00');
    expect(params.get('window_minutes')).toBe('3');
    expect(params.get('line')).toBe('LPV 2418');
    expect(params.get('include_cancelled')).toBe('true');
  });

  it('marks the ride no longer in the timetable without such a departure', async () => {
    mockApi('get', '/departures', []);
    expect(await relookupRide(ride())).toEqual({ rideId: 'r1', notInTimetable: true });
  });

  it('gives nothing when the lookup fails, so that it is tried again', async () => {
    mockApi('get', '/departures', apiError('hop.timetable_unavailable'), { status: 502 });
    expect(await relookupRide(ride())).toBeNull();
  });
});

describe('planPages', () => {
  it('reads later pages while the last itinerary arrives by the time given, at most three', async () => {
    const early = itinerary({ id: 'a', scheduled_arrival: '2026-12-01T08:00:00Z' });
    const requests = mockApi('get', '/journeys', journeysPage([early]));
    const found = await planPages(
      { kind: 'position', lat: 46.1, lon: 14.5 },
      'ijpp_1122816',
      Date.parse('2026-12-01T07:00:00Z'),
      Date.parse('2026-12-01T09:00:00Z'),
    );
    expect(found).toHaveLength(3);
    expect(requests).toHaveLength(3);
    const params = requests[0].url.searchParams;
    expect(params.get('from_lat')).toBe('46.1');
    expect(params.get('from_lon')).toBe('14.5');
    expect(params.get('from_stop_id')).toBeNull();
    expect(params.get('to_stop_id')).toBe('ijpp_1122816');
    expect(requests[1].url.searchParams.get('page_cursor')).toBe('later-1');
  });

  it('stops once an itinerary arrives after the time given', async () => {
    const late = itinerary({ id: 'b', scheduled_arrival: '2026-12-01T10:00:00Z' });
    const requests = mockApi('get', '/journeys', journeysPage([late]));
    await planPages(
      { kind: 'stop', stopId: 'ijpp_1122811' },
      'ijpp_1122816',
      Date.parse('2026-12-01T07:00:00Z'),
      Date.parse('2026-12-01T09:00:00Z'),
    );
    expect(requests).toHaveLength(1);
    expect(requests[0].url.searchParams.get('from_stop_id')).toBe('ijpp_1122811');
  });
});
