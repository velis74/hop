import type { FieldDefinition, FilterNode, FilterRecord } from '@dynamicforms/filtering';
import { createMatcher } from '@dynamicforms/filtering/memory';

import { type Itinerary, type Leg, MAX_TRANSFERS_LIMIT } from '../api/hop-api';

/** Orders of the journey list. */
export const JOURNEY_SORTS = ['recommended', 'departure', 'arrival', 'transfers'] as const;
export type JourneySort = (typeof JOURNEY_SORTS)[number];
export const DEFAULT_JOURNEY_SORT: JourneySort = 'recommended';

/** Minutes a transfer costs in the recommended order. */
export const TRANSFER_COST_MINUTES = 10;

/** Modes with a duration field, in the order of the field list. */
const MODE_FIELDS: readonly Leg['mode'][] = ['walk', 'rail', 'bus', 'tram', 'other'];

/** English names accepted in every language, next to the translated label. */
const ENGLISH_NAMES: Record<string, readonly string[]> = {
  walk: ['walk'],
  rail: ['rail', 'train'],
  bus: ['bus'],
  tram: ['tram'],
  other: ['other'],
  transfers: ['transfers'],
  departure: ['departure'],
  arrival: ['arrival'],
  delay: ['delay'],
  stops: ['stops'],
  lines: ['line'],
  operators: ['operator'],
};

/** Minutes per mode from the scheduled times of the legs, in the order of the modes' first legs. */
export function modeMinutes(itinerary: Itinerary): [Leg['mode'], number][] {
  const totals = new Map<Leg['mode'], number>();
  for (const leg of itinerary.legs) {
    const minutes = (new Date(leg.to.scheduled).getTime() - new Date(leg.from.scheduled).getTime()) / 60_000;
    totals.set(leg.mode, (totals.get(leg.mode) ?? 0) + minutes);
  }
  return [...totals].map(([mode, minutes]) => [mode, Math.round(minutes)]);
}

/** Expected minus scheduled arrival in minutes of the clock; null without an expected arrival. */
export function arrivalDelay(itinerary: Itinerary): number | null {
  if (!itinerary.expected_arrival) return null;
  // Whole minutes as the times are shown, so the delay matches the expected arrival of the legs' view.
  const minute = (iso: string) => Math.floor(new Date(iso).getTime() / 60_000);
  return minute(itinerary.expected_arrival) - minute(itinerary.scheduled_arrival);
}

/** The expected departure, else the scheduled one. */
function departureOf(itinerary: Itinerary): string {
  return itinerary.expected_departure ?? itinerary.scheduled_departure;
}

/** The expected arrival, else the scheduled one. */
function arrivalOf(itinerary: Itinerary): string {
  return itinerary.expected_arrival ?? itinerary.scheduled_arrival;
}

/** The fields of the journey filter; `label` gives the translated label of a field name. */
export function journeyFilterFields(label: (name: string) => string): FieldDefinition[] {
  const field = (name: string, kind: string | string[], extra: Partial<FieldDefinition> = {}): FieldDefinition => ({
    name,
    label: label(name),
    aliases: ENGLISH_NAMES[name],
    kind,
    search: false,
    ...extra,
  });
  const minutes = { options: { unit: 'min', valueUnit: 'min' } };
  return [
    ...MODE_FIELDS.map((mode) => field(mode, 'duration', minutes)),
    field('transfers', 'number'),
    field('departure', ['datetime', 'time']),
    field('arrival', ['datetime', 'time']),
    field('delay', 'duration', minutes),
    field('stops', 'text', { search: true }),
    field('lines', 'text', { search: true }),
    field('operators', 'text', { search: true }),
  ];
}

/** The values the filter fields read from one journey. */
export function journeyFilterRow(itinerary: Itinerary): Record<string, unknown> {
  const minutes = new Map(modeMinutes(itinerary));
  const present = (values: (string | null | undefined)[]) => [...new Set(values.filter((value) => !!value))];
  return {
    ...Object.fromEntries(MODE_FIELDS.map((mode) => [mode, minutes.get(mode) ?? 0])),
    transfers: itinerary.transfers,
    departure: departureOf(itinerary),
    arrival: arrivalOf(itinerary),
    delay: arrivalDelay(itinerary),
    stops: present(itinerary.legs.flatMap((leg) => [leg.from.name, ...leg.intermediate_stops, leg.to.name])),
    lines: present(itinerary.legs.map((leg) => leg.line)),
    operators: present(itinerary.legs.map((leg) => leg.operator?.name)),
  };
}

