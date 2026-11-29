import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import type { Itinerary } from '../api/hopwatch-api';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import i18n, { LOCALE_TAGS } from '../i18n';
import {
  allRides,
  type AlternativeDraft,
  type AlternativeName,
  alternativeName,
  bestFitPairPosition,
  bestFitPosition,
  connectionEnds,
  connectionFromItinerary,
  connectionJourneyName,
  findRide,
  itineraryStorable,
  matchConnection,
  ridesOf,
  routeSections,
  routeStays,
  type StayDraft,
  stayDraftFromLegStop,
} from '../journeys/model';
import { parseJourneys } from '../journeys/parse';
import {
  type Alternative,
  type ConnectionLeg,
  DEFAULT_CURRENCY,
  type Journey,
  JOURNEYS_KEY,
  JOURNEYS_VERSION,
  MAX_ALTERNATIVES,
  MAX_JOURNEY_NAME_LENGTH,
  MAX_JOURNEYS,
  MAX_NIGHTS,
  MAX_SIGHTS_LENGTH,
  MAX_STAY_NAME_LENGTH,
  MAX_STAYS,
  MAX_UNCLASSIFIED,
  type RidePlan,
  type RouteRef,
  type Section,
  type SectionTransport,
  type Stay,
  type StoredJourneys,
} from '../journeys/types';

import { reminderStopOfLeg, useRemindersStore } from './reminders';

/** A status text of a change: a locale key and its parameters; `count` also picks the plural form. */
export interface JourneyMessage {
  key: JourneyMessageKey;
  params: Record<string, string | number>;
}

/** The outcome of a change. `ok` is false when nothing was written; the ids name what the change created. */
export interface JourneyChangeResult {
  ok: boolean;
  messages: JourneyMessage[];
  journeyId?: string;
  stayId?: string;
  sectionId?: string;
  alternativeId?: string;
  /** `addConnection`: the connection fills no empty section; nothing was changed and a placement must be chosen. */
  needsPlacement?: boolean;
  /** `endJourney`: this call set `reportOpened`, so this tab opens the report or shows the "Journey ended" banner. */
  reportClaimed?: boolean;
}

/**
 * Locale keys of the status texts and announcements, with their parameters. Each group belongs to the area that
 * shows the text: `myJourneys` the list, `journeyEditor` the journey page, `journeySave` the planner buttons,
 * `activeJourney` journey mode and the app-level live region.
 */
export const JOURNEY_MESSAGES = {
  /** "My journeys is full ({max} journeys). Delete a journey first." */
  full: 'myJourneys.status.full',
  /** "These journeys were saved by a newer version of Hopwatch and cannot be changed here." */
  readOnly: 'myJourneys.status.readOnly',
  /** "This device has no room for the change. Delete a journey or an unclassified connection." */
  noRoom: 'myJourneys.status.noRoom',
  /** "This journey is not on this device." */
  notFound: 'myJourneys.status.notFound',
  /** "{name} saved." (Edit journey) */
  journeyUpdated: 'myJourneys.status.updated',
  /** "{name} deleted." */
  journeyDeleted: 'myJourneys.status.deleted',
  /** "A journey holds at most {max} unclassified connections. Classify or remove one first." */
  unclassifiedFull: 'myJourneys.status.unclassifiedFull',
  /** "This connection cannot be saved: one of its rides is not in the timetable." */
  notStorable: 'myJourneys.status.notStorable',

  /** "{name} added as stay {n}." */
  stayAdded: 'journeyEditor.status.stayAdded',
  /** "{name} added as an alternative: {alternative}." */
  stayAddedToAlternative: 'journeyEditor.status.stayAddedToAlternative',
  /** "{name} added as stay {n}: an alternative needs a stay before and after it." */
  stayAddedNeedsNeighbours: 'journeyEditor.status.stayAddedNeedsNeighbours',
  /** "A journey holds at most {max} stays." */
  staysFull: 'journeyEditor.status.staysFull',
  /** "{name} saved." (Edit stay) */
  staySaved: 'journeyEditor.status.staySaved',
  /** "{name} is now stay {n}." */
  stayMoved: 'journeyEditor.status.stayMoved',
  /** "{name} removed." */
  stayRemoved: 'journeyEditor.status.stayRemoved',
  /** Plural by `count`: "1 connection moved to Unclassified connections." / "{count} connections moved …" */
  connectionsMoved: 'journeyEditor.status.connectionsMoved',
  /** "Walk / other transport of {from} to {to} removed." */
  transportDiscarded: 'journeyEditor.status.transportDiscarded',
  /** "Alternative {name} removed." */
  alternativeRemoved: 'journeyEditor.status.alternativeRemoved',
  /** "Alternative {name} added." */
  alternativeAdded: 'journeyEditor.status.alternativeAdded',
  /** "This alternative already exists." */
  alternativeExists: 'journeyEditor.status.alternativeExists',
  /** "A journey holds at most {max} alternative routes." */
  alternativesFull: 'journeyEditor.status.alternativesFull',
  /** "{name} applied." */
  alternativeApplied: 'journeyEditor.status.alternativeApplied',
  /** "Transport of {from} to {to} saved." (walk / hike / other transport) */
  transportSaved: 'journeyEditor.status.transportSaved',
  /** "Transport of {from} to {to} removed." (Remove transport) */
  transportRemoved: 'journeyEditor.status.transportRemoved',
  /** "Plan and realisation saved." */
  ridePlanSaved: 'journeyEditor.status.ridePlanSaved',
  /** "Connection removed." */
  connectionRemoved: 'journeyEditor.status.connectionRemoved',

  /** "Journey saved: {name}." */
  journeySaved: 'journeySave.status.saved',
  /** "Added to {journey}: {from} to {to}." */
  addedToSection: 'journeySave.status.addedToSection',
  /** "Added to {journey}: alternative {name}." */
  addedAsAlternative: 'journeySave.status.addedAsAlternative',
  /** "Added to {journey}: new stays {first} and {second}." */
  addedNewStays: 'journeySave.status.addedNewStays',
  /** "Added to {journey}: new stay {name}." */
  addedNewStay: 'journeySave.status.addedNewStay',
  /** "Added to {journey}: Unclassified connections." */
  addedUnclassified: 'journeySave.status.addedUnclassified',
  /** "Transport of {from} to {to} set." */
  transportSet: 'journeySave.status.transportSet',

  /** "Journey {name} started." (app-level live region) */
  journeyStarted: 'activeJourney.announce.started',
  /** "Journey {name} ended." (app-level live region) */
  journeyEnded: 'activeJourney.announce.ended',
  /** "Switched to {name}." (app-level live region) */
  switched: 'activeJourney.announce.switched',
  /** "Added as alternative {name}." */
  catchUpAdded: 'activeJourney.status.addedAsAlternative',
  /** "Marked as missed." */
  markedMissed: 'activeJourney.status.markedMissed',
} as const;

export type JourneyMessageKey = (typeof JOURNEY_MESSAGES)[keyof typeof JOURNEY_MESSAGES];

