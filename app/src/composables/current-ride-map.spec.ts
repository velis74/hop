import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';

import type { Trip } from '../api/hop-api';
import type { JourneyLegStop, RideLeg } from '../journeys/types';
import { trip, tripStop } from '../test-journeys';
import { flushPromises, HttpResponse, mockApi } from '../test-utils';

import { useActiveJourneyLive } from './active-journey';
import {
  arrivalTime,
  currentRideRoute,
  departureTime,
  nextStop,
  remainingStops,
  rideStops,
  startIndex,
  useCurrentRideTrip,
} from './current-ride-map';
import { REFRESH_INTERVAL_MS } from './use-refresh-scheduler';

function legStop(id: string | null, name: string): JourneyLegStop {
  return { id, name, lat: 46, lon: 14.5, timeZone: 'Europe/Ljubljana', platform: null };
}

/** The journey's ride of the test trip from `from` to `to` at the scheduled times (local, 27 November 2026). */
function rideLeg(from: JourneyLegStop, to: JourneyLegStop, times: [string, string] = ['10:00', '10:58']): RideLeg {
  const at = (time: string) => `2026-11-27T${time}:00+01:00`;
  return {
    kind: 'ride',
    id: 'r1',
    tripId: 'trip-1',
    mode: 'rail',
    line: 'RG 2100',
    headsign: 'Jesenice',
    operator: null,
    from,
    to,
    scheduledDeparture: at(times[0]),
    scheduledArrival: at(times[1]),
    ticketUrl: null,
    geometry: [],
    plan: { departure: null, arrival: null, price: null },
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
    },
  };
}

/** The test trip with the stops at `passed` passed and the stops at `cancelled` cancelled. */
function tripWith(passed: number[], cancelled: number[] = []): Trip {
  const base = trip();
  return {
    ...base,
    stops: base.stops.map((stop, index) => ({
      ...stop,
      passed: passed.includes(index),
      cancelled: cancelled.includes(index),
    })),
  };
}

describe('rideStops', () => {
  it('finds the boarding and the exit stop of the ride', () => {
    expect(rideStops(trip(), rideLeg(legStop('s2', 'Kranj'), legStop('s3', 'Lesce-Bled'), ['10:27', '10:45']))).toEqual(
      { entry: 1, exit: 2 },
    );
  });

  it('picks the visit at the scheduled departure of a stop the ride calls at twice', () => {
    const loop = trip({
      stops: [
        tripStop('a', 'Loop', null, '10:00'),
        tripStop('b', 'Middle', '10:10', '10:11'),
        tripStop('a', 'Loop', '10:20', '10:21'),
        tripStop('c', 'End', '10:30', null),
      ],
    });

    expect(rideStops(loop, rideLeg(legStop('a', 'Loop'), legStop('c', 'End'), ['10:21', '10:30']))).toEqual({
      entry: 2,
      exit: 3,
    });
  });

  it('finds stops by name when the journey keeps no stop id, and ends at the last stop without the exit', () => {
    expect(rideStops(trip(), rideLeg(legStop(null, 'Kranj'), legStop(null, 'Unknown'), ['10:27', '11:30']))).toEqual({
      entry: 1,
      exit: 3,
    });
  });
});

describe('startIndex', () => {
  const stops = { entry: 0, exit: 3 };

  it('is the boarding stop before departure', () => {
    expect(startIndex(tripWith([]), stops)).toBe(0);
  });

  it('is the last stop the vehicle has passed', () => {
    expect(startIndex(tripWith([0, 1]), stops)).toBe(1);
    expect(startIndex(tripWith([0, 1, 2]), stops)).toBe(2);
  });

  it('is the stop before the exit once the vehicle has reached the exit', () => {
    expect(startIndex(tripWith([0, 1, 2, 3]), stops)).toBe(2);
  });

  it('ignores stops passed before the boarding stop', () => {
    expect(startIndex(tripWith([0]), { entry: 1, exit: 3 })).toBe(1);
  });
});

