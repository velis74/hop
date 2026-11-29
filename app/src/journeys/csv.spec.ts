import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CSV_COLUMNS,
  csvField,
  exportDate,
  exportFileName,
  exportRides,
  fileNamePart,
  hasRides,
  journeyCsv,
} from './csv';
import { alternative, at, connection, journey, ride, stay, ZONE } from './test-data';
import type { Journey } from './types';

const browserZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = ZONE;
});
afterAll(() => {
  process.env.TZ = browserZone;
});

describe('file name', () => {
  it('follows the file name rules', () => {
    const name = (text: string) => `hopwatch-${fileNamePart(text)}-2026-12-01.csv`;
    expect(name('Ljubljana – Kranj')).toBe('hopwatch-Ljubljana-–-Kranj-2026-12-01.csv');
    expect(name('Bled & Salzburg: 2026/12')).toBe('hopwatch-Bled-&-Salzburg-2026-12-2026-12-01.csv');
    expect(name('  ..trip.. ')).toBe('hopwatch-..trip-2026-12-01.csv');
    expect(name('***')).toBe('hopwatch-journey-2026-12-01.csv');
    expect(name(`${'a'.repeat(59)} b${'c'.repeat(20)}`)).toBe(`hopwatch-${'a'.repeat(59)}-2026-12-01.csv`);
    expect(name('a'.repeat(70))).toBe(`hopwatch-${'a'.repeat(60)}-2026-12-01.csv`);
    expect(name(`${'a'.repeat(59)}😀b`)).toBe(`hopwatch-${'a'.repeat(59)}😀-2026-12-01.csv`);
    expect(fileNamePart('tab\there\u0007bell')).toBe('tab-here-bell');
  });

  it('takes the first main ride’s planned departure date in its stop’s zone, else the first ride of any route', () => {
    const late = ride('a', 'ljubljana', 'kranj', '2026-11-30T23:30:00Z', '2026-12-01T00:10:00Z');
    expect(exportDate(journey([stay('ljubljana'), stay('kranj')], [connection(late)]))).toBe('2026-12-01');
    const onlyAlternative = journey([stay('ljubljana'), stay('kranj')]);
    onlyAlternative.alternatives = [
      alternative(
        'alt',
        'ljubljana',
        'kranj',
        [],
        [connection(ride('b', 'ljubljana', 'kranj', '2026-12-02T09:00:00+01:00', at('10:00')))],
      ),
    ];
    expect(exportFileName({ ...onlyAlternative, name: 'Ljubljana – Kranj' })).toBe(
      'hopwatch-Ljubljana-–-Kranj-2026-12-02.csv',
    );
    const noRides = journey([stay('ljubljana'), stay('kranj')]);
    expect(exportFileName(noRides)).toBeNull();
    expect(hasRides(noRides)).toBe(false);
  });
});

describe('journeyCsv', () => {
  function value(): Journey {
    const main = ride('a', 'ljubljana', 'kranj', '08:05', '08:35', {
      operator: { id: 'sz', name: 'SŽ, d.o.o.', url: null },
      plan: { departure: at('08:05'), arrival: at('08:35'), price: '4.2' },
    });
    main.realisation = {
      ...main.realisation,
      used: true,
      paid: true,
      pricePaid: '4.20',
      departure: at('08:07'),
      arrival: at('08:40'),
    };
    const result = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce')],
      [
        connection(main),
        connection(ride('b', 'kranj', 'lesce', '09:00', '09:20'), ride('c', 'lesce', 'lesce', '09:30', '09:35')),
      ],
      { name: 'Bled, "Lake" trip' },
    );
    result.alternatives = [
      alternative('fromKranj', 'kranj', 'lesce', [], [connection(ride('k', 'kranj', 'lesce', '09:10', '09:40'))]),
      alternative(
        'fromLjubljana',
        'ljubljana',
        'lesce',
        [stay('radovljica')],
        [
          connection(ride('l1', 'ljubljana', 'radovljica', '08:10', '08:50')),
          connection(ride('l2', 'radovljica', 'lesce', '09:00', '09:05')),
        ],
      ),
    ];
    return result;
  }

  it('orders rides by main section, then alternatives by the section their from stay starts', () => {
    expect(exportRides(value()).map((entry) => [entry.section, entry.ride, entry.location.ride.id])).toEqual([
      [1, 1, 'a'],
      [2, 1, 'b'],
      [2, 2, 'c'],
      [1, 1, 'l1'],
      [1, 2, 'l2'],
      [2, 1, 'k'],
    ]);
  });

  it('writes the byte order mark, the header, CRLF line endings and RFC 4180 fields', () => {
    const text = journeyCsv(value(), (entry) => `Alt ${entry.id}`);
    expect(text.startsWith('﻿journey,section,route,alternative,ride,line,operator,from,to,')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines).toHaveLength(8);
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines[0]).toBe(
      'journey,section,route,alternative,ride,line,operator,from,to,planned_departure,planned_arrival,' +
        'actual_departure,actual_arrival,departure_delay_minutes,arrival_delay_minutes,planned_price,price_paid,' +
        'currency,used,paid,has_ticket,trip_id',
    );
    expect(lines[1]).toBe(
      '"Bled, ""Lake"" trip",1,main,,1,LPV a,"SŽ, d.o.o.",Ljubljana,Kranj,2026-12-01T08:05:00+01:00,' +
        '2026-12-01T08:35:00+01:00,2026-12-01T08:07:00+01:00,2026-12-01T08:40:00+01:00,2,5,4.20,4.20,EUR,' +
        'true,true,false,trip-a',
    );
    expect(lines[4]).toBe(
      '"Bled, ""Lake"" trip",1,alternative,Alt fromLjubljana,1,LPV l1,,Ljubljana,Radovljica,' +
        '2026-12-01T08:10:00+01:00,2026-12-01T08:50:00+01:00,,,,,,,EUR,false,false,false,trip-l1',
    );
    expect(lines[6].split(',').slice(2, 6)).toEqual(['2', 'alternative', 'Alt fromKranj', '1']);
    expect(lines[7]).toBe('');
  });

  it('quotes fields with a comma, quote, CR or LF', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('cr\r')).toBe('"cr\r"');
  });
});