/** The journeys `record` selects, in their order; relative times count from `now`. */
export function filterJourneys(
  record: FilterRecord | null,
  fields: readonly FieldDefinition[],
  itineraries: readonly Itinerary[],
  now: number,
): Itinerary[] {
  if (!record) return [...itineraries];
  const rows = new Map(itineraries.map((itinerary) => [itinerary, journeyFilterRow(itinerary)]));
  const matches = createMatcher(record, fields, {
    now,
    value: (row, field) => rows.get(row as Itinerary)?.[field.name],
  });
  return itineraries.filter(matches);
}

const byDeparture = (a: Itinerary, b: Itinerary) => Date.parse(departureOf(a)) - Date.parse(departureOf(b));
const byArrival = (a: Itinerary, b: Itinerary) => Date.parse(arrivalOf(a)) - Date.parse(arrivalOf(b));
const transferCost = (itinerary: Itinerary) => TRANSFER_COST_MINUTES * 60_000 * itinerary.transfers;
const arrivalCost = (itinerary: Itinerary) => Date.parse(arrivalOf(itinerary)) + transferCost(itinerary);
/** The later the departure, the lower the cost; scheduled, so that a delay does not improve a journey's place. */
const departureCost = (itinerary: Itinerary) => transferCost(itinerary) - Date.parse(itinerary.scheduled_departure);

const ORDERS: Record<JourneySort, (a: Itinerary, b: Itinerary) => number> = {
  recommended: (a, b) => arrivalCost(a) - arrivalCost(b) || byDeparture(a, b),
  departure: byDeparture,
  arrival: (a, b) => byArrival(a, b) || byDeparture(a, b),
  transfers: (a, b) => a.transfers - b.transfers || byDeparture(a, b),
};

/** The recommended order for an arrival by `deadline`: journeys expected to arrive after it are last. */
function recommendedBy(deadline: number): (a: Itinerary, b: Itinerary) => number {
  const late = (itinerary: Itinerary) => Number(Date.parse(arrivalOf(itinerary)) > deadline);
  return (a, b) => late(a) - late(b) || departureCost(a) - departureCost(b) || byArrival(a, b);
}

/** The journeys in the order `sort`; `arriveBy`: the latest arrival they were searched by, empty when unusable. */
export function sortJourneys(itineraries: readonly Itinerary[], sort: JourneySort, arriveBy?: string): Itinerary[] {
  const byDeadline = arriveBy !== undefined && sort === 'recommended';
  return [...itineraries].sort(byDeadline ? recommendedBy(Date.parse(arriveBy)) : ORDERS[sort]);
}

/** The highest number of transfers `node` lets through; Infinity when it does not limit them. */
function transfersBound(node: FilterNode): number {
  if ('all' in node) return Math.min(...node.all.map(transfersBound));
  if ('any' in node) return node.any.length ? Math.max(...node.any.map(transfersBound)) : Infinity;
  if ('not' in node || node.field !== 'transfers' || node.kind !== 'number') return Infinity;
  const value = Number(node.value);
  if (!Number.isFinite(value)) return Infinity;
  if (node.op === 'lte' || node.op === 'eq') return Math.floor(value);
  if (node.op === 'lt') return Math.ceil(value) - 1;
  return Infinity;
}

/**
 * The most transfers every journey `record` selects can have, for the API's `max_transfers`; undefined when the
 * record sets no limit or one above what the API accepts.
 */
export function maxTransfersOf(record: FilterRecord | null): number | undefined {
  if (!record?.where) return undefined;
  const bound = transfersBound(record.where);
  if (bound > MAX_TRANSFERS_LIMIT) return undefined;
  return Math.max(0, bound);
}
