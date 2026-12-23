import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { type Itinerary, type LegStop, TRANSPORT_MODES, type TransportMode, type Trip } from '../api/hop-api';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { usableZone, zonedIso } from '../journeys/model';

export const MY_RIDES_KEY = 'hop.myRides';
/** The storage format this version of the app reads and writes. */
export const MY_RIDES_VERSION = 1;
export const MAX_MY_RIDES = 20;

const MINUTE_MS = 60 * 1000;
/** How long after its arrival a ride stays listed. */
const LISTED_AFTER_ARRIVAL_MS = 30 * MINUTE_MS;
/** How long a ride past its known arrival waits for a status that may move the arrival. */
const KEPT_WITHOUT_STATUS_MS = 12 * 60 * MINUTE_MS;

export interface MyRideStop {
  id: string;
  name: string;
  timeZone: string | null;
}

/** One vehicle of a chosen ride, from the boarding to the exit stop. */
export interface MyRidePart {
  tripId: string;
  mode: TransportMode;
  line: string | null;
  headsign: string | null;
  from: MyRideStop;
  to: MyRideStop;
  /** Timetable times, ISO 8601 with an offset. */
  scheduledDeparture: string;
  scheduledArrival: string;
}

/** A train, bus or connection the rider is taking. */
export interface MyRide {
  id: string;
  hasTicket: boolean;
  parts: MyRidePart[];
  /** The latest known expected arrival of the last part; null without real-time data. */
  expectedArrival: string | null;
}

export interface StoredMyRides {
  version: number;
  rides: MyRide[];
}

/** `ticketUnmarked`: taken in place of a single ride whose ticket mark is gone. */
export type TakeRideResult = 'taken' | 'ticketUnmarked' | 'full' | 'noRoom' | 'readOnly';

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function parsableTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function toStop(value: unknown): MyRideStop | null {
  const stop = value as Partial<MyRideStop> | null | undefined;
  if (!nonEmptyString(stop?.id) || !nonEmptyString(stop.name)) return null;
  return { id: stop.id, name: stop.name, timeZone: usableZone(stop.timeZone) ?? null };
}

function toPart(value: unknown): MyRidePart | null {
  const part = value as Partial<MyRidePart> | null | undefined;
  const from = toStop(part?.from);
  const to = toStop(part?.to);
  if (
    !part ||
    !from ||
    !to ||
    !nonEmptyString(part.tripId) ||
    !(TRANSPORT_MODES as readonly unknown[]).includes(part.mode) ||
    !parsableTime(part.scheduledDeparture) ||
    !parsableTime(part.scheduledArrival)
  ) {
    return null;
  }
  return {
    tripId: part.tripId,
    mode: part.mode as TransportMode,
    line: nonEmptyString(part.line) ? part.line : null,
    headsign: nonEmptyString(part.headsign) ? part.headsign : null,
    from,
    to,
    scheduledDeparture: part.scheduledDeparture,
    scheduledArrival: part.scheduledArrival,
  };
}

function toRide(value: unknown): MyRide | null {
  const ride = value as Partial<MyRide> | null | undefined;
  if (!nonEmptyString(ride?.id) || !Array.isArray(ride.parts) || !ride.parts.length) return null;
  const parts = ride.parts.map(toPart);
  if (!parts.every((part): part is MyRidePart => part !== null)) return null;
  return {
    id: ride.id,
    hasTicket: ride.hasTicket === true,
    parts,
    expectedArrival: parsableTime(ride.expectedArrival) ? ride.expectedArrival : null,
  };
}

/** The rides of a stored value; malformed rides and rides after the 20th are dropped. */
export function parseMyRides(raw: string | null): StoredMyRides {
  const empty: StoredMyRides = { version: MY_RIDES_VERSION, rides: [] };
  if (raw === null) return empty;
  let value: Partial<StoredMyRides> | null;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!value || typeof value.version !== 'number') return empty;
  const rides = (Array.isArray(value.rides) ? value.rides : []).map(toRide);
  return { version: value.version, rides: rides.filter((ride) => ride !== null).slice(0, MAX_MY_RIDES) };
}

function stopOf(stop: Pick<LegStop, 'name' | 'time_zone'>, id: string): MyRideStop {
  return { id, name: stop.name, timeZone: usableZone(stop.time_zone) ?? null };
}

