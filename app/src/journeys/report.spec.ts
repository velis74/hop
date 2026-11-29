import { describe, expect, it } from 'vitest';

import { reportSummary } from './report';
import { alternative, at, connection, journey, ride, stay } from './test-data';

describe('reportSummary', () => {
  function value() {
    const a = ride('a', 'ljubljana', 'kranj', '08:05', '08:35', {
      plan: { departure: at('08:05'), arrival: at('08:35'), price: '4.20' },
    });
    a.realisation = {
      ...a.realisation,
      used: true,
      paid: true,
      pricePaid: '4.20',
      departure: at('08:07'),
      arrival: at('08:40'),
    };
    const b = ride('b', 'kranj', 'lesce', '08:45', '09:10');
    b.realisation = { ...b.realisation, cancelled: true };
    const l = ride('l', 'kranj', 'lesce', '09:00', '09:40');
    l.realisation = { ...l.realisation, used: true, pricePaid: '3.00', departure: at('09:00'), arrival: at('09:45') };
    const copy = { ...structuredClone(a), id: 'a-copy' };
    const result = journey([stay('ljubljana'), stay('kranj'), stay('lesce')], [connection(a), connection(b)]);
    result.alternatives = [
      alternative('alt', 'ljubljana', 'lesce', [stay('kranj', { id: 'k2' })], [connection(copy), connection(l)]),
    ];
    return result;
  }

  it('compares the main route’s plan with every used ride, each ride once', () => {
    expect(reportSummary(value())).toEqual({
      rides: { plan: 2, realisation: 2 },
      ridesNotUsed: 1,
      ridesCancelled: 1,
      travelTime: { plan: 65, realisation: 98 },
      timeOnBoard: { plan: { value: 55, covered: 2, total: 2 }, realisation: { value: 78, covered: 2, total: 2 } },
      price: { plan: { value: 420, covered: 1, total: 2 }, realisation: { value: 720, covered: 2, total: 2 } },
    });
  });

  it('ends the travel time at the latest arrival, also when a later departure arrives earlier', () => {
    const a = ride('a', 'ljubljana', 'kranj', '08:05', '08:35');
    a.realisation = { ...a.realisation, used: true, departure: at('08:05'), arrival: at('08:39') };
    const b = ride('b', 'kranj', 'lesce', '09:05', '09:30');
    b.realisation = { ...b.realisation, used: true, departure: at('09:05'), arrival: at('09:40') };
    const c = ride('c', 'kranj', 'lesce', '09:10', '09:35');
    c.realisation = { ...c.realisation, used: true, departure: at('09:10'), arrival: at('09:36') };
    const result = journey([stay('ljubljana'), stay('kranj'), stay('lesce')], [connection(a), connection(b)]);
    result.alternatives = [alternative('alt', 'kranj', 'lesce', [], [connection(c)])];
    expect(reportSummary(result).travelTime).toEqual({ plan: 85, realisation: 95 });
  });

  it('has no values without data', () => {
    const summary = reportSummary(journey([stay('ljubljana'), stay('kranj')]));
    expect(summary.travelTime).toEqual({ plan: null, realisation: null });
    expect(summary.price.plan).toEqual({ value: null, covered: 0, total: 0 });
  });
});