describe('nextStop', () => {
  const stops = { entry: 0, exit: 3 };

  it('is the boarding stop before departure', () => {
    expect(nextStop(tripWith([]), stops)).toEqual({ kind: 'board', index: 0 });
  });

  it('is the first stop the vehicle has not passed after departure', () => {
    expect(nextStop(tripWith([0]), stops)).toEqual({ kind: 'next', index: 1 });
    expect(nextStop(tripWith([0, 1, 2]), stops)).toEqual({ kind: 'next', index: 3 });
  });

  it('skips cancelled stops', () => {
    expect(nextStop(tripWith([0], [1]), stops)).toEqual({ kind: 'next', index: 2 });
    expect(nextStop(tripWith([0], [1, 2]), stops)).toEqual({ kind: 'next', index: 3 });
  });

  it('is the exit also when the exit is cancelled', () => {
    expect(nextStop(tripWith([0, 1, 2], [3]), stops)).toEqual({ kind: 'next', index: 3 });
  });

  it('is null once the vehicle has reached the exit', () => {
    expect(nextStop(tripWith([0, 1, 2, 3]), stops)).toBeNull();
  });
});

describe('remainingStops', () => {
  const stops = { entry: 0, exit: 3 };

  it('lists the stops from the boarding stop before departure', () => {
    expect(remainingStops(tripWith([]), stops).map(({ index }) => index)).toEqual([0, 1, 2, 3]);
  });

  it('lists the stops after the last passed one to the exit', () => {
    expect(remainingStops(tripWith([0, 1]), stops).map(({ stop }) => stop.name)).toEqual(['Lesce-Bled', 'Jesenice']);
  });

  it('keeps cancelled stops in the list', () => {
    expect(remainingStops(tripWith([0], [2]), stops).map(({ stop }) => [stop.name, stop.cancelled])).toEqual([
      ['Kranj', false],
      ['Lesce-Bled', true],
      ['Jesenice', false],
    ]);
  });

  it('ends at the exit stop', () => {
    expect(remainingStops(tripWith([]), { entry: 0, exit: 2 }).map(({ index }) => index)).toEqual([0, 1, 2]);
  });
});

describe('stop times', () => {
  it('prefer the expected times and fall back to the scheduled ones', () => {
    const stop = tripStop('s2', 'Kranj', '10:25', '10:27', { expected_arrival: '2026-11-27T10:29:00+01:00' });

    expect(arrivalTime(stop)).toBe('2026-11-27T10:29:00+01:00');
    expect(departureTime(stop)).toBe('2026-11-27T10:27:00+01:00');
  });

  it('use the other time at a stop without one', () => {
    expect(arrivalTime(tripStop('s1', 'Ljubljana', null, '10:00'))).toBe('2026-11-27T10:00:00+01:00');
    expect(departureTime(tripStop('s4', 'Jesenice', '10:58', null))).toBe('2026-11-27T10:58:00+01:00');
  });
});

describe('currentRideRoute', () => {
  const stops = { entry: 0, exit: 3 };

  it('draws the whole ride before departure', () => {
    const route = currentRideRoute(tripWith([]), stops)!;

    expect(route.start).toEqual({ lat: 46.05, lon: 14.51 });
    expect(route.end).toEqual({ lat: 46.43, lon: 14.05 });
    expect(route.lines).toEqual([{ mode: 'rail', points: trip().geometry }]);
    expect(route.intermediate.map(({ lat }) => lat)).toEqual([46.24, 46.36]);
  });

  it('cuts the path at the last stop passed', () => {
    const route = currentRideRoute(tripWith([0, 1]), stops)!;

    expect(route.start).toEqual({ lat: 46.24, lon: 14.36 });
    expect(route.lines[0].points).toEqual([
      [46.24, 14.36],
      [46.3, 14.2],
      [46.36, 14.17],
      [46.43, 14.05],
    ]);
    expect(route.intermediate).toEqual([{ lat: 46.36, lon: 14.17, cancelled: false }]);
  });

  it('cuts the path at the exit stop', () => {
    const route = currentRideRoute(tripWith([]), { entry: 0, exit: 2 })!;

    expect(route.lines[0].points.at(-1)).toEqual([46.36, 14.17]);
    expect(route.end).toEqual({ lat: 46.36, lon: 14.17 });
  });

  it('marks cancelled stops', () => {
    const route = currentRideRoute(tripWith([0], [2]), stops)!;

    expect(route.intermediate.map(({ cancelled }) => cancelled)).toEqual([false, true]);
  });

  it('joins the stops with straight lines when the trip has no path', () => {
    const route = currentRideRoute({ ...tripWith([0, 1]), geometry: [] }, stops)!;

    expect(route.lines[0].points).toEqual([
      [46.24, 14.36],
      [46.36, 14.17],
      [46.43, 14.05],
    ]);
  });

  it('has an id that changes with the start', () => {
    expect(currentRideRoute(tripWith([0]), stops)!.id).toBe(currentRideRoute(tripWith([]), stops)!.id);
    expect(currentRideRoute(tripWith([0, 1]), stops)!.id).not.toBe(currentRideRoute(tripWith([0]), stops)!.id);
  });
});

