import { TRANSPORT_MODES, type Operator, type TransportMode } from '../api/hopwatch-api';

import {
  type Alternative,
  type ConnectionLeg,
  DEFAULT_CURRENCY,
  type Journey,
  type JourneyLegStop,
  JOURNEYS_VERSION,
  MAX_ALTERNATIVES,
  MAX_GEOMETRY_POINTS,
  MAX_JOURNEYS,
  MAX_NIGHTS,
  MAX_SIGHTS_LENGTH,
  MAX_STAYS,
  MAX_TRANSPORT_DESCRIPTION_LENGTH,
  MAX_UNCLASSIFIED,
  type RideLeg,
  type RidePlan,
  type RideRealisation,
  type Section,
  type SectionTransport,
  type Stay,
  type StayKind,
  type StayStop,
  type StoredJourneys,
  type UnclassifiedConnection,
  type WalkLeg,
} from './types';

/** Reading of the stored journeys: malformed entries are dropped or read as defaults. */

type Entry = Record<string, unknown>;

const STAY_KINDS: readonly StayKind[] = ['stop', 'place', 'address', 'point'];
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/u;
const PRICE = /^\d+(\.\d{1,2})?$/u;
const CURRENCY = /^[A-Za-z]{3}$/u;

function emptyValue(): StoredJourneys {
  return { version: JOURNEYS_VERSION, activeJourneyId: null, journeys: [] };
}

function isEntry(value: unknown): value is Entry {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** An ISO 8601 time with an offset, else null. */
function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

/** A price with a decimal point and at most two decimals, else null. */
function priceOrNull(value: unknown): string | null {
  return typeof value === 'string' && PRICE.test(value) ? value : null;
}

function flag(value: unknown): boolean {
  return value === true;
}

function readMode(value: unknown): TransportMode {
  return TRANSPORT_MODES.includes(value as TransportMode) ? (value as TransportMode) : 'other';
}

function readStayStop(value: unknown): StayStop | null {
  if (!isEntry(value)) return null;
  if (
    !nonEmptyString(value.id) ||
    !nonEmptyString(value.name) ||
    !finiteNumber(value.lat) ||
    !finiteNumber(value.lon)
  ) {
    return null;
  }
  const modes = Array.isArray(value.modes)
    ? TRANSPORT_MODES.filter((mode) => (value.modes as unknown[]).includes(mode))
    : [];
  return {
    id: value.id,
    name: value.name,
    lat: value.lat,
    lon: value.lon,
    modes,
    ...(nonEmptyString(value.time_zone) ? { time_zone: value.time_zone } : {}),
  };
}

function readOperator(value: unknown): Operator | null {
  if (!isEntry(value) || !nonEmptyString(value.id) || !nonEmptyString(value.name)) return null;
  return { id: value.id, name: value.name, url: stringOrNull(value.url) };
}

function readLegStop(value: unknown): JourneyLegStop | null {
  if (!isEntry(value) || !nonEmptyString(value.name) || !finiteNumber(value.lat) || !finiteNumber(value.lon)) {
    return null;
  }
  return {
    id: nonEmptyString(value.id) ? value.id : null,
    name: value.name,
    lat: value.lat,
    lon: value.lon,
    timeZone: nonEmptyString(value.timeZone) ? value.timeZone : null,
    platform: nonEmptyString(value.platform) ? value.platform : null,
  };
}

function readGeometry(value: unknown): [number, number][] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (point): point is [number, number] =>
        Array.isArray(point) && point.length === 2 && finiteNumber(point[0]) && finiteNumber(point[1]),
    )
    .slice(0, MAX_GEOMETRY_POINTS)
    .map(([lat, lon]) => [lat, lon]);
}

function readPlan(value: unknown): RidePlan {
  const plan = isEntry(value) ? value : {};
  return { departure: isoOrNull(plan.departure), arrival: isoOrNull(plan.arrival), price: priceOrNull(plan.price) };
}