/** Locale keys of the derived alternative names: `skip`/`via` take `{stays}` (a list), `otherWay` `{from}`, `{to}`. */
export const ALTERNATIVE_NAME_KEYS = {
  skip: 'journeyEditor.alternativeName.skip',
  via: 'journeyEditor.alternativeName.via',
  otherWay: 'journeyEditor.alternativeName.otherWay',
} as const;

type Translate = (key: string, named: Record<string, unknown>, plural?: number) => string;

function globalTranslate(): Translate {
  const t = i18n.global.t as unknown as (key: string, ...args: unknown[]) => string;
  return (key, named, plural) => (plural === undefined ? t(key, named) : t(key, named, plural));
}

function localeTag(): string {
  return LOCALE_TAGS[i18n.global.locale.value];
}

/** Names joined as a list in the interface language: "A, B and C". */
export function formatNameList(names: readonly string[]): string {
  return new Intl.ListFormat(localeTag(), { type: 'conjunction' }).format(names);
}

/** The text of a derived alternative name in the interface language. */
export function formatAlternativeName(name: AlternativeName, translate: Translate = globalTranslate()): string {
  if (name.kind === 'otherWay') return translate(ALTERNATIVE_NAME_KEYS.otherWay, { from: name.from, to: name.to });
  return translate(ALTERNATIVE_NAME_KEYS[name.kind], { stays: formatNameList(name.stays) });
}

/** The name of an alternative of `journey` as shown. */
export function alternativeDisplayName(journey: Journey, alternative: Alternative): string {
  return formatAlternativeName(alternativeName(journey, alternative));
}

/** The status text of a change's messages, joined by spaces; `translate` defaults to the app's `t`. */
export function messagesText(messages: readonly JourneyMessage[], translate: Translate = globalTranslate()): string {
  return messages
    .map(({ key, params }) =>
      typeof params.count === 'number' ? translate(key, params, params.count) : translate(key, params),
    )
    .join(' ');
}

/** Name and currency of a journey (dialogs "New journey", "Edit journey"); trimmed and validated by the dialog. */
export interface JourneyInput {
  name: string;
  currency: string;
}

/** Fields of the dialog "Edit stay". */
export interface StayInput {
  name: string;
  arrival: string | null;
  departure: string | null;
  nights: number;
  sights: string;
}

/** Where "Add to" puts a new stay. */
export type AddStayTarget =
  { kind: 'main' } | { kind: 'newAlternative' } | { kind: 'alternative'; alternativeId: string };

/** "Position": best fit, at the start, or after a stay of the chosen route. */
export type StayPosition = { kind: 'bestFit' } | { kind: 'start' } | { kind: 'after'; stayId: string };

/** Fields of the dialog "Plan and realisation"; the store sets the `…ByUser` flags for changed values. */
export interface RidePlanInput {
  plan: RidePlan;
  used: boolean;
  paid: boolean;
  pricePaid: string | null;
  hasTicket: boolean;
  actualDeparture: string | null;
  actualArrival: string | null;
}

/** An automatic realisation update of one ride from its trip status; only changed values are written. */
export interface RideStatusUpdate {
  rideId: string;
  actualDeparture?: string;
  actualArrival?: string;
  cancelled?: boolean;
  used?: boolean;
  fromPlatform?: string | null;
  toPlatform?: string | null;
  /** A new trip id found by the re-lookup of a ride. */
  tripId?: string;
  notInTimetable?: boolean;
}

/** "Use the connection as". */
export type ConnectionPlacement =
  | { kind: 'section'; sectionId: string }
  | { kind: 'alternative'; fromStayId: string; toStayId: string }
  | { kind: 'newStays' }
  | { kind: 'unclassified' };

/** The connection to classify: a planner itinerary, or one of the journey's unclassified connections. */
export type ConnectionSource = { kind: 'itinerary'; itinerary: Itinerary } | { kind: 'unclassified'; id: string };

/** Reads the stored text; malformed entries are dropped or read as defaults. */
export { parseJourneys };

/** The text written for `value`. */
export function serializeJourneys(value: StoredJourneys): string {
  return JSON.stringify(value);
}

export function newJourneyId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function message(key: JourneyMessageKey, params: Record<string, string | number> = {}): JourneyMessage {
  return { key, params };
}

