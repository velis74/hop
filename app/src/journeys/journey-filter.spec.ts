import { type FieldDefinition, fold, parse } from '@dynamicforms/filtering';
import { describe, expect, it } from 'vitest';

import type { Itinerary } from '../api/hop-api';
import de from '../locales/de.json';
import en from '../locales/en.json';
import hr from '../locales/hr.json';
import sl from '../locales/sl.json';
import srCyrl from '../locales/sr-Cyrl.json';
import { serbianLatinMessages } from '../serbian-latin';
import { itinerary, leg, legStop } from '../test-journeys';

import {
  filterJourneys,
  journeyFilterFields,
  journeyFilterRow,
  type JourneySort,
  maxTransfersOf,
  sortJourneys,
} from './journey-filter';

const MESSAGES = { en, sl, de, hr, 'sr-Cyrl': srCyrl, 'sr-Latn': serbianLatinMessages(srCyrl) as typeof srCyrl };

function fieldsIn(locale: keyof typeof MESSAGES): FieldDefinition[] {
  const labels = MESSAGES[locale].journeyFilter.fields as Record<string, string>;
  return journeyFilterFields((name) => labels[name]);
}

const ZONE = 'Europe/Ljubljana';

/** Rail 75 min, walk 5, bus 10; one transfer; 10:05–11:35 in Ljubljana. */
const viaDivaca = itinerary();
/** A direct train, 70 min, on time; 10:30–11:40 in Ljubljana. */
const direct = itinerary({
  id: 'it-2',
  scheduled_departure: '2026-11-27T09:30:00Z',
  scheduled_arrival: '2026-11-27T10:40:00Z',
  expected_arrival: '2026-11-27T10:40:00Z',
  duration_minutes: 70,
  transfers: 0,
  legs: [
    leg({
      from: legStop('Ljubljana', '2026-11-27T09:30:00Z'),
      to: legStop('Koper', '2026-11-27T10:40:00Z'),
    }),
  ],
});
/** Three buses, 60 min, two transfers, 7 min late; 10:00–11:07 expected in Ljubljana. */
const threeBuses = itinerary({
  id: 'it-3',
  scheduled_departure: '2026-11-27T09:00:00Z',
  scheduled_arrival: '2026-11-27T10:00:00Z',
  expected_arrival: '2026-11-27T10:07:00Z',
  duration_minutes: 60,
  transfers: 2,
  legs: ['09:00', '09:20', '09:40'].map((start, index) =>
    leg({
      mode: 'bus',
      line: '6',
      operator: { id: '9', name: 'Nomago d.o.o.', url: null },
      intermediate_stops: [],
      from: legStop(`Stop ${index}`, `2026-11-27T${start}:00Z`),
      to: legStop(`Stop ${index + 1}`, `2026-11-27T${['09:20', '09:40', '10:00'][index]}:00Z`),
    }),
  ),
});
const ALL = [viaDivaca, direct, threeBuses];

function ids(itineraries: Itinerary[]): string[] {
  return itineraries.map((entry) => entry.id);
}

function filtered(text: string, locale: keyof typeof MESSAGES = 'en', now = Date.parse('2026-11-27T09:00:00Z')) {
  const fields = fieldsIn(locale);
  const tag = locale === 'en' ? 'en-GB' : locale;
  const { record, error } = parse(text, { fields, locale: tag, zone: ZONE });
  if (error) throw new Error(`${text}: ${error.code}`);
  return ids(filterJourneys(record, fields, ALL, now));
}

function record(text: string) {
  const { record: parsed, error } = parse(text, { fields: fieldsIn('en'), locale: 'en-GB', zone: ZONE });
  if (error) throw new Error(`${text}: ${error.code}`);
  return parsed;
}

describe('journey filter', () => {
  it('reads the minutes per mode, transfers, times, delay, stops, lines and operators of a journey', () => {
    expect(journeyFilterRow(viaDivaca)).toEqual({
      walk: 5,
      rail: 75,
      bus: 10,
      tram: 0,
      other: 0,
      transfers: 1,
      departure: '2026-11-27T09:05:00Z',
      arrival: '2026-11-27T10:35:00Z',
      delay: null,
      stops: ['Ljubljana', 'Postojna', 'Divača', 'Divača AP', 'Koper'],
      lines: ['IC 502', '1'],
      operators: ['SŽ - Potniški promet, d.o.o.', 'Arriva d.o.o.'],
    });
    expect(journeyFilterRow(threeBuses)).toMatchObject({ arrival: '2026-11-27T10:07:00Z', delay: 7 });
  });

  it.each([
    ['walk:<30min', ['it-1', 'it-2', 'it-3']],
    ['walk:>0', ['it-1']],
    ['rail:>1h', ['it-1', 'it-2']],
    ['bus:0', ['it-2']],
    ['train:70', ['it-2']],
    ['transfers:<=1', ['it-1', 'it-2']],
    ['departure:<10:10', ['it-1', 'it-3']],
    ['arrival:>=11:30', ['it-1', 'it-2']],
    ['delay:<5min', ['it-2']],
    ['delay:=""', ['it-1']],
    ['arriva', ['it-1']],
    ['postojna', ['it-1', 'it-2']],
    ['line:6', ['it-3']],
    ['operator:nomago', ['it-3']],
    ['stops:koper transfers:0', ['it-2']],
  ])('%s selects %j', (text, expected) => {
    expect(filtered(text)).toEqual(expected);
  });

  it('does not search times, durations and numbers with words without a field name', () => {
    // 75 is the train time of it-1 and in no stop, line or operator name.
    expect(filtered('75')).toEqual([]);
    expect(filtered('rail:75')).toEqual(['it-1']);
  });

  it('reads the translated field names and the English ones in every language', () => {
    expect(filtered('prestopi:0', 'sl')).toEqual(['it-2']);
    expect(filtered('transfers:0', 'sl')).toEqual(['it-2']);
    expect(filtered('umstiege:0', 'de')).toEqual(['it-2']);
    expect(filtered('presjedanja:0', 'hr')).toEqual(['it-2']);
    expect(filtered('преседања:0', 'sr-Cyrl')).toEqual(['it-2']);
    expect(filtered('presedanja:0', 'sr-Latn')).toEqual(['it-2']);
    expect(filtered('walk:<30min bus:0', 'de')).toEqual(['it-2']);
  });

  it.each(Object.keys(MESSAGES) as (keyof typeof MESSAGES)[])(
    'gives every field of %s names that no other field name contains',
    (locale) => {
      const names = fieldsIn(locale).map((field) => ({
        field: field.name,
        names: [field.label, ...(field.aliases ?? [])].map((name) => fold(name, locale)),
      }));
      for (const { field, names: own } of names) {
        for (const other of names.filter((entry) => entry.field !== field)) {
          for (const name of own) expect(other.names.filter((candidate) => candidate.includes(name))).toEqual([]);
        }
      }
    },
  );

  it('counts a relative time from the moment it is given', () => {
    expect(filtered('arrival:<+90min', 'en', Date.parse('2026-11-27T09:00:00Z'))).toEqual(['it-3']);
    expect(filtered('arrival:<+90min', 'en', Date.parse('2026-11-27T09:10:00Z'))).toEqual(['it-1', 'it-3']);
  });

  it('keeps every journey without a filter', () => {
    expect(ids(filterJourneys(null, fieldsIn('en'), ALL, Date.now()))).toEqual(['it-1', 'it-2', 'it-3']);
  });
});