function readRealisation(value: unknown): RideRealisation {
  const entry = isEntry(value) ? value : {};
  return {
    used: flag(entry.used),
    usedByUser: flag(entry.usedByUser),
    paid: flag(entry.paid),
    pricePaid: priceOrNull(entry.pricePaid),
    hasTicket: flag(entry.hasTicket),
    missed: flag(entry.missed),
    departure: isoOrNull(entry.departure),
    arrival: isoOrNull(entry.arrival),
    departureByUser: flag(entry.departureByUser),
    arrivalByUser: flag(entry.arrivalByUser),
    cancelled: flag(entry.cancelled),
    notInTimetable: flag(entry.notInTimetable),
  };
}

/** Ids already read within one journey. */
interface JourneyIds {
  stays: Set<string>;
  sections: Set<string>;
  rides: Set<string>;
}

/** The legs of a connection, or null when a leg is malformed or repeats a ride id. */
function readLegs(value: unknown, rides: Set<string>): ConnectionLeg[] | null {
  if (!Array.isArray(value) || !value.length) return null;
  const legs: ConnectionLeg[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    if (!isEntry(raw)) return null;
    const from = readLegStop(raw.from);
    const to = readLegStop(raw.to);
    if (!from || !to) return null;
    if (raw.kind === 'walk') {
      legs.push({
        kind: 'walk',
        from,
        to,
        distanceM: finiteNumber(raw.distanceM) ? raw.distanceM : null,
        minutes: finiteNumber(raw.minutes) && raw.minutes >= 0 ? raw.minutes : 0,
      } satisfies WalkLeg);
      continue;
    }
    if (raw.kind !== 'ride') return null;
    const scheduledDeparture = isoOrNull(raw.scheduledDeparture);
    const scheduledArrival = isoOrNull(raw.scheduledArrival);
    if (!nonEmptyString(raw.id) || !nonEmptyString(raw.tripId) || !scheduledDeparture || !scheduledArrival) return null;
    if (rides.has(raw.id) || ids.has(raw.id)) return null;
    ids.add(raw.id);
    legs.push({
      kind: 'ride',
      id: raw.id,
      tripId: raw.tripId,
      mode: readMode(raw.mode),
      line: stringOrNull(raw.line),
      headsign: stringOrNull(raw.headsign),
      operator: readOperator(raw.operator),
      from,
      to,
      scheduledDeparture,
      scheduledArrival,
      ticketUrl: nonEmptyString(raw.ticketUrl) ? raw.ticketUrl : null,
      geometry: readGeometry(raw.geometry),
      plan: readPlan(raw.plan),
      realisation: readRealisation(raw.realisation),
    } satisfies RideLeg);
  }
  ids.forEach((id) => rides.add(id));
  return legs;
}

function readTransport(value: unknown, rides: Set<string>): SectionTransport | null {
  if (!isEntry(value)) return null;
  if (value.kind === 'connection') {
    const legs = readLegs(value.legs, rides);
    return legs ? { kind: 'connection', legs } : null;
  }
  if (value.kind === 'walk' || value.kind === 'hike') {
    return {
      kind: value.kind,
      description: nonEmptyString(value.description)
        ? value.description.slice(0, MAX_TRANSPORT_DESCRIPTION_LENGTH)
        : null,
      departure: isoOrNull(value.departure),
      arrival: isoOrNull(value.arrival),
    };
  }
  if (value.kind === 'other') {
    const departure = isoOrNull(value.departure);
    const arrival = isoOrNull(value.arrival);
    const description = typeof value.description === 'string' ? value.description.trim() : '';
    if (!description || description.length > MAX_TRANSPORT_DESCRIPTION_LENGTH || !departure || !arrival) return null;
    return { kind: 'other', description, departure, arrival };
  }
  return null;
}

