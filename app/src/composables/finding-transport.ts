import { computed, type ComputedRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { type LocationQuery, type RouteLocationRaw, useRoute } from 'vue-router';

import type { Stop } from '../api/hop-api';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { findRide, ridesOf, routeSections, routeStays, stayZone } from '../journeys/model';
import { positionStop } from '../journeys/position-stop';
import type { ConnectionLeg, Journey, RideLeg, RouteRef, Section, Stay } from '../journeys/types';
import { useJourneysStore } from '../stores/journeys';

import type { TimeMode } from './time-zone';
import { formatTime } from './use-time-format';

/** Query keys of the Departures page while it finds transport for a section of a journey (D item 46). */
export const PLANNING_QUERY_KEYS = ['journey', 'section', 'ride'] as const;

/** The section of a journey the planner finds transport for. */
export interface FindingTransport {
  journey: Journey;
  route: RouteRef;
  section: Section;
  fromStay: Stay;
  toStay: Stay;
  /** The ride from whose boarding stop the planner plans, at the current time (I item 97); else null. */
  ride: RideLeg | null;
}

/** What the planner form starts with while it finds transport. `to` is null when the to stay has no stop. */
export interface PlannerPrefill {
  from: Stop;
  to: Stop | null;
  timeMode: TimeMode;
  /** ISO 8601 with offset; empty for "Leave now". */
  time: string;
}

function queryValue(query: LocationQuery, key: string): string | null {
  const value = query[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The section named by `query` (`journey`, `section`, optional `ride`) among `journeys`, else null. */
export function findingTransportFor(journeys: readonly Journey[], query: LocationQuery): FindingTransport | null {
  const journeyId = queryValue(query, 'journey');
  const sectionId = queryValue(query, 'section');
  if (!journeyId || !sectionId) return null;
  const journey = journeys.find((entry) => entry.id === journeyId);
  if (!journey) return null;
  const routes: RouteRef[] = [
    { kind: 'main' },
    ...journey.alternatives.map((alternative): RouteRef => ({ kind: 'alternative', alternativeId: alternative.id })),
  ];
  for (const route of routes) {
    const section = routeSections(journey, route).find((entry) => entry.id === sectionId);
    if (!section) continue;
    const stays = routeStays(journey, route);
    const fromStay = stays.find((stay) => stay.id === section.fromStayId);
    const toStay = stays.find((stay) => stay.id === section.toStayId);
    if (!fromStay || !toStay) return null;
    const rideId = queryValue(query, 'ride');
    const ride = rideId ? (findRide(journey, rideId)?.ride ?? null) : null;
    return { journey, route, section, fromStay, toStay, ride };
  }
  return null;
}

/** The section the Departures page finds transport for, from the current route's query. */
export function useFindingTransport(): ComputedRef<FindingTransport | null> {
  const route = useRoute();
  const journeys = useJourneysStore();
  return computed(() => findingTransportFor(journeys.journeys, route.query));
}

/** The planning keys of `query`. */
export function planningQuery(query: LocationQuery): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const key of PLANNING_QUERY_KEYS) {
    const value = queryValue(query, key);
    if (value) kept[key] = value;
  }
  return kept;
}

/** `location` with the planning keys of `query` added, so that a view change of the Departures page keeps them. */
export function withPlanningQuery(location: RouteLocationRaw, query: LocationQuery): RouteLocationRaw {
  const kept = planningQuery(query);
  if (!Object.keys(kept).length || typeof location === 'string') return location;
  return { ...location, query: { ...kept, ...(location.query ?? {}) } } as RouteLocationRaw;
}

/**
 * The Departures page finding transport for `sectionId` of `journeyId` ("Find a connection"); with `rideId`, from that
 * ride's boarding stop at the current time.
 */
export function findingTransportLocation(journeyId: string, sectionId: string, rideId?: string): RouteLocationRaw {
  return { name: 'departures', query: { journey: journeyId, section: sectionId, ...(rideId ? { ride: rideId } : {}) } };
}

/**
 * The planner's From, To and time: From the from stay's stop (else its position, named by the stay), To the to
 * stay's stop, the from stay's departure (else its arrival, else now); with a ride, its boarding stop at now.
 */
export function plannerPrefill(context: FindingTransport): PlannerPrefill {
  const { fromStay, toStay, ride } = context;
  let from: Stop;
  if (ride) {
    const stop = ride.from;
    const zone = stop.timeZone ?? undefined;
    from = stop.id
      ? { id: stop.id, name: stop.name, lat: stop.lat, lon: stop.lon, modes: [], ...(zone ? { time_zone: zone } : {}) }
      : positionStop(stop.name, stop.lat, stop.lon, zone);
  } else {
    from = fromStay.stop ?? positionStop(fromStay.name, fromStay.lat, fromStay.lon, stayZone(fromStay));
  }
  const time = ride ? null : (fromStay.departure ?? fromStay.arrival);
  return { from, to: toStay.stop, timeMode: time ? 'depart' : 'now', time: time ?? '' };
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatter(tag: string, zone: string | undefined): Intl.DateTimeFormat {
  const key = `${tag}|${zone ?? ''}`;
  let found = dayFormatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
    if (zone) dayFormatters.set(key, found);
  }
  return found;
}

function calendarDate(instant: Date, zone: string | undefined): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    instant,
  );
}

/**
 * `iso` as local time in `zone` (24-hour `HH:mm`), with the day ("Tue 1 Dec 05:12") when its date there is not
 * today's date there.
 */
export function formatZonedDateTime(tag: string, iso: string, zone: string | undefined, now = new Date()): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return iso;
  let known = zone;
  try {
    calendarDate(instant, known);
  } catch {
    known = undefined;
  }
  const time = formatTime(tag, instant, known);
  if (calendarDate(instant, known) === calendarDate(now, known)) return time;
  return `${dayFormatter(tag, known).format(instant)} ${time}`;
}

/** The first leg the connection boards and the last it leaves: its first and last ride, else its first and last leg. */
function connectionEnds(legs: readonly ConnectionLeg[]): { first: ConnectionLeg; last: ConnectionLeg } | null {
  const rides = ridesOf(legs);
  const first = rides[0] ?? legs[0];
  const last = rides[rides.length - 1] ?? legs[legs.length - 1];
  return first && last ? { first, last } : null;
}

/**
 * The description of a stored connection: "<first boarding stop> – <last exit stop>, <departure>" (E item 61b, D item
 * 58), in the interface language.
 */
export function useConnectionDescription(): (legs: readonly ConnectionLeg[]) => string {
  const { t, locale } = useI18n();
  return (legs) => {
    const ends = connectionEnds(legs);
    if (!ends) return '';
    const { first, last } = ends;
    if (first.kind !== 'ride') return t('journeySave.descriptionUntimed', { from: first.from.name, to: last.to.name });
    const departure = formatZonedDateTime(
      LOCALE_TAGS[locale.value as SupportedLocale],
      first.plan.departure ?? first.scheduledDeparture,
      first.from.timeZone ?? undefined,
    );
    return t('journeySave.description', { from: first.from.name, to: last.to.name, departure });
  };
}