/** What a change computes from the value stored now: the next value (null: write nothing) and the result. */
export interface ChangeOutcome {
  next: StoredJourneys | null;
  result: JourneyChangeResult;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Editing rules (pure, on a copy of the stored value)                                                           */
/* ------------------------------------------------------------------------------------------------------------ */

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function nowIso(): string {
  return new Date().toISOString();
}

function failed(...messages: JourneyMessage[]): JourneyChangeResult {
  return { ok: false, messages };
}

/** The outcome of an edit of one journey; `unchanged` writes nothing although the edit succeeded. */
type EditResult = JourneyChangeResult & { unchanged?: boolean };

function stayCount(journey: Journey): number {
  return journey.stays.length + journey.alternatives.reduce((sum, alternative) => sum + alternative.stays.length, 0);
}

function stayById(journey: Journey, stayId: string): Stay | undefined {
  return (
    journey.stays.find((stay) => stay.id === stayId) ??
    journey.alternatives.flatMap((alternative) => alternative.stays).find((stay) => stay.id === stayId)
  );
}

function stayName(journey: Journey, stayId: string): string {
  return stayById(journey, stayId)?.name ?? '';
}

interface FoundSection {
  section: Section;
  route: RouteRef;
  alternative: Alternative | null;
  from: Stay;
  to: Stay;
}

function findSection(journey: Journey, sectionId: string): FoundSection | null {
  const routes: { route: RouteRef; alternative: Alternative | null }[] = [
    { route: { kind: 'main' }, alternative: null },
    ...journey.alternatives.map((alternative) => ({
      route: { kind: 'alternative', alternativeId: alternative.id } as RouteRef,
      alternative,
    })),
  ];
  for (const { route, alternative } of routes) {
    const sections = routeSections(journey, route);
    const index = sections.findIndex((section) => section.id === sectionId);
    if (index < 0) continue;
    const stays = routeStays(journey, route);
    if (!stays[index] || !stays[index + 1]) return null;
    return { section: sections[index], route, alternative, from: stays[index], to: stays[index + 1] };
  }
  return null;
}

function stayFromDraft(draft: StayDraft): Stay {
  return {
    id: newJourneyId(),
    name: draft.name.trim().slice(0, MAX_STAY_NAME_LENGTH),
    kind: draft.kind,
    lat: draft.lat,
    lon: draft.lon,
    ...(draft.timeZone ? { timeZone: draft.timeZone } : {}),
    stop: draft.stop ? clone(draft.stop) : null,
    arrival: draft.arrival ?? null,
    departure: draft.departure ?? null,
    nights: clampNights(draft.nights ?? 0),
    sights: (draft.sights ?? '').slice(0, MAX_SIGHTS_LENGTH),
  };
}

function clampNights(nights: number): number {
  return Number.isInteger(nights) ? Math.max(0, Math.min(MAX_NIGHTS, nights)) : 0;
}

function emptySection(fromStayId: string, toStayId: string): Section {
  return { id: newJourneyId(), fromStayId, toStayId, transport: null };
}

/**
 * Sections chaining `stays`: a section whose two stays are still consecutive keeps its id and transport, the others
 * are new without transport. Sections that no longer fit are added to `removed`.
 */
function rebuildChain(stays: readonly Stay[], previous: readonly Section[], removed: Section[]): Section[] {
  const used = new Set<string>();
  const sections: Section[] = [];
  for (let index = 0; index + 1 < stays.length; index += 1) {
    const from = stays[index].id;
    const to = stays[index + 1].id;
    const kept = previous.find(
      (section) => section.fromStayId === from && section.toStayId === to && !used.has(section.id),
    );
    if (kept) {
      used.add(kept.id);
      sections.push(kept);
    } else {
      sections.push(emptySection(from, to));
    }
  }
  removed.push(...previous.filter((section) => !used.has(section.id)));
  return sections;
}

/** The legs of a connection as kept in "Unclassified connections": without geometry. */
function unclassifiedLegs(legs: readonly ConnectionLeg[]): ConnectionLeg[] {
  return legs.map((leg) => (leg.kind === 'ride' ? { ...leg, geometry: [] } : leg));
}

/**
 * Settles a journey after stays were reordered, removed or inserted: connections of `removed` sections
 * move to "Unclassified connections", their walk / other transport is discarded, and alternatives whose `from` or
 * `to` is no longer a main stay, or whose `from` is no longer before `to`, are removed. Names come from `before`.
 * Returns the status additions, or null when "Unclassified connections" would hold too many connections.
 */
function settle(before: Journey, journey: Journey, removed: readonly Section[]): JourneyMessage[] | null {
  const messages: JourneyMessage[] = [];
  let moved = 0;
  for (const section of removed) {
    const transport = section.transport;
    if (!transport) continue;
    if (transport.kind === 'connection') {
      journey.unclassified.push({ id: newJourneyId(), legs: unclassifiedLegs(transport.legs) });
      moved += 1;
    } else {
      messages.push(
        message(JOURNEY_MESSAGES.transportDiscarded, {
          from: stayName(before, section.fromStayId),
          to: stayName(before, section.toStayId),
        }),
      );
    }
  }
  if (journey.unclassified.length > MAX_UNCLASSIFIED) return null;
  if (moved) messages.unshift(message(JOURNEY_MESSAGES.connectionsMoved, { count: moved }));
  const position = (stayId: string) => journey.stays.findIndex((stay) => stay.id === stayId);
  journey.alternatives = journey.alternatives.filter((alternative) => {
    const from = position(alternative.fromStayId);
    const to = position(alternative.toStayId);
    if (from >= 0 && to > from) return true;
    const original = before.alternatives.find((entry) => entry.id === alternative.id);
    const name = original ? alternativeDisplayName(before, original) : alternativeDisplayName(journey, alternative);
    messages.push(message(JOURNEY_MESSAGES.alternativeRemoved, { name }));
    return false;
  });
  return messages;
}

/** Rebuilds the main sections after a change of the main stays and settles the journey. */
function settleMain(before: Journey, journey: Journey): JourneyMessage[] | null {
  const removed: Section[] = [];
  journey.sections = rebuildChain(journey.stays, before.sections, removed);
  return settle(before, journey, removed);
}

/** Rebuilds an alternative's sections after a change of its own stays and settles the journey. */
function settleAlternative(before: Journey, journey: Journey, alternative: Alternative): JourneyMessage[] | null {
  const from = journey.stays.find((stay) => stay.id === alternative.fromStayId);
  const to = journey.stays.find((stay) => stay.id === alternative.toStayId);
  if (!from || !to) return settle(before, journey, []);
  const removed: Section[] = [];
  alternative.sections = rebuildChain([from, ...alternative.stays, to], alternative.sections, removed);
  return settle(before, journey, removed);
}

function unclassifiedFull(): JourneyChangeResult {
  return failed(message(JOURNEY_MESSAGES.unclassifiedFull, { max: MAX_UNCLASSIFIED }));
}

function rideIds(journey: Journey): Set<string> {
  const ids = new Set(allRides(journey).map((entry) => entry.ride.id));
  for (const connection of journey.unclassified) for (const ride of ridesOf(connection.legs)) ids.add(ride.id);
  return ids;
}

/** Copies of `legs` whose ride ids are unique in `journey`: a repeated id is replaced by a new one. */
function withUniqueRideIds(journey: Journey, legs: readonly ConnectionLeg[]): ConnectionLeg[] {
  const ids = rideIds(journey);
  return clone(legs).map((leg) => {
    if (leg.kind !== 'ride') return leg;
    const id = ids.has(leg.id) ? newJourneyId() : leg.id;
    ids.add(id);
    return { ...leg, id };
  });
}

function sectionNames(found: FoundSection): { from: string; to: string } {
  return { from: found.from.name, to: found.to.name };
}

/**
 * "Apply": the alternative's stays and sections become the main route between `from` and `to`, and the
 * bypassed main stays and sections become a new alternative in its place. Returns the status additions of `settle`
 * and the first stay after `from`, or null when the alternative does not fit the main route.
 */
function applyAlternativeTo(
  journey: Journey,
  alternativeId: string,
): { messages: JourneyMessage[]; firstStayId: string; newAlternativeId: string } | null {
  const before = clone(journey);
  const index = journey.alternatives.findIndex((entry) => entry.id === alternativeId);
  const alternative = journey.alternatives[index];
  if (!alternative) return null;
  const from = journey.stays.findIndex((stay) => stay.id === alternative.fromStayId);
  const to = journey.stays.findIndex((stay) => stay.id === alternative.toStayId);
  if (from < 0 || to <= from) return null;
  const bypassed: Alternative = {
    id: newJourneyId(),
    fromStayId: alternative.fromStayId,
    toStayId: alternative.toStayId,
    stays: journey.stays.slice(from + 1, to),
    sections: journey.sections.slice(from, to),
  };
  journey.stays = [...journey.stays.slice(0, from + 1), ...alternative.stays, ...journey.stays.slice(to)];
  journey.sections = [...journey.sections.slice(0, from), ...alternative.sections, ...journey.sections.slice(to)];
  journey.alternatives.splice(index, 1, bypassed);
  const messages = settle(before, journey, []) ?? [];
  return { messages, firstStayId: journey.stays[from + 1].id, newAlternativeId: bypassed.id };
}

/** Puts a connection into "New stays"; the result names the new stays, or a failure. */
function placeAsNewStays(
  journey: Journey,
  legs: ConnectionLeg[],
): { result: EditResult } | { messages: JourneyMessage[]; sectionId: string; added: Stay[] } {
  const before = clone(journey);
  const match = matchConnection(journey, legs);
  const ends = connectionEnds(legs);
  if (!ends || !match.newStaysAllowed) return { result: failed() };
  const rides = ridesOf(legs);
  const first = rides[0];
  const last = rides[rides.length - 1];
  const startIndex = match.startStayId ? journey.stays.findIndex((stay) => stay.id === match.startStayId) : -1;
  const endIndex = match.endStayId ? journey.stays.findIndex((stay) => stay.id === match.endStayId) : -1;
  const start = (): Stay =>
    stayFromDraft(
      stayDraftFromLegStop(ends.boarding, first?.mode ?? null, {
        departure: first?.plan.departure ?? first?.scheduledDeparture,
      }),
    );
  const end = (): Stay =>
    stayFromDraft(
      stayDraftFromLegStop(ends.exit, last?.mode ?? null, { arrival: last?.plan.arrival ?? last?.scheduledArrival }),
    );
  const added: Stay[] = [];
  let fromIndex: number;
  if (startIndex >= 0 && endIndex >= 0) {
    fromIndex = startIndex;
  } else if (startIndex >= 0) {
    added.push(end());
    journey.stays.splice(startIndex + 1, 0, ...added);
    fromIndex = startIndex;
  } else if (endIndex >= 0) {
    added.push(start());
    journey.stays.splice(endIndex, 0, ...added);
    fromIndex = endIndex;
  } else {
    added.push(start(), end());
    const position = bestFitPairPosition(journey.stays, added[0], added[1]).index;
    journey.stays.splice(position, 0, ...added);
    fromIndex = position;
  }
  if (stayCount(journey) > MAX_STAYS) {
    return { result: failed(message(JOURNEY_MESSAGES.staysFull, { max: MAX_STAYS })) };
  }
  const messages = settleMain(before, journey);
  if (!messages) return { result: unclassifiedFull() };
  const section = journey.sections[fromIndex];
  section.transport = { kind: 'connection', legs };
  return { messages, sectionId: section.id, added };
}

/**
 * Removes the "Get moving" reminders of deleted journeys and of rides no longer in their journey, and follows a changed
 * scheduled departure or boarding stop of a ride.
 */
function followReminders(before: StoredJourneys, after: StoredJourneys): void {
  const reminders = useRemindersStore();
  for (const journey of before.journeys) {
    const hasReminders = reminders.reminders.some(
      (reminder) => reminder.source.kind === 'journey' && reminder.source.journeyId === journey.id,
    );
    if (!hasReminders) continue;
    const next = after.journeys.find((entry) => entry.id === journey.id);
    if (!next) {
      reminders.removeForJourney(journey.id);
      continue;
    }
    const rides = allRides(next).map((entry) => entry.ride);
    reminders.removeForJourney(
      next.id,
      rides.map((ride) => ride.id),
    );
    for (const ride of rides) {
      if (!reminders.forRide(next.id, ride.id)) continue;
      reminders.updateForRide(next.id, ride.id, {
        scheduledDeparture: ride.scheduledDeparture,
        boarding: reminderStopOfLeg(ride.from),
      });
    }
  }
}

/**
 * The journeys ("My journeys"), kept on the device. Every change re-reads the stored value, applies the change and
 * writes the result inside the `hopwatch.journeys` Web Lock; a change in another tab reloads it.
 */
export const useJourneysStore = defineStore('journeys', () => {
  /** The value while device storage is unavailable; the journeys then last for the page load. */
  let memory: StoredJourneys | null = null;

  function read(): StoredJourneys {
    const raw = readDeviceValue(JOURNEYS_KEY);
    return raw === null && memory ? memory : parseJourneys(raw);
  }

  const stored = ref<StoredJourneys>(read());

  const journeys = computed(() => stored.value.journeys);
  const activeJourneyId = computed(() => stored.value.activeJourneyId);
  const activeJourney = computed(
    () => stored.value.journeys.find((journey) => journey.id === stored.value.activeJourneyId) ?? null,
  );
  /** The value was written by a newer version of the app; it is shown and never written. */
  const readOnly = computed(() => stored.value.version > JOURNEYS_VERSION);

  function journeyById(id: string): Journey | null {
    return stored.value.journeys.find((journey) => journey.id === id) ?? null;
  }

  function reload(): void {
    stored.value = read();
  }

  function applyLocked(apply: (current: StoredJourneys) => ChangeOutcome): JourneyChangeResult {
    const current = read();
    stored.value = current;
    if (current.version > JOURNEYS_VERSION) return { ok: false, messages: [message(JOURNEY_MESSAGES.readOnly)] };
    const { next, result } = apply(current);
    if (!next) return result;
    const value: StoredJourneys = { ...next, version: JOURNEYS_VERSION };
    const text = serializeJourneys(value);
    const previous = readDeviceValue(JOURNEYS_KEY);
    const outcome = writeDeviceValue(JOURNEYS_KEY, text);
    if (outcome !== 'written' || readDeviceValue(JOURNEYS_KEY) !== text) {
      // A stored previous value or a quota error means the storage works and has no room.
      if (previous !== null || outcome !== 'unavailable') {
        if (previous !== null && readDeviceValue(JOURNEYS_KEY) !== previous) writeDeviceValue(JOURNEYS_KEY, previous);
        stored.value = current;
        return { ok: false, messages: [message(JOURNEY_MESSAGES.noRoom)] };
      }
      memory = value;
    } else {
      memory = null;
    }
    stored.value = value;
    followReminders(current, value);
    return result;
  }

  /** Applies `apply` to the value stored now and writes the result, inside the Web Lock when the browser has it. */
  async function change(apply: (current: StoredJourneys) => ChangeOutcome): Promise<JourneyChangeResult> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks?.request) return locks.request(JOURNEYS_KEY, () => applyLocked(apply));
    return applyLocked(apply);
  }

