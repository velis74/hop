import { mainRides } from './model';
import type { Journey, RideLeg } from './types';

/** Figures of the report "Plan and realisation". Prices are in cents. */

/** A sum over rides: `value` null without data; `covered` of `total` rides had data. */
export interface ReportSum {
  value: number | null;
  covered: number;
  total: number;
}

export interface ReportSummary {
  rides: { plan: number; realisation: number };
  /** Rides of the main route not marked used. */
  ridesNotUsed: number;
  /** Rides of the main route marked cancelled. */
  ridesCancelled: number;
  /** Minutes from the first departure to the last arrival; null without data. */
  travelTime: { plan: number | null; realisation: number | null };
  /** Minutes on board. */
  timeOnBoard: { plan: ReportSum; realisation: ReportSum };
  /** Cents. */
  price: { plan: ReportSum; realisation: ReportSum };
}

function minutesBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60000);
  return Number.isFinite(minutes) ? minutes : null;
}

function cents(price: string | null): number | null {
  if (price === null) return null;
  const value = Math.round(Number(price) * 100);
  return Number.isFinite(value) ? value : null;
}

function sum(values: (number | null)[]): ReportSum {
  const known = values.filter((value): value is number => value !== null);
  return {
    value: known.length ? known.reduce((total, value) => total + value, 0) : null,
    covered: known.length,
    total: values.length,
  };
}

/** The same ride kept on several routes (a catch-up copies legs) counts once. */
function rideKey(ride: RideLeg): string {
  return `${ride.tripId}|${Date.parse(ride.scheduledDeparture)}|${ride.from.id ?? ride.from.name}`;
}

/** Every ride of the journey, main route first, each ride once. */
function distinctRides(journey: Journey): RideLeg[] {
  const seen = new Set<string>();
  const rides: RideLeg[] = [];
  const all = [...journey.sections, ...journey.alternatives.flatMap((alternative) => alternative.sections)].flatMap(
    (section) => (section.transport?.kind === 'connection' ? section.transport.legs : []),
  );
  for (const leg of all) {
    if (leg.kind !== 'ride') continue;
    const key = rideKey(leg);
    if (seen.has(key)) continue;
    seen.add(key);
    rides.push(leg);
  }
  return rides;
}

/**
 * The latest actual arrival of rides sorted by departure: a ride that departs later can arrive earlier (a faster
 * alternative). Null when the last-departing ride has no arrival.
 */
function lastArrival(rides: RideLeg[]): string | null {
  if (!rides[rides.length - 1].realisation.arrival) return null;
  let latest: string | null = null;
  for (const ride of rides) {
    const arrival = ride.realisation.arrival;
    if (arrival && (latest === null || Date.parse(arrival) > Date.parse(latest))) latest = arrival;
  }
  return latest;
}

/**
 * The report's figures: the plan is the main route as it is now (plan times and planned prices); the realisation is
 * every ride marked used, alternatives included (actual times and prices paid of used or paid rides).
 */
export function reportSummary(journey: Journey): ReportSummary {
  const plan = mainRides(journey).map((entry) => entry.ride);
  const rides = distinctRides(journey);
  const used = rides
    .filter((ride) => ride.realisation.used)
    .sort((a, b) => Date.parse(a.scheduledDeparture) - Date.parse(b.scheduledDeparture));
  const charged = rides.filter(
    (ride) => ride.realisation.used || ride.realisation.paid || ride.realisation.pricePaid !== null,
  );
  return {
    rides: { plan: plan.length, realisation: used.length },
    ridesNotUsed: plan.filter((ride) => !ride.realisation.used).length,
    ridesCancelled: plan.filter((ride) => ride.realisation.cancelled).length,
    travelTime: {
      plan: plan.length ? minutesBetween(plan[0].plan.departure, plan[plan.length - 1].plan.arrival) : null,
      realisation: used.length ? minutesBetween(used[0].realisation.departure, lastArrival(used)) : null,
    },
    timeOnBoard: {
      plan: sum(plan.map((ride) => minutesBetween(ride.plan.departure, ride.plan.arrival))),
      realisation: sum(used.map((ride) => minutesBetween(ride.realisation.departure, ride.realisation.arrival))),
    },
    price: {
      plan: sum(plan.map((ride) => cents(ride.plan.price))),
      realisation: sum(charged.map((ride) => cents(ride.realisation.pricePaid))),
    },
  };
}