/** The rides of a journey; null for a walk and when a ride or its stop has no id to follow it by. */
export function partsOfItinerary(itinerary: Itinerary): MyRidePart[] | null {
  const parts: MyRidePart[] = [];
  for (const leg of itinerary.legs) {
    if (leg.mode === 'walk') continue;
    if (!leg.trip_id || !leg.from.id || !leg.to.id) return null;
    parts.push({
      tripId: leg.trip_id,
      mode: leg.mode,
      line: leg.line,
      headsign: leg.headsign,
      from: stopOf(leg.from, leg.from.id),
      to: stopOf(leg.to, leg.to.id),
      scheduledDeparture: zonedIso(leg.from.scheduled, leg.from.time_zone),
      scheduledArrival: zonedIso(leg.to.scheduled, leg.to.time_zone),
    });
  }
  return parts.length ? parts : null;
}

/** The expected arrival of the last ride of a journey; null without real-time data. */
export function expectedArrivalOf(itinerary: Itinerary): string | null {
  return itinerary.legs.findLast((leg) => leg.mode !== 'walk')?.to.expected ?? null;
}

/** The ride of `trip` between the stops at the indices `entry` and `exit`; null when it has no such ride. */
export function partsOfTrip(trip: Trip, entry: number, exit: number): MyRidePart[] | null {
  const from = trip.stops[entry];
  const to = trip.stops[exit];
  const departure = from?.scheduled_departure;
  const arrival = to?.scheduled_arrival ?? to?.scheduled_departure;
  if (exit <= entry || !departure || !arrival) return null;
  return [
    {
      tripId: trip.trip_id,
      mode: trip.mode,
      line: trip.line || null,
      headsign: trip.headsign || null,
      from: stopOf(from, from.id),
      to: stopOf(to, to.id),
      scheduledDeparture: zonedIso(departure, from.time_zone),
      scheduledArrival: zonedIso(arrival, to.time_zone),
    },
  ];
}

/**
 * Whether both are the same departure. A new timetable can give a ride another trip id; the headsign then tells
 * vehicles of one line apart that leave a stop at the same minute.
 */
export function sameDeparture(a: MyRidePart, b: MyRidePart): boolean {
  return (
    a.from.id === b.from.id &&
    Date.parse(a.scheduledDeparture) === Date.parse(b.scheduledDeparture) &&
    (a.tripId === b.tripId || (a.line === b.line && a.headsign === b.headsign))
  );
}

function samePartsTaken(a: readonly MyRidePart[], b: readonly MyRidePart[]): boolean {
  return a.length === b.length && a.every((part, index) => sameDeparture(part, b[index]));
}

/** Whether both end at the same stop; the platforms of a station have ids of their own and share its name. */
export function sameExit(a: readonly MyRidePart[], b: readonly MyRidePart[]): boolean {
  const [one, other] = [a[a.length - 1].to, b[b.length - 1].to];
  return one.id === other.id || one.name === other.name;
}

/** The arrival of the ride in ms: expected when known, else scheduled. */
export function arrivalOfRide(ride: MyRide): number {
  return Date.parse(ride.expectedArrival ?? ride.parts[ride.parts.length - 1].scheduledArrival);
}

