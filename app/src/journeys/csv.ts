import { toZonedIso } from '../composables/time-zone';

import { calendarDay, type RideLocation, usableZone } from './model';
import type { Alternative, Journey, RideLeg, RouteRef } from './types';

/** The CSV export of a journey: file name and contents. */

export const CSV_COLUMNS = [
  'journey',
  'section',
  'route',
  'alternative',
  'ride',
  'line',
  'operator',
  'from',
  'to',
  'planned_departure',
  'planned_arrival',
  'actual_departure',
  'actual_arrival',
  'departure_delay_minutes',
  'arrival_delay_minutes',
  'planned_price',
  'price_paid',
  'currency',
  'used',
  'paid',
  'has_ticket',
  'trip_id',
] as const;

const MAX_FILE_NAME_PART = 60;
const BYTE_ORDER_MARK = '﻿';
const LINE_END = '\r\n';
// Characters a file system forbids, control characters and whitespace.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\s]/gu;

/** A ride in export order with its section and ride numbers. */
export interface ExportRide {
  /** Number of the main section, from 1; for an alternative the main section starting at its `from` stay. */
  section: number;
  route: RouteRef;
  /** The alternative, null on the main route. */
  alternative: Alternative | null;
  /** Number within the main section, or across the whole alternative, from 1. */
  ride: number;
  location: RideLocation;
}

/**
 * Every ride in export order: the main route by section, then the alternatives by the number of the main section
 * their `from` stay starts, alternatives from the same stay in stored order.
 */
export function exportRides(journey: Journey): ExportRide[] {
  const rides: ExportRide[] = [];
  journey.sections.forEach((section, index) => {
    if (section.transport?.kind !== 'connection') return;
    let number = 0;
    section.transport.legs.forEach((leg, legIndex) => {
      if (leg.kind !== 'ride') return;
      number += 1;
      rides.push({
        section: index + 1,
        route: { kind: 'main' },
        alternative: null,
        ride: number,
        location: { route: { kind: 'main' }, sectionId: section.id, legIndex, ride: leg },
      });
    });
  });
  const alternatives = journey.alternatives
    .map((alternative, order) => ({
      alternative,
      order,
      section: journey.stays.findIndex((stay) => stay.id === alternative.fromStayId) + 1,
    }))
    .sort((a, b) => a.section - b.section || a.order - b.order);
  for (const { alternative, section } of alternatives) {
    const route: RouteRef = { kind: 'alternative', alternativeId: alternative.id };
    let number = 0;
    for (const entry of alternative.sections) {
      if (entry.transport?.kind !== 'connection') continue;
      entry.transport.legs.forEach((leg, legIndex) => {
        if (leg.kind !== 'ride') return;
        number += 1;
        rides.push({
          section,
          route,
          alternative,
          ride: number,
          location: { route, sectionId: entry.id, legIndex, ride: leg },
        });
      });
    }
  }
  return rides;
}

/**
 * `<name>` of the file name: forbidden characters, control characters and whitespace become `-`, runs of
 * `-` collapse, trailing dots and leading and trailing `-` are trimmed, the result is cut to 60 code points and
 * trimmed again; empty is `journey`.
 */
export function fileNamePart(name: string): string {
  const trim = (text: string) => {
    let result = text;
    let previous: string;
    do {
      previous = result;
      result = result.replace(/^-+/u, '').replace(/[-.]+$/u, '');
    } while (result !== previous);
    return result;
  };
  const replaced = trim(name.replace(FORBIDDEN, '-').replace(/-{2,}/gu, '-'));
  const cut = trim([...replaced].slice(0, MAX_FILE_NAME_PART).join(''));
  return cut || 'journey';
}

function planDeparture(ride: RideLeg): string {
  return ride.plan.departure ?? ride.scheduledDeparture;
}

/** `YYYY-MM-DD` of `iso` in `zone`; without a usable zone the date the time is written in. */
function isoDate(iso: string, zone: string | null): string {
  const usable = usableZone(zone);
  if (!usable) return iso.slice(0, 10);
  const day = calendarDay(Date.parse(iso), usable);
  return new Date(day * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The date of the file name: the first main ride's planned departure date in its stop's zone, else the first ride of
 * any route; null for a journey without rides.
 */
export function exportDate(journey: Journey): string | null {
  const first = exportRides(journey)[0]?.location.ride;
  return first ? isoDate(planDeparture(first), first.from.timeZone) : null;
}

/** `hopwatch-<name>-<date>.csv`, null for a journey without rides (export disabled). */
export function exportFileName(journey: Journey): string | null {
  const date = exportDate(journey);
  return date ? `hopwatch-${fileNamePart(journey.name)}-${date}.csv` : null;
}

/** RFC 4180 quoting: a field with a comma, quote, CR or LF is quoted, its quotes doubled. */
export function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

/** A stored time as ISO 8601 with the offset of the stop's zone; empty when unknown. */
function exportTime(iso: string | null, zone: string | null): string {
  if (!iso) return '';
  const usable = usableZone(zone);
  return usable ? toZonedIso(new Date(iso), usable) : iso;
}

function delayMinutes(actual: string | null, planned: string | null): string {
  if (!actual || !planned) return '';
  const minutes = Math.round((Date.parse(actual) - Date.parse(planned)) / 60000);
  return Number.isFinite(minutes) ? String(minutes) : '';
}

function amount(price: string | null): string {
  return price === null ? '' : Number(price).toFixed(2);
}

/**
 * The CSV file of the journey: byte order mark, CRLF line endings, the header row and one row per ride in
 * export order; every row ends with CRLF. `alternativeName` names an alternative as shown.
 */
export function journeyCsv(journey: Journey, alternativeName: (alternative: Alternative) => string): string {
  const rows = exportRides(journey).map(({ section, route, alternative, ride: number, location }) => {
    const ride = location.ride;
    const { plan, realisation } = ride;
    return [
      journey.name,
      String(section),
      route.kind === 'main' ? 'main' : 'alternative',
      alternative ? alternativeName(alternative) : '',
      String(number),
      ride.line ?? '',
      ride.operator?.name ?? '',
      ride.from.name,
      ride.to.name,
      exportTime(plan.departure, ride.from.timeZone),
      exportTime(plan.arrival, ride.to.timeZone),
      exportTime(realisation.departure, ride.from.timeZone),
      exportTime(realisation.arrival, ride.to.timeZone),
      delayMinutes(realisation.departure, plan.departure),
      delayMinutes(realisation.arrival, plan.arrival),
      amount(plan.price),
      amount(realisation.pricePaid),
      journey.currency,
      String(realisation.used),
      String(realisation.paid),
      String(realisation.hasTicket),
      ride.tripId,
    ];
  });
  return BYTE_ORDER_MARK + [[...CSV_COLUMNS], ...rows].map((row) => row.map(csvField).join(',') + LINE_END).join('');
}

/** Whether the journey has a ride to export. */
export function hasRides(journey: Journey): boolean {
  return exportRides(journey).length > 0;
}