describe('useCurrentRideTrip', () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => vi.restoreAllMocks());

  function start(id: string | null = 'trip-1') {
    const tripId = ref<string | null>(id);
    const scope = effectScope();
    const state = scope.run(() => useCurrentRideTrip(tripId))!;
    return { tripId, scope, state };
  }

  it('loads the ride', async () => {
    const requests = mockApi('get', '/trips/:id', trip());
    const { state, scope } = start();
    await flushPromises();

    expect(requests).toHaveLength(1);
    expect(state.trip.value?.trip_id).toBe('trip-1');
    expect(state.updatedAt.value).toBe(useActiveJourneyLive().now);
    scope.stop();
  });

  it('loads it again on the scheduler tick once the refresh interval has passed', async () => {
    const live = useActiveJourneyLive();
    live.now = 1_000_000;
    const requests = mockApi('get', '/trips/:id', trip());
    const { scope } = start();
    await flushPromises();

    live.now = 1_000_000 + REFRESH_INTERVAL_MS - 500;
    await nextTick();
    await flushPromises();
    expect(requests).toHaveLength(1);

    live.now = 1_000_000 + REFRESH_INTERVAL_MS;
    await nextTick();
    await flushPromises();
    expect(requests).toHaveLength(2);
    scope.stop();
  });

  it('does not load while the page is hidden', async () => {
    const live = useActiveJourneyLive();
    live.now = 1_000_000;
    const requests = mockApi('get', '/trips/:id', trip());
    const { scope } = start();
    await flushPromises();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    live.now = 1_000_000 + 2 * REFRESH_INTERVAL_MS;
    await nextTick();
    await flushPromises();
    expect(requests).toHaveLength(1);
    scope.stop();
  });

  it('keeps the last ride and reports the failure when a reload fails', async () => {
    const live = useActiveJourneyLive();
    live.now = 1_000_000;
    mockApi('get', '/trips/:id', trip());
    const { state, scope } = start();
    await flushPromises();
    mockApi('get', '/trips/:id', {}, { status: 502 });

    live.now = 1_000_000 + REFRESH_INTERVAL_MS;
    await nextTick();
    await flushPromises();
    expect(state.error.value).toBe(true);
    expect(state.trip.value?.trip_id).toBe('trip-1');
    expect(state.updatedAt.value).toBe(1_000_000);
    scope.stop();
  });

  it('forgets the ride and loads the new one when the trip id changes', async () => {
    mockApi('get', '/trips/:id', ({ params }: { params: Record<string, string> }) =>
      HttpResponse.json(trip({ trip_id: params.id })),
    );
    const { tripId, state, scope } = start();
    await flushPromises();

    tripId.value = 'trip-2';
    await nextTick();
    expect(state.trip.value).toBeNull();
    await flushPromises();
    expect(state.trip.value?.trip_id).toBe('trip-2');
    scope.stop();
  });

  it('loads nothing without a trip id', async () => {
    const requests = mockApi('get', '/trips/:id', trip());
    const { scope } = start(null);
    await flushPromises();

    expect(requests).toHaveLength(0);
    scope.stop();
  });
});