describe('journey order', () => {
  it.each<[JourneySort, string[]]>([
    // Expected arrival plus 10 minutes per transfer gives 11:27, 11:40 and 11:45.
    ['recommended', ['it-3', 'it-2', 'it-1']],
    ['departure', ['it-3', 'it-1', 'it-2']],
    ['arrival', ['it-3', 'it-1', 'it-2']],
    ['transfers', ['it-2', 'it-1', 'it-3']],
  ])('%s', (sort, expected) => {
    expect(ids(sortJourneys(ALL, sort))).toEqual(expected);
  });

  it('recommends an earlier direct train even when a later one has a shorter ride', () => {
    const later = itinerary({
      id: 'later',
      transfers: 0,
      scheduled_departure: '2026-11-27T12:00:00Z',
      scheduled_arrival: '2026-11-27T13:00:00Z',
      expected_arrival: null,
      duration_minutes: 60,
    });
    expect(ids(sortJourneys([later, direct], 'recommended'))).toEqual(['it-2', 'later']);
  });

  it('recommends the latest departure when searched by arrival, with a transfer costing 10 minutes', () => {
    const at = (id: string, departure: string, arrival: string, transfers = 0) =>
      itinerary({
        id,
        transfers,
        scheduled_departure: `2026-11-27T${departure}:00Z`,
        scheduled_arrival: `2026-11-27T${arrival}:00Z`,
        expected_departure: null,
        expected_arrival: null,
      });
    const early = at('early', '08:41', '09:27');
    const late = at('late', '10:08', '10:31');
    const changing = at('changing', '10:15', '10:50', 1);
    expect(ids(sortJourneys([early, changing, late], 'recommended', '2026-11-27T11:00:00Z'))).toEqual([
      'late',
      'changing',
      'early',
    ]);
    const delayed = { ...late, id: 'delayed', expected_arrival: '2026-11-27T11:31:00Z' };
    expect(ids(sortJourneys([delayed, early], 'recommended', '2026-11-27T11:00:00Z'))).toEqual(['early', 'delayed']);
    expect(ids(sortJourneys([late, changing, early], 'arrival', '2026-11-27T11:00:00Z'))).toEqual([
      'early',
      'late',
      'changing',
    ]);
  });

  it('puts the earlier departure first between journeys of the same cost', () => {
    const later = itinerary({ id: 'later', scheduled_departure: '2026-11-27T09:30:00Z', duration_minutes: 80 });
    const earlier = itinerary({ id: 'earlier', scheduled_departure: '2026-11-27T09:10:00Z', duration_minutes: 80 });
    expect(ids(sortJourneys([later, earlier], 'recommended'))).toEqual(['earlier', 'later']);
    expect(ids(sortJourneys([later, earlier], 'transfers'))).toEqual(['earlier', 'later']);
  });

  it('leaves the given list as it is', () => {
    const list = [viaDivaca, direct];
    sortJourneys(list, 'transfers');
    expect(ids(list)).toEqual(['it-1', 'it-2']);
  });
});

describe('transfer limit of a filter', () => {
  it.each<[string, number | undefined]>([
    ['transfers:<=1', 1],
    ['transfers:<2', 1],
    ['transfers:0', 0],
    ['transfers:1..3', 3],
    ['transfers:<=1;3', 3],
    ['transfers:<=3 transfers:<=1', 1],
    ['transfers:<=1 bus:0 arriva', 1],
    ['transfers:<=-1', 0],
    ['transfers:<=14', 14],
    ['transfers:<=15', undefined],
    ['transfers:>1', undefined],
    ['transfers:2..', undefined],
    ['!transfers:>1', undefined],
    ['walk:<30min', undefined],
  ])('%s', (text, expected) => {
    expect(maxTransfersOf(record(text))).toBe(expected);
  });

  it('is none without a filter', () => {
    expect(maxTransfersOf(null)).toBeUndefined();
  });
});
