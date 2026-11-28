import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Stop } from '../api/hopwatch-api';

import { knownZone, sameDay, timeZoneStop, toZonedIso, zoneOffsetMinutes } from './time-zone';

const stop = (name: string, time_zone?: string): Stop => ({ id: name, name, lat: 0, lon: 0, modes: [], time_zone });

describe('time zones', () => {
  const browserZone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Europe/Ljubljana';
  });
  afterAll(() => {
    process.env.TZ = browserZone;
  });

  it('knows the zones of the browser and nothing else', () => {
    expect(knownZone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(knownZone('Mars/Olympus')).toBeUndefined();
    expect(knownZone(undefined)).toBeUndefined();
  });

  it("gives a zone's offset at an instant, with daylight saving time", () => {
    expect(zoneOffsetMinutes(new Date('2026-11-27T12:00:00Z'), 'Asia/Kolkata')).toBe(330);
    expect(zoneOffsetMinutes(new Date('2026-07-01T12:00:00Z'), 'America/New_York')).toBe(-240);
    expect(zoneOffsetMinutes(new Date('2026-07-01T12:00:00Z'))).toBe(120);
    expect(zoneOffsetMinutes(new Date('2026-11-27T12:00:00Z'))).toBe(60);
  });

  it('writes an instant to the minute as local time in a zone with its offset', () => {
    const instant = new Date('2026-11-27T08:41:37Z');
    expect(toZonedIso(instant, 'Europe/Helsinki')).toBe('2026-11-27T10:41:00+02:00');
    expect(toZonedIso(instant, 'Europe/London')).toBe('2026-11-27T08:41:00Z');
    expect(toZonedIso(instant, 'America/St_Johns')).toBe('2026-11-27T05:11:00-03:30');
    expect(toZonedIso(instant)).toBe('2026-11-27T09:41:00+01:00');
  });

  it('tells whether an instant falls on the same day in a zone as in the browser', () => {
    expect(sameDay(new Date('2026-11-27T12:00:00Z'), 'Asia/Kolkata')).toBe(true);
    expect(sameDay(new Date('2026-11-27T21:00:00Z'), 'Asia/Kolkata')).toBe(false);
  });

  it('places a departure in the zone of From and an arrival in the zone of To, else of From', () => {
    const from = stop('From', 'Europe/London');
    const to = stop('To', 'Europe/Helsinki');
    expect(timeZoneStop('depart', from, to)).toBe(from);
    expect(timeZoneStop('arrive', from, to)).toBe(to);
    expect(timeZoneStop('arrive', from, stop('To'))).toBe(from);
    expect(timeZoneStop('arrive', stop('From'), stop('To', 'Mars/Olympus'))).toBeNull();
    expect(timeZoneStop('depart', null, to)).toBeNull();
  });
});
