import type { Stop } from '../api/hopwatch-api';

const partFormatters = new Map<string, Intl.DateTimeFormat>();

/** `zone` when the browser knows it; undefined for no zone or an unknown one (the browser's zone applies). */
export function knownZone(zone: string | null | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    partsFormatter(zone);
    return zone;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let found = partFormatters.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partFormatters.set(zone, found);
  }
  return found;
}

/** Year, month, day, hour, minute and second of `instant` as local time in `zone`, else in the browser's zone. */
function wallClock(instant: Date, zone?: string): number[] {
  if (!zone) {
    return [
      instant.getFullYear(),
      instant.getMonth() + 1,
      instant.getDate(),
      instant.getHours(),
      instant.getMinutes(),
      instant.getSeconds(),
    ];
  }
  const parts: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return [parts.year, parts.month, parts.day, parts.hour % 24, parts.minute, parts.second];
}

/** Offset from UTC in minutes of `zone` (else of the browser's zone) at `instant`; east of Greenwich is positive. */
export function zoneOffsetMinutes(instant: Date, zone?: string): number {
  if (!zone) return -instant.getTimezoneOffset();
  const [year, month, day, hour, minute, second] = wallClock(instant, zone);
  const wholeSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((Date.UTC(year, month - 1, day, hour, minute, second) - wholeSeconds) / 60000);
}

/** Whether `instant` falls on the same calendar day in `zone` as in the browser's zone. */
export function sameDay(instant: Date, zone?: string): boolean {
  return wallClock(instant, zone).slice(0, 3).join('-') === wallClock(instant).slice(0, 3).join('-');
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * `instant`, to the minute, as ISO 8601 local time in `zone` (else in the browser's zone) with that zone's offset:
 * `2026-11-27T09:41:00+01:00`; a zero offset is `Z`.
 */
export function toZonedIso(instant: Date, zone?: string): string {
  const [year, month, day, hour, minute] = wallClock(instant, zone);
  const offset = zoneOffsetMinutes(instant, zone);
  const sign = offset < 0 ? '-' : '+';
  const suffix = offset === 0 ? 'Z' : `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00${suffix}`;
}

/** How a journey's time is given: leaving now, departing at a time or arriving by a time. */
export type TimeMode = 'now' | 'depart' | 'arrive';

/**
 * The stop in whose zone the journey's time is local time: "From" for a departure; "To" for an arrival, else "From";
 * null when the chosen stop has no known zone.
 */
export function timeZoneStop(mode: TimeMode, from: Stop | null, to: Stop | null): Stop | null {
  if (mode === 'arrive' && knownZone(to?.time_zone)) return to;
  return knownZone(from?.time_zone) ? from : null;
}