  /** Applies `edit` to a copy of the journey `journeyId` and writes the result when the edit succeeds. */
  function editJourney(
    journeyId: string,
    edit: (journey: Journey, value: StoredJourneys) => EditResult,
  ): Promise<JourneyChangeResult> {
    return change((current) => {
      const index = current.journeys.findIndex((journey) => journey.id === journeyId);
      if (index < 0) return { next: null, result: failed(message(JOURNEY_MESSAGES.notFound)) };
      const next = clone(current);
      const { unchanged, ...result } = edit(next.journeys[index], next);
      return { next: result.ok && !unchanged ? next : null, result: { journeyId, ...result } };
    });
  }

  /** "New journey": first in the list. */
  async function createJourney(input: JourneyInput): Promise<JourneyChangeResult> {
    return change((current) => {
      if (current.journeys.length >= MAX_JOURNEYS) {
        return { next: null, result: failed(message(JOURNEY_MESSAGES.full, { max: MAX_JOURNEYS })) };
      }
      const journey: Journey = {
        id: newJourneyId(),
        name: input.name.trim().slice(0, MAX_JOURNEY_NAME_LENGTH),
        currency: input.currency.trim().toUpperCase() || DEFAULT_CURRENCY,
        startedAt: null,
        endedAt: null,
        reportOpened: false,
        stays: [],
        sections: [],
        alternatives: [],
        unclassified: [],
      };
      return {
        next: { ...current, journeys: [journey, ...current.journeys] },
        result: { ok: true, messages: [], journeyId: journey.id },
      };
    });
  }

