import { type Ref, ref, watch } from 'vue';

import { type Trip, trip as fetchTrip, type TripStop } from '../api/hop-api';
import type { RideLeg } from '../journeys/types';

import { useActiveJourneyLive } from './active-journey';
import { type MapPoint, type MapRoute, stopIndex, tripSection } from './map-route';
import { REFRESH_INTERVAL_MS } from './use-refresh-scheduler';

/** The rider's boarding and exit stops of a ride, as indices into `trip.stops`. */
export interface RideStops {
  entry: number;
  exit: number;
}

/** The boarding stop is the call at the ride's `from` at its scheduled departure; the exit the next call at `to`. */
export function rideStops(trip: Trip, ride: RideLeg): RideStops | null {
  if (!trip.stops.length) return null;
  const last = trip.stops.length - 1;
  const entry = stopIndex(trip, ride.from.id, ride.from.name, 0, { time: ride.scheduledDeparture });
  const found = stopIndex(trip, ride.to.id, ride.to.name, last, {
    time: ride.scheduledArrival,
    which: 'arrival',
    after: entry,
  });
  const exit = found > entry ? found : last;
  return exit > entry ? { entry, exit } : null;
}

/** Whether the vehicle has left the boarding stop. */
export function departed(trip: Trip, stops: RideStops): boolean {
  return trip.stops[stops.entry]?.passed ?? false;
}

/**
 * Where the map starts: the last stop from the boarding stop on that the vehicle has passed, else the boarding stop;
 * at most the stop before the exit, so the map always shows a stretch of the ride.
 */
export function startIndex(trip: Trip, stops: RideStops): number {
  let start = stops.entry;
  for (let index = stops.entry; index < stops.exit; index += 1) {
    if (trip.stops[index].passed) start = index;
  }
  return start;
}

/** What the rider does next: board at the boarding stop, or the next stop the vehicle calls at. */
export type NextStop = { kind: 'board'; index: number } | { kind: 'next'; index: number };

/**
 * Before departure the boarding stop; after it the first stop after the start that is not cancelled, up to the exit
 * (the exit also when cancelled: the rider gets off there or nowhere). Null once the exit is passed.
 */
export function nextStop(trip: Trip, stops: RideStops): NextStop | null {
  if (!departed(trip, stops)) return { kind: 'board', index: stops.entry };
  if (trip.stops[stops.exit]?.passed) return null;
  for (let index = startIndex(trip, stops) + 1; index < stops.exit; index += 1) {
    const stop = trip.stops[index];
    if (!stop.passed && !stop.cancelled) return { kind: 'next', index };
  }
  return { kind: 'next', index: stops.exit };
}

/** The stops still ahead, in order: from the boarding stop before departure, else after the start, to the exit. */
export function remainingStops(trip: Trip, stops: RideStops): { index: number; stop: TripStop }[] {
  const from = departed(trip, stops) ? startIndex(trip, stops) + 1 : stops.entry;
  const list: { index: number; stop: TripStop }[] = [];
  for (let index = from; index <= stops.exit; index += 1) list.push({ index, stop: trip.stops[index] });
  return list;
}

/** The expected (else scheduled) time the vehicle leaves `stop`, or reaches it when it has no departure. */
export function departureTime(stop: TripStop): string | null {
  return stop.expected_departure ?? stop.scheduled_departure ?? arrivalTime(stop);
}

/** The expected (else scheduled) time the vehicle reaches `stop`, or leaves it when it has no arrival. */
export function arrivalTime(stop: TripStop): string | null {
  return stop.expected_arrival ?? stop.scheduled_arrival ?? stop.expected_departure ?? stop.scheduled_departure;
}

/** A stop between the start and the exit drawn on the map; cancelled ones are drawn hollow. */
export interface RideMapStop extends MapPoint {
  cancelled: boolean;
}

export interface CurrentRideRoute extends MapRoute {
  /** The stops between the start and the exit. */
  intermediate: RideMapStop[];
}

/**
 * The ride from the start (see {@link startIndex}) to the exit: the trip's path cut between them, the stops between
 * them and both ends. The id changes with the start, so the view follows the ride stop by stop.
 */
export function currentRideRoute(trip: Trip, stops: RideStops): CurrentRideRoute | null {
  const start = startIndex(trip, stops);
  const from = trip.stops[start];
  const to = trip.stops[stops.exit];
  if (!from || !to) return null;
  const point = (stop: TripStop): MapPoint => ({ lat: stop.lat, lon: stop.lon });
  const intermediate = trip.stops
    .slice(start + 1, stops.exit)
    .map((stop) => ({ ...point(stop), cancelled: stop.cancelled }));
  return {
    id: `current-ride:${trip.trip_id}:${start}:${stops.exit}`,
    kind: 'ride',
    lines: [{ mode: trip.mode, points: tripSection(trip, start, stops.exit) }],
    start: point(from),
    end: point(to),
    stops: intermediate.map(({ lat, lon }) => ({ lat, lon })),
    intermediate,
  };
}

export interface CurrentRideTrip {
  trip: Ref<Trip | null>;
  /** The latest load failed. */
  error: Ref<boolean>;
  /** Milliseconds since the epoch of the latest successful load. */
  updatedAt: Ref<number | null>;
}

/**
 * Loads the ride `tripId` and loads it again on the ticks of the app's active-journey scheduler (`live.now`) once
 * {@link REFRESH_INTERVAL_MS} have passed since the last load while the page is visible; no timer of its own.
 */
export function useCurrentRideTrip(tripId: Ref<string | null>): CurrentRideTrip {
  const live = useActiveJourneyLive();
  const trip = ref<Trip | null>(null);
  const error = ref(false);
  const updatedAt = ref<number | null>(null);
  let sequence = 0;
  let lastLoad = live.now;

  async function load(): Promise<void> {
    const id = tripId.value;
    lastLoad = live.now;
    if (!id) return;
    const current = ++sequence;
    try {
      const result = await fetchTrip(id);
      if (current !== sequence) return;
      trip.value = result;
      error.value = false;
      updatedAt.value = live.now;
    } catch {
      if (current !== sequence) return;
      error.value = true;
    }
  }

  watch(
    tripId,
    (id, previous) => {
      if (id === previous) return;
      sequence += 1;
      trip.value = null;
      error.value = false;
      updatedAt.value = null;
      void load();
    },
    { immediate: true },
  );

  watch(
    () => live.now,
    (now) => {
      if (!document.hidden && now - lastLoad >= REFRESH_INTERVAL_MS) void load();
    },
  );

  return { trip, error, updatedAt };
}