/** Whether the ride is still listed at `now`: until 30 minutes after its arrival. */
export function isListed(ride: MyRide, now: number): boolean {
  return now < arrivalOfRide(ride) + LISTED_AFTER_ARRIVAL_MS;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The rides the rider is taking ("My rides"), kept on the device and ordered by departure. Every change reads the
 * stored value again; a change in another tab reloads it.
 */
export const useMyRidesStore = defineStore('my-rides', () => {
  /** The value while device storage is unavailable; the rides then last for the page load. */
  let memory: StoredMyRides | null = null;

  function read(): StoredMyRides {
    const raw = readDeviceValue(MY_RIDES_KEY);
    return raw === null && memory ? memory : parseMyRides(raw);
  }

  const stored = ref<StoredMyRides>(read());
  const rides = computed(() => stored.value.rides);
  /** The value was written by a newer version of the app; it is shown and never written. */
  const readOnly = computed(() => stored.value.version > MY_RIDES_VERSION);

  /** Writes the rides `apply` returns; null leaves them as they are. False when nothing changed, also without room. */
  function change(apply: (current: MyRide[]) => MyRide[] | null): boolean {
    const current = read();
    stored.value = current;
    if (current.version > MY_RIDES_VERSION) return false;
    const next = apply(current.rides);
    if (!next) return false;
    const departure = (ride: MyRide) => Date.parse(ride.parts[0].scheduledDeparture);
    const value = { version: MY_RIDES_VERSION, rides: [...next].sort((a, b) => departure(a) - departure(b)) };
    const text = JSON.stringify(value);
    if (writeDeviceValue(MY_RIDES_KEY, text) === 'full') return false;
    memory = readDeviceValue(MY_RIDES_KEY) === text ? null : value;
    stored.value = value;
    return true;
  }

  function update(id: string, apply: (ride: MyRide) => MyRide): boolean {
    return change((current) =>
      current.some((ride) => ride.id === id) ? current.map((ride) => (ride.id === id ? apply(ride) : ride)) : null,
    );
  }

  /** The taken ride with the departures of `parts`, to any exit stop. */
  function find(parts: readonly MyRidePart[]): MyRide | null {
    return rides.value.find((ride) => samePartsTaken(ride.parts, parts)) ?? null;
  }

  /** The taken connection of several rides that `part` belongs to. */
  function connectionWith(part: MyRidePart): MyRide | null {
    return (
      rides.value.find((ride) => ride.parts.length > 1 && ride.parts.some((entry) => sameDeparture(entry, part))) ??
      null
    );
  }

  /**
   * Takes the ride of `parts`. A ride taken before keeps its ticket and gets the exit stop of `parts`; a connection
   * replaces the single rides it contains, without their ticket marks: a ticket for one ride does not cover the others.
   */
  function take(parts: MyRidePart[], expectedArrival: string | null = null): TakeRideResult {
    let result: TakeRideResult = 'readOnly';
    let done: TakeRideResult = 'taken';
    const written = change((all) => {
      const taken = all.find((ride) => samePartsTaken(ride.parts, parts));
      result = 'noRoom';
      if (taken) return all.map((ride) => (ride === taken ? { ...taken, parts, expectedArrival } : ride));
      const others = all.filter(
        (ride) => ride.parts.length > 1 || !parts.some((part) => sameDeparture(ride.parts[0], part)),
      );
      if (all.some((ride) => ride.hasTicket && !others.includes(ride))) done = 'ticketUnmarked';
      const now = Date.now();
      const listed = others.filter((ride) => isListed(ride, now));
      if (listed.length >= MAX_MY_RIDES) {
        result = 'full';
        return null;
      }
      // Rides past their arrival wait for a status (`prune`); the oldest of them make room.
      const waiting = others.filter((ride) => !isListed(ride, now));
      const room = MAX_MY_RIDES - 1 - listed.length;
      return [
        ...waiting.slice(Math.max(0, waiting.length - room)),
        ...listed,
        { id: newId(), hasTicket: false, parts, expectedArrival },
      ];
    });
    return written ? done : result;
  }

  function remove(id: string): boolean {
    return change((current) =>
      current.some((ride) => ride.id === id) ? current.filter((ride) => ride.id !== id) : null,
    );
  }

  function setTicket(id: string, hasTicket: boolean): boolean {
    return update(id, (ride) => ({ ...ride, hasTicket }));
  }

  function setExpectedArrival(id: string, expectedArrival: string): void {
    if (rides.value.find((ride) => ride.id === id)?.expectedArrival === expectedArrival) return;
    update(id, (ride) => ({ ...ride, expectedArrival }));
  }

  /** Stores the id the timetable now gives the part `index` of a ride. */
  function setTripId(id: string, index: number, tripId: string): void {
    update(id, (ride) => ({
      ...ride,
      parts: ride.parts.map((part, position) => (position === index ? { ...part, tripId } : part)),
    }));
  }

  /**
   * Removes the rides no longer listed at `now`. A ride without an answer in `answered` stays stored for 12 hours, as
   * its status can still move the arrival.
   */
  function prune(now: number, answered: ReadonlySet<string>): void {
    const over = (ride: MyRide) =>
      !isListed(ride, now) && (answered.has(ride.id) || now > arrivalOfRide(ride) + KEPT_WITHOUT_STATUS_MS);
    if (rides.value.some(over)) change((current) => current.filter((ride) => !over(ride)));
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === MY_RIDES_KEY) stored.value = read();
    });
  }

  return { rides, readOnly, find, connectionWith, take, remove, setTicket, setExpectedArrival, setTripId, prune };
});