  /** "Edit journey": name and currency. */
  async function updateJourney(journeyId: string, input: JourneyInput): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      journey.name = input.name.trim().slice(0, MAX_JOURNEY_NAME_LENGTH);
      journey.currency = input.currency.trim().toUpperCase() || DEFAULT_CURRENCY;
      return { ok: true, messages: [message(JOURNEY_MESSAGES.journeyUpdated, { name: journey.name })] };
    });
  }

  /** "Delete journey": deleting the active journey also ends it, without its report. */
  async function deleteJourney(journeyId: string): Promise<JourneyChangeResult> {
    return change((current) => {
      const journey = current.journeys.find((entry) => entry.id === journeyId);
      if (!journey) return { next: null, result: failed(message(JOURNEY_MESSAGES.notFound)) };
      return {
        next: {
          ...current,
          activeJourneyId: current.activeJourneyId === journeyId ? null : current.activeJourneyId,
          journeys: current.journeys.filter((entry) => entry.id !== journeyId),
        },
        result: { ok: true, messages: [message(JOURNEY_MESSAGES.journeyDeleted, { name: journey.name })], journeyId },
      };
    });
  }

  /**
   * "Add a stay" and the map popup: to the main route, as a new alternative between the
   * main stays around the position, or among an alternative's own stays. Result `stayId`, and `alternativeId` when
   * the stay went to an alternative.
   */
  async function addStay(
    journeyId: string,
    draft: StayDraft,
    target: AddStayTarget,
    position: StayPosition,
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      if (stayCount(journey) >= MAX_STAYS) return failed(message(JOURNEY_MESSAGES.staysFull, { max: MAX_STAYS }));
      const before = clone(journey);
      const stay = stayFromDraft(draft);
      if (target.kind === 'alternative') {
        const alternative = journey.alternatives.find((entry) => entry.id === target.alternativeId);
        const chain = alternative ? routeStays(journey, { kind: 'alternative', alternativeId: alternative.id }) : [];
        if (!alternative || chain.length < 2) return failed(message(JOURNEY_MESSAGES.notFound));
        let index = bestFitPosition(chain, stay, { first: 0, last: chain.length - 1 }).index;
        if (position.kind === 'start') index = 1;
        if (position.kind === 'after') {
          const after = chain.findIndex((entry) => entry.id === position.stayId);
          if (after >= 0) index = Math.max(1, Math.min(chain.length - 1, after + 1));
        }
        alternative.stays.splice(index - 1, 0, stay);
        const additions = settleAlternative(before, journey, alternative);
        if (!additions) return unclassifiedFull();
        return {
          ok: true,
          messages: [
            message(JOURNEY_MESSAGES.stayAddedToAlternative, {
              name: stay.name,
              alternative: alternativeDisplayName(journey, alternative),
            }),
            ...additions,
          ],
          stayId: stay.id,
          alternativeId: alternative.id,
        };
      }
      let index = bestFitPosition(journey.stays, stay).index;
      if (position.kind === 'start') index = 0;
      if (position.kind === 'after') {
        const after = journey.stays.findIndex((entry) => entry.id === position.stayId);
        if (after >= 0) index = after + 1;
      }
      const inside = index > 0 && index < journey.stays.length;
      if (target.kind === 'newAlternative' && inside) {
        if (journey.alternatives.length >= MAX_ALTERNATIVES) {
          return failed(message(JOURNEY_MESSAGES.alternativesFull, { max: MAX_ALTERNATIVES }));
        }
        const from = journey.stays[index - 1].id;
        const to = journey.stays[index].id;
        const alternative: Alternative = {
          id: newJourneyId(),
          fromStayId: from,
          toStayId: to,
          stays: [stay],
          sections: [emptySection(from, stay.id), emptySection(stay.id, to)],
        };
        journey.alternatives.push(alternative);
        return {
          ok: true,
          messages: [
            message(JOURNEY_MESSAGES.stayAddedToAlternative, {
              name: stay.name,
              alternative: alternativeDisplayName(journey, alternative),
            }),
          ],
          stayId: stay.id,
          alternativeId: alternative.id,
        };
      }
      journey.stays.splice(index, 0, stay);
      const additions = settleMain(before, journey);
      if (!additions) return unclassifiedFull();
      const key =
        target.kind === 'newAlternative' ? JOURNEY_MESSAGES.stayAddedNeedsNeighbours : JOURNEY_MESSAGES.stayAdded;
      return {
        ok: true,
        messages: [message(key, { name: stay.name, n: index + 1 }), ...additions],
        stayId: stay.id,
      };
    });
  }

  /** "Edit stay": a main or alternative stay. */
  async function updateStay(journeyId: string, stayId: string, input: StayInput): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const stay = stayById(journey, stayId);
      if (!stay) return failed(message(JOURNEY_MESSAGES.notFound));
      stay.name = input.name.trim().slice(0, MAX_STAY_NAME_LENGTH) || stay.name;
      stay.arrival = input.arrival;
      stay.departure = input.departure;
      stay.nights = clampNights(input.nights);
      stay.sights = input.sights.slice(0, MAX_SIGHTS_LENGTH);
      return { ok: true, messages: [message(JOURNEY_MESSAGES.staySaved, { name: stay.name })], stayId };
    });
  }

  /** "Move up" / "Move down": swaps a main stay with its neighbour. */
  async function moveStay(journeyId: string, stayId: string, direction: 'up' | 'down'): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const index = journey.stays.findIndex((stay) => stay.id === stayId);
      if (index < 0) return failed(message(JOURNEY_MESSAGES.notFound));
      const other = direction === 'up' ? index - 1 : index + 1;
      if (other < 0 || other >= journey.stays.length) return failed();
      const before = clone(journey);
      [journey.stays[index], journey.stays[other]] = [journey.stays[other], journey.stays[index]];
      const additions = settleMain(before, journey);
      if (!additions) return unclassifiedFull();
      return {
        ok: true,
        messages: [
          message(JOURNEY_MESSAGES.stayMoved, { name: journey.stays[other].name, n: other + 1 }),
          ...additions,
        ],
        stayId,
      };
    });
  }

  /** "Remove": a main stay, or an alternative's own stay. */
  async function removeStay(journeyId: string, stayId: string): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const before = clone(journey);
      const name = stayName(journey, stayId);
      const index = journey.stays.findIndex((stay) => stay.id === stayId);
      let additions: JourneyMessage[] | null;
      if (index >= 0) {
        journey.stays.splice(index, 1);
        additions = settleMain(before, journey);
      } else {
        const alternative = journey.alternatives.find((entry) => entry.stays.some((stay) => stay.id === stayId));
        if (!alternative) return failed(message(JOURNEY_MESSAGES.notFound));
        alternative.stays = alternative.stays.filter((stay) => stay.id !== stayId);
        additions = settleAlternative(before, journey, alternative);
      }
      if (!additions) return unclassifiedFull();
      return { ok: true, messages: [message(JOURNEY_MESSAGES.stayRemoved, { name }), ...additions], stayId };
    });
  }

  /** "Skip": an alternative from the stay before to the stay after, with one empty section. */
  async function skipStay(journeyId: string, stayId: string): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const index = journey.stays.findIndex((stay) => stay.id === stayId);
      if (index < 0) return failed(message(JOURNEY_MESSAGES.notFound));
      if (index === 0 || index === journey.stays.length - 1) return failed();
      const from = journey.stays[index - 1].id;
      const to = journey.stays[index + 1].id;
      const exists = journey.alternatives.some(
        (entry) => entry.fromStayId === from && entry.toStayId === to && !entry.stays.length,
      );
      if (exists) return failed(message(JOURNEY_MESSAGES.alternativeExists));
      if (journey.alternatives.length >= MAX_ALTERNATIVES) {
        return failed(message(JOURNEY_MESSAGES.alternativesFull, { max: MAX_ALTERNATIVES }));
      }
      const alternative: Alternative = {
        id: newJourneyId(),
        fromStayId: from,
        toStayId: to,
        stays: [],
        sections: [emptySection(from, to)],
      };
      journey.alternatives.push(alternative);
      return {
        ok: true,
        messages: [message(JOURNEY_MESSAGES.alternativeAdded, { name: alternativeDisplayName(journey, alternative) })],
        alternativeId: alternative.id,
      };
    });
  }

  /** "Mark as walk / hike / other transport" and "Remove transport"; null removes the transport. */
  async function setTransport(
    journeyId: string,
    sectionId: string,
    transport: SectionTransport | null,
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const found = findSection(journey, sectionId);
      if (!found) return failed(message(JOURNEY_MESSAGES.notFound));
      if (transport?.kind === 'connection') {
        found.section.transport = { kind: 'connection', legs: withUniqueRideIds(journey, transport.legs) };
      } else {
        found.section.transport = transport ? clone(transport) : null;
      }
      const key = transport ? JOURNEY_MESSAGES.transportSaved : JOURNEY_MESSAGES.transportRemoved;
      return { ok: true, messages: [message(key, sectionNames(found))], sectionId };
    });
  }

  /** "Use for <from> to <to>": the connection replaces any transport of the section. */
  async function useConnectionForSection(
    journeyId: string,
    sectionId: string,
    itinerary: Itinerary,
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const found = findSection(journey, sectionId);
      if (!found) return failed(message(JOURNEY_MESSAGES.notFound));
      if (!itineraryStorable(itinerary)) return failed(message(JOURNEY_MESSAGES.notStorable));
      found.section.transport = { kind: 'connection', legs: connectionFromItinerary(itinerary, newJourneyId) };
      return { ok: true, messages: [message(JOURNEY_MESSAGES.transportSet, sectionNames(found))], sectionId };
    });
  }

  /**
   * "Plan and realisation". A changed "Used" sets `usedByUser`, changed actual times set
   * `departureByUser` / `arrivalByUser`.
   */
  async function saveRidePlan(journeyId: string, rideId: string, input: RidePlanInput): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const ride = findRide(journey, rideId)?.ride;
      if (!ride) return failed(message(JOURNEY_MESSAGES.notFound));
      const realisation = ride.realisation;
      ride.plan = { ...input.plan };
      if (input.used !== realisation.used) {
        realisation.used = input.used;
        realisation.usedByUser = true;
        if (input.used) realisation.missed = false;
      }
      realisation.paid = input.paid;
      realisation.pricePaid = input.pricePaid;
      realisation.hasTicket = input.hasTicket;
      if (input.actualDeparture !== realisation.departure) {
        realisation.departure = input.actualDeparture;
        realisation.departureByUser = true;
      }
      if (input.actualArrival !== realisation.arrival) {
        realisation.arrival = input.actualArrival;
        realisation.arrivalByUser = true;
      }
      return { ok: true, messages: [message(JOURNEY_MESSAGES.ridePlanSaved)] };
    });
  }

  /**
   * Automatic realisation updates from trip statuses. Only changed values are
   * written; values set by the user are never overwritten, `used` is not set on a ride marked missed, and an unknown
   * platform does not replace a known one. Nothing is written when nothing changes.
   */
  async function applyRideStatuses(journeyId: string, updates: RideStatusUpdate[]): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      let changed = false;
      const set = <T extends object, K extends keyof T>(target: T, key: K, value: T[K]) => {
        if (target[key] === value) return;
        target[key] = value;
        changed = true;
      };
      for (const update of updates) {
        const ride = findRide(journey, update.rideId)?.ride;
        if (!ride) continue;
        const realisation = ride.realisation;
        if (update.actualDeparture !== undefined && !realisation.departureByUser) {
          set(realisation, 'departure', update.actualDeparture);
        }
        if (update.actualArrival !== undefined && !realisation.arrivalByUser) {
          set(realisation, 'arrival', update.actualArrival);
        }
        if (update.cancelled !== undefined) set(realisation, 'cancelled', update.cancelled);
        if (update.used !== undefined && !realisation.usedByUser && !realisation.missed) {
          set(realisation, 'used', update.used);
        }
        if (update.fromPlatform) set(ride.from, 'platform', update.fromPlatform);
        if (update.toPlatform) set(ride.to, 'platform', update.toPlatform);
        if (update.tripId) set(ride, 'tripId', update.tripId);
        if (update.notInTimetable !== undefined) set(realisation, 'notInTimetable', update.notInTimetable);
      }
      return { ok: true, messages: [], unchanged: !changed };
    });
  }

  /** "I missed it" and its "Undo": missed sets `used: false`. */
  async function markRideMissed(journeyId: string, rideId: string, missed: boolean): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const ride = findRide(journey, rideId)?.ride;
      if (!ride) return failed(message(JOURNEY_MESSAGES.notFound));
      ride.realisation.missed = missed;
      if (missed) ride.realisation.used = false;
      return { ok: true, messages: missed ? [message(JOURNEY_MESSAGES.markedMissed)] : [] };
    });
  }

  /**
   * "Add to the journey" / "Add and switch": adds the drafted alternative; with `switchTo` it is applied
   * at once as by "Switch", and the messages also hold `switched`. Repeated ride ids get new ones.
   */
  async function addAlternative(
    journeyId: string,
    draft: AlternativeDraft,
    options: { switchTo?: boolean } = {},
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const from = journey.stays.findIndex((stay) => stay.id === draft.fromStayId);
      const to = journey.stays.findIndex((stay) => stay.id === draft.toStayId);
      if (from < 0 || to <= from) return failed(message(JOURNEY_MESSAGES.notFound));
      if (journey.alternatives.length >= MAX_ALTERNATIVES) {
        return failed(message(JOURNEY_MESSAGES.alternativesFull, { max: MAX_ALTERNATIVES }));
      }
      if (stayCount(journey) + draft.stays.length > MAX_STAYS) {
        return failed(message(JOURNEY_MESSAGES.staysFull, { max: MAX_STAYS }));
      }
      const stays = draft.stays.map(stayFromDraft);
      const chain = [journey.stays[from], ...stays, journey.stays[to]];
      const sections = chain.slice(1).map((stay, index): Section => {
        const transport = draft.sections[index] ?? null;
        return {
          ...emptySection(chain[index].id, stay.id),
          transport:
            transport?.kind === 'connection'
              ? { kind: 'connection', legs: withUniqueRideIds(journey, transport.legs) }
              : transport
                ? clone(transport)
                : null,
        };
      });
      const alternative: Alternative = {
        id: newJourneyId(),
        fromStayId: draft.fromStayId,
        toStayId: draft.toStayId,
        stays,
        sections,
      };
      journey.alternatives.push(alternative);
      const name = alternativeDisplayName(journey, alternative);
      const messages = [message(JOURNEY_MESSAGES.catchUpAdded, { name })];
      if (!options.switchTo) return { ok: true, messages, alternativeId: alternative.id };
      const applied = applyAlternativeTo(journey, alternative.id);
      if (!applied) return failed(message(JOURNEY_MESSAGES.notFound));
      return {
        ok: true,
        messages: [...messages, message(JOURNEY_MESSAGES.switched, { name }), ...applied.messages],
        alternativeId: applied.newAlternativeId,
        stayId: applied.firstStayId,
      };
    });
  }

  /**
   * "Apply". Result `stayId`: the first stay after `from`; `alternativeId`: the alternative made
   * of the bypassed part.
   */
  async function applyAlternative(journeyId: string, alternativeId: string): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const alternative = journey.alternatives.find((entry) => entry.id === alternativeId);
      if (!alternative) return failed(message(JOURNEY_MESSAGES.notFound));
      const name = alternativeDisplayName(journey, alternative);
      const applied = applyAlternativeTo(journey, alternativeId);
      if (!applied) return failed(message(JOURNEY_MESSAGES.notFound));
      return {
        ok: true,
        messages: [message(JOURNEY_MESSAGES.alternativeApplied, { name }), ...applied.messages],
        stayId: applied.firstStayId,
        alternativeId: applied.newAlternativeId,
      };
    });
  }

  /** "Remove" of an alternative. */
  async function removeAlternative(journeyId: string, alternativeId: string): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const alternative = journey.alternatives.find((entry) => entry.id === alternativeId);
      if (!alternative) return failed(message(JOURNEY_MESSAGES.notFound));
      const name = alternativeDisplayName(journey, alternative);
      journey.alternatives = journey.alternatives.filter((entry) => entry.id !== alternativeId);
      return { ok: true, messages: [message(JOURNEY_MESSAGES.alternativeRemoved, { name })], alternativeId };
    });
  }

  /**
   * "Switch": applies the alternative as "Apply" does; `itinerary` (the shown next departure from a search)
   * becomes its first section's connection when that section has no transport and every ride of the itinerary has a
   * trip id. The journey stays active.
   */
  async function switchToAlternative(
    journeyId: string,
    alternativeId: string,
    itinerary?: Itinerary,
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      const alternative = journey.alternatives.find((entry) => entry.id === alternativeId);
      if (!alternative) return failed(message(JOURNEY_MESSAGES.notFound));
      const name = alternativeDisplayName(journey, alternative);
      const first = alternative.sections[0];
      if (itinerary && first && first.transport === null && itineraryStorable(itinerary)) {
        first.transport = { kind: 'connection', legs: connectionFromItinerary(itinerary, newJourneyId) };
      }
      const applied = applyAlternativeTo(journey, alternativeId);
      if (!applied) return failed(message(JOURNEY_MESSAGES.notFound));
      return {
        ok: true,
        messages: [message(JOURNEY_MESSAGES.switched, { name }), ...applied.messages],
        stayId: applied.firstStayId,
        alternativeId: applied.newAlternativeId,
      };
    });
  }

  /**
   * "Save as my journey": a new journey, first in the list, with the connection's first boarding
   * and last exit stop as its two stays and the connection as the section between them.
   */
  async function saveConnectionAsJourney(itinerary: Itinerary): Promise<JourneyChangeResult> {
    return change((current) => {
      if (current.journeys.length >= MAX_JOURNEYS) {
        return { next: null, result: failed(message(JOURNEY_MESSAGES.full, { max: MAX_JOURNEYS })) };
      }
      if (!itineraryStorable(itinerary)) return { next: null, result: failed(message(JOURNEY_MESSAGES.notStorable)) };
      const legs = connectionFromItinerary(itinerary, newJourneyId);
      const ends = connectionEnds(legs);
      if (!ends) return { next: null, result: failed() };
      const rides = ridesOf(legs);
      const first = rides[0];
      const last = rides[rides.length - 1];
      const start = stayFromDraft(
        stayDraftFromLegStop(ends.boarding, first?.mode ?? null, { departure: first?.scheduledDeparture ?? null }),
      );
      const end = stayFromDraft(
        stayDraftFromLegStop(ends.exit, last?.mode ?? null, { arrival: last?.scheduledArrival ?? null }),
      );
      const name = connectionJourneyName(legs).slice(0, MAX_JOURNEY_NAME_LENGTH);
      const journey: Journey = {
        id: newJourneyId(),
        name,
        currency: DEFAULT_CURRENCY,
        startedAt: null,
        endedAt: null,
        reportOpened: false,
        stays: [start, end],
        sections: [{ ...emptySection(start.id, end.id), transport: { kind: 'connection', legs } }],
        alternatives: [],
        unclassified: [],
      };
      return {
        next: { ...current, journeys: [journey, ...current.journeys] },
        result: { ok: true, messages: [message(JOURNEY_MESSAGES.journeySaved, { name })], journeyId: journey.id },
      };
    });
  }

  /**
   * "Add to existing journey": fills the matching empty section (main route first, then alternatives in
   * stored order); otherwise nothing changes and the result has `needsPlacement`.
   */
  async function addConnection(journeyId: string, itinerary: Itinerary): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      if (!itineraryStorable(itinerary)) return failed(message(JOURNEY_MESSAGES.notStorable));
      const legs = connectionFromItinerary(itinerary, newJourneyId);
      const fill = matchConnection(journey, legs).fill;
      const found = fill ? findSection(journey, fill.sectionId) : null;
      if (!found) return { ok: false, messages: [], needsPlacement: true };
      found.section.transport = { kind: 'connection', legs };
      return {
        ok: true,
        messages: [message(JOURNEY_MESSAGES.addedToSection, { journey: journey.name, ...sectionNames(found) })],
        sectionId: found.section.id,
      };
    });
  }

  /**
   * "Where does this connection go?" and "Classify". A connection taken from "Unclassified
   * connections" leaves it unless it is placed there again.
   */
  async function classifyConnection(
    journeyId: string,
    source: ConnectionSource,
    placement: ConnectionPlacement,
  ): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      let legs: ConnectionLeg[];
      if (source.kind === 'unclassified') {
        const entry = journey.unclassified.find((connection) => connection.id === source.id);
        if (!entry) return failed(message(JOURNEY_MESSAGES.notFound));
        if (placement.kind === 'unclassified') {
          return {
            ok: true,
            messages: [message(JOURNEY_MESSAGES.addedUnclassified, { journey: journey.name })],
            unchanged: true,
          };
        }
        legs = entry.legs;
        journey.unclassified = journey.unclassified.filter((connection) => connection.id !== source.id);
      } else {
        if (!itineraryStorable(source.itinerary)) return failed(message(JOURNEY_MESSAGES.notStorable));
        legs = connectionFromItinerary(source.itinerary, newJourneyId, { geometry: placement.kind !== 'unclassified' });
      }
      if (placement.kind === 'section') {
        const found = findSection(journey, placement.sectionId);
        if (!found) return failed(message(JOURNEY_MESSAGES.notFound));
        found.section.transport = { kind: 'connection', legs };
        return {
          ok: true,
          messages: [message(JOURNEY_MESSAGES.addedToSection, { journey: journey.name, ...sectionNames(found) })],
          sectionId: found.section.id,
        };
      }
      if (placement.kind === 'alternative') {
        const from = journey.stays.findIndex((stay) => stay.id === placement.fromStayId);
        const to = journey.stays.findIndex((stay) => stay.id === placement.toStayId);
        if (from < 0 || to <= from) return failed(message(JOURNEY_MESSAGES.notFound));
        if (journey.alternatives.length >= MAX_ALTERNATIVES) {
          return failed(message(JOURNEY_MESSAGES.alternativesFull, { max: MAX_ALTERNATIVES }));
        }
        const section: Section = {
          ...emptySection(placement.fromStayId, placement.toStayId),
          transport: { kind: 'connection', legs },
        };
        const alternative: Alternative = {
          id: newJourneyId(),
          fromStayId: placement.fromStayId,
          toStayId: placement.toStayId,
          stays: [],
          sections: [section],
        };
        journey.alternatives.push(alternative);
        return {
          ok: true,
          messages: [
            message(JOURNEY_MESSAGES.addedAsAlternative, {
              journey: journey.name,
              name: alternativeDisplayName(journey, alternative),
            }),
          ],
          alternativeId: alternative.id,
          sectionId: section.id,
        };
      }
      if (placement.kind === 'newStays') {
        const placed = placeAsNewStays(journey, legs);
        if ('result' in placed) return placed.result;
        const [first, second] = placed.added;
        let lead: JourneyMessage;
        if (second) {
          lead = message(JOURNEY_MESSAGES.addedNewStays, {
            journey: journey.name,
            first: first.name,
            second: second.name,
          });
        } else if (first) {
          lead = message(JOURNEY_MESSAGES.addedNewStay, { journey: journey.name, name: first.name });
        } else {
          const found = findSection(journey, placed.sectionId);
          lead = message(JOURNEY_MESSAGES.addedToSection, {
            journey: journey.name,
            ...(found ? sectionNames(found) : { from: '', to: '' }),
          });
        }
        return { ok: true, messages: [lead, ...placed.messages], sectionId: placed.sectionId, stayId: first?.id };
      }
      if (journey.unclassified.length >= MAX_UNCLASSIFIED) return unclassifiedFull();
      journey.unclassified.push({ id: newJourneyId(), legs: unclassifiedLegs(legs) });
      return { ok: true, messages: [message(JOURNEY_MESSAGES.addedUnclassified, { journey: journey.name })] };
    });
  }

  /** "Remove connection" of "Unclassified connections". */
  async function removeUnclassified(journeyId: string, connectionId: string): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey) => {
      if (!journey.unclassified.some((connection) => connection.id === connectionId)) {
        return failed(message(JOURNEY_MESSAGES.notFound));
      }
      journey.unclassified = journey.unclassified.filter((connection) => connection.id !== connectionId);
      return { ok: true, messages: [message(JOURNEY_MESSAGES.connectionRemoved)] };
    });
  }

  /**
   * "Start journey" and auto start: sets `startedAt`, clears `endedAt`, keeps `reportOpened`; another
   * active journey ends first, without its report. An automatic start changes nothing when a journey is active or
   * this one has ended meanwhile (another tab), and its messages hold `journeyStarted`.
   */
  async function startJourney(journeyId: string, options: { auto?: boolean } = {}): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey, value) => {
      if (options.auto && (value.activeJourneyId !== null || journey.endedAt)) return { ok: false, messages: [] };
      if (value.activeJourneyId === journeyId) return { ok: true, messages: [], unchanged: true };
      const now = nowIso();
      const other = value.journeys.find((entry) => entry.id === value.activeJourneyId);
      if (other) other.endedAt = now;
      journey.startedAt = now;
      journey.endedAt = null;
      value.activeJourneyId = journeyId;
      return {
        ok: true,
        messages: options.auto ? [message(JOURNEY_MESSAGES.journeyStarted, { name: journey.name })] : [],
      };
    });
  }

  /**
   * "End journey" and auto end: sets `endedAt` and `reportOpened`; `reportClaimed` when this call set
   * `reportOpened`. An automatic end changes nothing when the journey is no longer active (another tab ended it), and
   * its messages hold `journeyEnded`.
   */
  async function endJourney(journeyId: string, options: { auto?: boolean } = {}): Promise<JourneyChangeResult> {
    return editJourney(journeyId, (journey, value) => {
      if (options.auto && (value.activeJourneyId !== journeyId || journey.endedAt)) return { ok: false, messages: [] };
      const reportClaimed = !journey.reportOpened;
      journey.endedAt = nowIso();
      journey.reportOpened = true;
      if (value.activeJourneyId === journeyId) value.activeJourneyId = null;
      return {
        ok: true,
        messages: options.auto ? [message(JOURNEY_MESSAGES.journeyEnded, { name: journey.name })] : [],
        reportClaimed,
      };
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === JOURNEYS_KEY) reload();
    });
  }

  return {
    stored,
    journeys,
    activeJourneyId,
    activeJourney,
    readOnly,
    journeyById,
    reload,
    createJourney,
    updateJourney,
    deleteJourney,
    addStay,
    updateStay,
    moveStay,
    removeStay,
    skipStay,
    setTransport,
    useConnectionForSection,
    saveRidePlan,
    applyRideStatuses,
    markRideMissed,
    addAlternative,
    applyAlternative,
    removeAlternative,
    switchToAlternative,
    saveConnectionAsJourney,
    addConnection,
    classifyConnection,
    removeUnclassified,
    startJourney,
    endJourney,
  };
});