/** A stay, or null when it is dropped; its id is not registered yet. */
function readStay(value: unknown, ids: JourneyIds): Stay | null {
  if (!isEntry(value)) return null;
  if (
    !nonEmptyString(value.id) ||
    !nonEmptyString(value.name) ||
    !finiteNumber(value.lat) ||
    !finiteNumber(value.lon)
  ) {
    return null;
  }
  if (ids.stays.has(value.id)) return null;
  const nights = value.nights;
  return {
    id: value.id,
    name: value.name,
    kind: STAY_KINDS.includes(value.kind as StayKind) ? (value.kind as StayKind) : 'point',
    lat: value.lat,
    lon: value.lon,
    ...(nonEmptyString(value.timeZone) ? { timeZone: value.timeZone } : {}),
    stop: readStayStop(value.stop),
    arrival: isoOrNull(value.arrival),
    departure: isoOrNull(value.departure),
    nights:
      Number.isInteger(nights) && (nights as number) >= 0 && (nights as number) <= MAX_NIGHTS ? (nights as number) : 0,
    sights: typeof value.sights === 'string' ? value.sights.slice(0, MAX_SIGHTS_LENGTH) : '',
  };
}

/** A section id not used yet in the journey, for a section that is missing. */
function generatedSectionId(fromStayId: string, toStayId: string, ids: JourneyIds): string {
  const base = `section-${fromStayId}-${toStayId}`;
  let id = base;
  for (let index = 2; ids.sections.has(id); index += 1) id = `${base}-${index}`;
  return id;
}

/**
 * Sections of the main route, one per consecutive pair of `stays`: the first stored section of that pair
 * with an unread id, else one with `transport: null`.
 */
function readMainSections(raw: unknown[], stays: Stay[], ids: JourneyIds): Section[] {
  const sections: Section[] = [];
  for (let index = 0; index + 1 < stays.length; index += 1) {
    const from = stays[index].id;
    const to = stays[index + 1].id;
    const found = raw.find(
      (entry): entry is Entry =>
        isEntry(entry) &&
        entry.fromStayId === from &&
        entry.toStayId === to &&
        nonEmptyString(entry.id) &&
        !ids.sections.has(entry.id),
    );
    if (found) {
      const id = found.id as string;
      ids.sections.add(id);
      sections.push({ id, fromStayId: from, toStayId: to, transport: readTransport(found.transport, ids.rides) });
    } else {
      const id = generatedSectionId(from, to, ids);
      ids.sections.add(id);
      sections.push({ id, fromStayId: from, toStayId: to, transport: null });
    }
  }
  return sections;
}

/** An alternative, registering its ids only when it is kept; null when it is dropped. */
function readAlternative(
  value: unknown,
  mainStays: Stay[],
  ids: JourneyIds,
  stayRoom: number,
  alternativeIds: Set<string>,
): Alternative | null {
  if (!isEntry(value) || !nonEmptyString(value.id) || alternativeIds.has(value.id)) return null;
  const from = mainStays.findIndex((stay) => stay.id === value.fromStayId);
  const to = mainStays.findIndex((stay) => stay.id === value.toStayId);
  if (from < 0 || to <= from) return null;
  const local: JourneyIds = { stays: new Set(ids.stays), sections: new Set(ids.sections), rides: new Set(ids.rides) };
  const stays: Stay[] = [];
  for (const raw of Array.isArray(value.stays) ? value.stays : []) {
    const stay = readStay(raw, local);
    if (!stay) continue;
    local.stays.add(stay.id);
    stays.push(stay);
  }
  if (stays.length > stayRoom) return null;
  const chain = [mainStays[from], ...stays, mainStays[to]];
  const rawSections = Array.isArray(value.sections) ? value.sections : [];
  if (rawSections.length !== chain.length - 1) return null;
  const sections: Section[] = [];
  for (let index = 0; index < rawSections.length; index += 1) {
    const raw = rawSections[index];
    if (!isEntry(raw) || !nonEmptyString(raw.id) || local.sections.has(raw.id)) return null;
    if (raw.fromStayId !== chain[index].id || raw.toStayId !== chain[index + 1].id) return null;
    local.sections.add(raw.id);
    sections.push({
      id: raw.id,
      fromStayId: chain[index].id,
      toStayId: chain[index + 1].id,
      transport: readTransport(raw.transport, local.rides),
    });
  }
  local.stays.forEach((id) => ids.stays.add(id));
  local.sections.forEach((id) => ids.sections.add(id));
  local.rides.forEach((id) => ids.rides.add(id));
  alternativeIds.add(value.id);
  return { id: value.id, fromStayId: mainStays[from].id, toStayId: mainStays[to].id, stays, sections };
}

function readJourney(value: unknown): Journey | null {
  if (!isEntry(value) || !nonEmptyString(value.id) || !nonEmptyString(value.name)) return null;
  const ids: JourneyIds = { stays: new Set(), sections: new Set(), rides: new Set() };
  const stays: Stay[] = [];
  for (const raw of Array.isArray(value.stays) ? value.stays : []) {
    if (stays.length >= MAX_STAYS) break;
    const stay = readStay(raw, ids);
    if (!stay) continue;
    ids.stays.add(stay.id);
    stays.push(stay);
  }
  const sections = readMainSections(Array.isArray(value.sections) ? value.sections : [], stays, ids);
  const alternatives: Alternative[] = [];
  const alternativeIds = new Set<string>();
  let stayCount = stays.length;
  for (const raw of Array.isArray(value.alternatives) ? value.alternatives : []) {
    if (alternatives.length >= MAX_ALTERNATIVES) break;
    const alternative = readAlternative(raw, stays, ids, MAX_STAYS - stayCount, alternativeIds);
    if (!alternative) continue;
    stayCount += alternative.stays.length;
    alternatives.push(alternative);
  }
  const unclassified: UnclassifiedConnection[] = [];
  const unclassifiedIds = new Set<string>();
  for (const raw of Array.isArray(value.unclassified) ? value.unclassified : []) {
    if (unclassified.length >= MAX_UNCLASSIFIED) break;
    if (!isEntry(raw) || !nonEmptyString(raw.id) || unclassifiedIds.has(raw.id)) continue;
    const legs = readLegs(raw.legs, ids.rides);
    if (!legs) continue;
    unclassifiedIds.add(raw.id);
    unclassified.push({ id: raw.id, legs });
  }
  return {
    id: value.id,
    name: value.name,
    currency:
      typeof value.currency === 'string' && CURRENCY.test(value.currency)
        ? value.currency.toUpperCase()
        : DEFAULT_CURRENCY,
    startedAt: isoOrNull(value.startedAt),
    endedAt: isoOrNull(value.endedAt),
    reportOpened: flag(value.reportOpened),
    stays,
    sections,
    alternatives,
    unclassified,
  };
}

/**
 * The stored journeys read from `raw`: unparseable JSON, a value that is not an object or a
 * version that is not a number read as no journeys; malformed journeys, stays, sections, alternatives and
 * connections are dropped or read as defaults; entries beyond the limits are dropped.
 */
export function parseJourneys(raw: string | null): StoredJourneys {
  if (raw === null) return emptyValue();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptyValue();
  }
  if (!isEntry(value) || !finiteNumber(value.version)) return emptyValue();
  const journeys: Journey[] = [];
  const ids = new Set<string>();
  for (const entry of Array.isArray(value.journeys) ? value.journeys : []) {
    if (journeys.length >= MAX_JOURNEYS) break;
    const journey = readJourney(entry);
    if (!journey || ids.has(journey.id)) continue;
    ids.add(journey.id);
    journeys.push(journey);
  }
  const active = journeys.find((journey) => journey.id === value.activeJourneyId && !journey.endedAt);
  return { version: value.version, activeJourneyId: active?.id ?? null, journeys };
}
