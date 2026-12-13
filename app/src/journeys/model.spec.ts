import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { itinerary, journeysPage, leg, legStop as plannerStop } from '../test-journeys';

import {
  alternativeName,
  alternativesAhead,
  alternativesCatchingPaidRide,
  autoEndTime,
  autoStartCandidate,
  bestFitPairPosition,
  bestFitPosition,
  bypassedStays,
  catchUpAlternative,
  comingUp,
  connectionFromItinerary,
  currentState,
  delayImpact,
  journeyDateRange,
  journeyModeRides,
  offScreenRides,
  lineUpProblems,
  matchConnection,
  nightsBetween,
  paidRideSearch,
  pickCatchUpItinerary,
  reachabilityChecks,
  reduceGeometry,
  ridesToPoll,
  type RideStatuses,
  searchReaches,
  transferAtOneStop,
  transfersAhead,
  walkMinutes,
} from './model';
import {
  alternative,
  at,
  connection,
  exampleValue,
  journey,
  ms,
  PLACES,
  ride,
  status,
  stay,
  walk,
  ZONE,
} from './test-data';
import type { Journey, RideLeg } from './types';

const browserZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = ZONE;
});
afterAll(() => {
  process.env.TZ = browserZone;
});

function counter(): () => string {
  let next = 0;
  return () => `n${(next += 1)}`;
}

describe('reduceGeometry', () => {
  it('rounds to 5 decimals and drops repeated points', () => {
    expect(
      reduceGeometry([
        [46.0584123, 14.5127456],
        [46.0584121, 14.5127459],
        [46.1, 14.6],
      ]),
    ).toEqual([
      [46.05841, 14.51275],
      [46.1, 14.6],
    ]);
  });

  it('keeps at most 50 points, the first and last among them', () => {
    const points = Array.from({ length: 300 }, (_, index): [number, number] => [
      46 + index / 1000,
      14 + Math.sin(index / 20) / 100,
    ]);
    const reduced = reduceGeometry(points);
    expect(reduced).toHaveLength(50);
    expect(reduced[0]).toEqual([46, 14]);
    expect(reduced.at(-1)).toEqual(reduceGeometry([points[299]])[0]);
  });
});

describe('connectionFromItinerary', () => {
  it('stores the planner legs with the stops’ offsets, new ride ids, plan times and the default realisation', () => {
    const legs = connectionFromItinerary(itinerary(), counter());
    expect(legs.map((entry) => entry.kind)).toEqual(['ride', 'walk', 'ride']);
    const [first, footpath, last] = legs;
    expect(first).toMatchObject({
      id: 'n1',
      tripId: 'trip-1',
      mode: 'rail',
      line: 'IC 502',
      from: { id: 'id:Ljubljana', name: 'Ljubljana', timeZone: ZONE, platform: '3' },
      scheduledDeparture: '2026-11-27T10:05:00+01:00',
      scheduledArrival: '2026-11-27T11:20:00+01:00',
      plan: { departure: '2026-11-27T10:05:00+01:00', arrival: '2026-11-27T11:20:00+01:00', price: null },
      geometry: [
        [46.0584, 14.5127],
        [45.68, 13.97],
      ],
    });
    expect((first as RideLeg).realisation).toEqual({
      used: false,
      usedByUser: false,
      paid: false,
      pricePaid: null,
      hasTicket: false,
      missed: false,
      departure: null,
      arrival: null,
      departureByUser: false,
      arrivalByUser: false,
      cancelled: false,
      notInTimetable: false,
    });
    expect(footpath).toMatchObject({ kind: 'walk', distanceM: 240, minutes: 5 });
    expect(last).toMatchObject({ id: 'n2', mode: 'bus', line: '1' });
  });

  it('stores no geometry for an unclassified connection and no zone for a UTC stop', () => {
    const legs = connectionFromItinerary(
      itinerary({ legs: [leg({ to: plannerStop('München Hbf', '2026-11-27T15:00:00Z', { time_zone: 'UTC' }) })] }),
      counter(),
      { geometry: false },
    );
    expect((legs[0] as RideLeg).geometry).toEqual([]);
    expect(legs[0].to.timeZone).toBeNull();
    expect((legs[0] as RideLeg).scheduledArrival).toBe('2026-11-27T16:00:00+01:00');
  });
});

describe('bestFitPosition', () => {
  const ljubljanaLesce = [PLACES.ljubljana, PLACES.lesce];

  it('inserts where the route grows least, comparing every position', () => {
    expect(bestFitPosition(ljubljanaLesce, PLACES.kranj).index).toBe(1);
    expect(bestFitPosition(ljubljanaLesce, PLACES.munchen).index).toBe(2);
    expect(bestFitPosition([], PLACES.kranj)).toEqual({ index: 0, addedM: 0 });
  });

  it('takes the later position on a tie', () => {
    expect(bestFitPosition([{ lat: 0, lon: 0 }], { lat: 0, lon: 1 }).index).toBe(1);
  });

  it('stays between an alternative’s from and to', () => {
    const route = [PLACES.ljubljana, PLACES.kranj, PLACES.lesce];
    expect(bestFitPosition(route, PLACES.munchen, { first: 0, last: 2 }).index).toBe(2);
    expect(bestFitPosition(route, PLACES.munchen, { first: 0, last: 1 }).index).toBe(1);
  });

  it('places two consecutive stays where both grow the route least', () => {
    expect(bestFitPairPosition(ljubljanaLesce, PLACES.kranj, PLACES.radovljica).index).toBe(1);
    expect(bestFitPairPosition(ljubljanaLesce, PLACES.bled, PLACES.munchen).index).toBe(2);
  });
});

describe('alternativeName', () => {
  const stays = [stay('ljubljana'), stay('kranj'), stay('radovljica'), stay('lesce')];

  it('names skips, vias and other ways', () => {
    const value = journey(stays);
    expect(alternativeName(value, alternative('a', 'ljubljana', 'radovljica'))).toEqual({
      kind: 'skip',
      stays: ['Kranj'],
    });
    expect(alternativeName(value, alternative('a', 'ljubljana', 'lesce'))).toEqual({
      kind: 'skip',
      stays: ['Kranj', 'Radovljica'],
    });
    expect(alternativeName(value, alternative('a', 'kranj', 'radovljica'))).toEqual({
      kind: 'otherWay',
      from: 'Kranj',
      to: 'Radovljica',
    });
    expect(alternativeName(value, alternative('a', 'ljubljana', 'lesce', [stay('bled')]))).toEqual({
      kind: 'via',
      stays: ['Bled'],
    });
  });
});

describe('matchConnection', () => {
  const stays = () => [stay('ljubljana'), stay('kranj'), stay('lesce')];

  it('fills the empty main section whose stays the ends match', () => {
    const value = journey(stays());
    const match = matchConnection(value, [ride('a', 'ljubljana', 'kranj', '08:05', '08:35')]);
    expect(match).toMatchObject({
      fill: { route: { kind: 'main' }, sectionId: 'ljubljana-kranj' },
      startStayId: 'ljubljana',
      endStayId: 'kranj',
      newStaysAllowed: true,
    });
  });

  it('takes an alternative’s section when the main one has transport', () => {
    const value = journey(stays(), [connection(ride('x', 'ljubljana', 'kranj', '07:05', '07:35'))]);
    value.alternatives = [alternative('alt', 'ljubljana', 'kranj')];
    const match = matchConnection(value, [
      walk('ljubljana', 'ljubljana', 1),
      ride('a', 'ljubljana', 'kranj', '08:05', '08:35'),
    ]);
    expect(match.fill).toEqual({
      route: { kind: 'alternative', alternativeId: 'alt' },
      sectionId: 'alt:ljubljana-kranj',
    });
  });

  it('refuses new stays when both ends match stays that are not consecutive, and names the nearest stays', () => {
    const value = journey(stays());
    expect(matchConnection(value, [ride('a', 'ljubljana', 'lesce', '08:05', '09:05')])).toMatchObject({
      fill: null,
      newStaysAllowed: false,
      nearestFromStayId: 'ljubljana',
      nearestToStayId: 'lesce',
    });
    expect(matchConnection(value, [ride('a', 'radovljica', 'bled', '08:05', '09:05')])).toMatchObject({
      fill: null,
      startStayId: null,
      endStayId: null,
      newStaysAllowed: true,
      nearestFromStayId: 'lesce',
    });
  });
});

describe('lineUpProblems', () => {
  it('finds gaps at both ends of a connection', () => {
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce')],
      [
        connection(ride('a', 'radovljica', 'kranj', '08:05', '08:35')),
        connection(ride('b', 'kranj', 'bled', '09:05', '09:40')),
      ],
    );
    expect(lineUpProblems(value)).toEqual([
      {
        kind: 'gapStart',
        route: { kind: 'main' },
        sectionId: 'ljubljana-kranj',
        stop: 'Radovljica',
        stay: 'Ljubljana',
      },
      { kind: 'gapEnd', route: { kind: 'main' }, sectionId: 'kranj-lesce', stop: 'Bled', stay: 'Lesce-Bled' },
    ]);
  });

  it('finds overlaps and late arrivals with plan times, ignoring the last stay’s departure', () => {
    const value = journey(
      [stay('ljubljana'), stay('kranj', { departure: at('08:30') }), stay('lesce', { departure: at('07:00') })],
      [
        connection(ride('a', 'ljubljana', 'kranj', '08:05', '08:35')),
        connection(ride('b', 'kranj', 'lesce', '08:30', '09:00')),
      ],
    );
    expect(lineUpProblems(value)).toEqual([
      {
        kind: 'lateArrival',
        route: { kind: 'main' },
        sectionId: 'ljubljana-kranj',
        arrival: { iso: at('08:35'), zone: ZONE },
        stay: 'Kranj',
        stayDeparture: { iso: at('08:30'), zone: ZONE },
      },
      {
        kind: 'overlap',
        route: { kind: 'main' },
        sectionId: 'kranj-lesce',
        departure: { iso: at('08:30'), zone: ZONE },
        previousFrom: 'Ljubljana',
        previousArrival: { iso: at('08:35'), zone: ZONE },
      },
    ]);
  });

  it('uses the plan times, not the timetable, and counts no missing transport', () => {
    const late = ride('b', 'kranj', 'lesce', '08:30', '09:00', {
      plan: { departure: at('08:40'), arrival: null, price: null },
    });
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce'), stay('bled')],
      [connection(ride('a', 'ljubljana', 'kranj', '08:05', '08:35')), connection(late), null],
    );
    expect(lineUpProblems(value)).toEqual([]);
  });

  it('checks alternatives on their own route', () => {
    const value = journey([stay('ljubljana'), stay('kranj'), stay('lesce')]);
    value.alternatives = [
      alternative('alt', 'ljubljana', 'lesce', [], [connection(ride('a', 'ljubljana', 'bled', '08:05', '08:35'))]),
    ];
    expect(lineUpProblems(value)).toEqual([
      {
        kind: 'gapEnd',
        route: { kind: 'alternative', alternativeId: 'alt' },
        sectionId: 'alt:ljubljana-lesce',
        stop: 'Bled',
        stay: 'Lesce-Bled',
      },
    ]);
  });
});

describe('dates', () => {
  it('spans the first departure to the last arrival of stays and main rides', () => {
    const value = exampleValue().journeys[0];
    expect(journeyDateRange(value)).toEqual({
      start: { iso: '2026-12-01T08:00:00+01:00', zone: ZONE },
      end: { iso: '2026-12-02T11:00:00+01:00', zone: ZONE },
    });
    expect(journeyDateRange(journey([stay('ljubljana', { departure: at('08:00') })]))).toBeNull();
    expect(journeyDateRange(journey([stay('ljubljana'), stay('kranj', { arrival: at('09:00') })]))).toEqual({
      start: { iso: at('09:00'), zone: ZONE },
      end: { iso: at('09:00'), zone: ZONE },
    });
  });

  it('counts calendar nights in the stay’s zone', () => {
    expect(nightsBetween('2026-12-01T20:00:00+01:00', '2026-12-03T09:00:00+01:00', ZONE)).toBe(2);
    expect(nightsBetween('2026-12-01T23:30:00Z', '2026-12-02T10:00:00Z', ZONE)).toBe(0);
    expect(nightsBetween('2026-12-01T23:30:00Z', '2026-12-02T10:00:00Z', 'Europe/London')).toBe(1);
    expect(nightsBetween('2026-12-03T09:00:00+01:00', '2026-12-01T20:00:00+01:00', ZONE)).toBe(0);
  });
});

/** Ljubljana → Kranj (0 nights) → Lesce-Bled: ride a 08:05–08:35, then a 2-minute walk and ride b 08:45–09:10. */
function twoRides(kranjNights = 0): { value: Journey; a: RideLeg; b: RideLeg } {
  const a = ride('a', 'ljubljana', 'kranj', '08:05', '08:35');
  const b = ride('b', 'kranj', 'lesce', '08:45', '09:10');
  const value = journey(
    [stay('ljubljana'), stay('kranj', { nights: kranjNights }), stay('lesce')],
    [connection(a), connection(walk('kranj', 'kranj', 2), b)],
  );
  return { value, a, b };
}

describe('currentState', () => {
  it('takes the ride under way, else the next one to begin', () => {
    const { value } = twoRides();
    expect(currentState(value, ms('07:00'), {}).current).toMatchObject({
      kind: 'ride',
      underWay: false,
      ride: { id: 'a' },
    });
    expect(currentState(value, ms('08:10'), {}).current).toMatchObject({ underWay: true, ride: { id: 'a' } });
    expect(currentState(value, ms('08:50'), {}).current).toMatchObject({ underWay: true, ride: { id: 'b' } });
  });

  it('shows the previous ride as arrived for 10 minutes while the next has not begun', () => {
    const { value } = twoRides();
    const state = currentState(value, ms('08:38'), {});
    expect(state.current).toMatchObject({ ride: { id: 'b' }, underWay: false });
    expect(state.arrived).toMatchObject({ ride: { id: 'a' }, arrival: ms('08:35') });
    expect(currentState(value, ms('09:30'), {})).toEqual({ current: null, arrived: null, done: true });
  });

  it('never makes a cancelled, missed or vanished ride current, and follows the status’s state', () => {
    const { value, a } = twoRides();
    a.realisation.cancelled = true;
    expect(currentState(value, ms('07:00'), {}).current).toMatchObject({ ride: { id: 'b' } });
    a.realisation.cancelled = false;
    a.realisation.missed = true;
    expect(currentState(value, ms('07:00'), {}).current).toMatchObject({ ride: { id: 'b' } });
    a.realisation.missed = false;
    const statuses: RideStatuses = { a: status(a, { state: 'departed' }) };
    expect(currentState(value, ms('08:00'), statuses).current).toMatchObject({ ride: { id: 'a' }, underWay: true });
    expect(currentState(value, ms('08:00'), { a: status(a, { cancelled: true }) }).current).toMatchObject({
      ride: { id: 'b' },
    });
  });

  it('makes a timed walk current and never an untimed one', () => {
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce')],
      [
        { kind: 'walk', description: null, departure: null, arrival: null },
        { kind: 'hike', description: null, departure: at('09:00'), arrival: at('11:00') },
      ],
    );
    expect(currentState(value, ms('08:00'), {}).current).toMatchObject({
      kind: 'transport',
      sectionId: 'kranj-lesce',
      underWay: false,
    });
  });
});

describe('polling and auto start / end', () => {
  it('polls rides departing between now − 2 h 30 min and now + 30 min or arriving within the last 2 h', () => {
    const { value } = twoRides();
    expect(ridesToPoll(value, ms('07:30'), {})).toEqual([]);
    expect(ridesToPoll(value, ms('07:40'), {}).map((entry) => entry.ride.id)).toEqual(['a']);
    expect(ridesToPoll(value, ms('10:30'), {}).map((entry) => entry.ride.id)).toEqual(['a', 'b']);
    expect(ridesToPoll(value, ms('11:00'), {}).map((entry) => entry.ride.id)).toEqual(['b']);
    expect(ridesToPoll(value, ms('11:16'), {})).toEqual([]);
  });

  it('polls the current, next and paid rides of journey mode whatever the window', () => {
    const { value } = twoRides();
    expect(journeyModeRides(value, ms('07:00'), {}).map((entry) => entry.ride.id)).toEqual(['a', 'b']);
    const late = delayed();
    late.r4.realisation.paid = true;
    expect(journeyModeRides(late.value, ms('09:30'), late.statuses).map((entry) => entry.ride.id)).toEqual([
      'r1',
      'r2',
      'r4',
    ]);
  });

  it('polls the current ride and the last main ride in the polling window while the journey is off screen', () => {
    const { value } = twoRides();
    const ids = (now: string) => offScreenRides(value, ms(now), {}).map((entry) => entry.ride.id);
    expect(ids('07:00')).toEqual([]);
    expect(ids('08:20')).toEqual(['a', 'b']);
    expect(ids('09:00')).toEqual(['b']);
    expect(ids('11:16')).toEqual([]);
  });

  it('polls the previous current ride while the journey is off screen', () => {
    const { value } = twoRides();
    const ids = (now: string) => offScreenRides(value, ms(now), {}, 'a').map((entry) => entry.ride.id);
    expect(ids('09:00')).toEqual(['a', 'b']);
  });

  it('leaves out the current ride departing after the polling window while the journey is off screen', () => {
    const { value } = twoRides();
    const ids = (now: string, previous: string | null = null) =>
      offScreenRides(value, ms(now), {}, previous).map((entry) => entry.ride.id);
    expect(ids('07:34')).toEqual([]);
    expect(ids('07:35')).toEqual(['a']);
    expect(ids('11:16', 'b')).toEqual([]);
  });

  it('starts a journey whose next main ride departs within 3 hours', () => {
    const { value } = twoRides();
    expect(autoStartCandidate([value], ms('05:06'), {})).toBe(value);
    expect(autoStartCandidate([value], ms('05:04'), {})).toBeNull();
    expect(autoStartCandidate([{ ...value, endedAt: at('05:00') }], ms('06:00'), {})).toBeNull();
    expect(autoStartCandidate([value], ms('09:41'), {})).toBeNull();
  });

  it('starts the journey whose next ride departs earliest, also on a later day', () => {
    const { value } = twoRides();
    const later = { ...twoRides().value, id: 'j2' };
    const late = later.sections[0].transport;
    if (late?.kind === 'connection') (late.legs[0] as RideLeg).scheduledDeparture = at('06:00');
    expect(autoStartCandidate([value, later], ms('05:30'), {})?.id).toBe('j2');
    expect(autoStartCandidate([value], ms('08:40'), {})).toBe(value);
  });

  it('ends a journey 30 minutes after its last main ride arrives, after its start', () => {
    const { value, b } = twoRides();
    expect(autoEndTime(value, {})).toBe(ms('09:40'));
    expect(autoEndTime(value, { b: status(b, { arrival: '09:20' }) })).toBe(ms('09:50'));
    expect(autoEndTime({ ...value, startedAt: at('10:00') }, {})).toBeNull();
    expect(autoEndTime(journey([stay('ljubljana')]), {})).toBeNull();
  });
});

describe('transfers and coming up', () => {
  it('names one stop for a transfer between stops with the same id or the same name', () => {
    const { r1, r2 } = delayed();
    expect(transferAtOneStop({ exitStop: r1.to, boardingStop: r2.from })).toBe(true);
    const platform = { ...r2.from, id: 'de:09162:6:41:81' };
    expect(transferAtOneStop({ exitStop: { ...r1.to, id: 'de:09162:6:40:80' }, boardingStop: platform })).toBe(true);
    expect(transferAtOneStop({ exitStop: r1.to, boardingStop: { ...r2.from, id: null, name: 'Radovljica bus' } })).toBe(
      false,
    );
  });

  it('lists transfers across a 0-night stay with the walk minutes', () => {
    const { value } = twoRides();
    const transfers = transfersAhead(value, currentState(value, ms('08:10'), {}), {});
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({
      walkMinutes: 2,
      minutes: 8,
      from: { ride: { id: 'a' } },
      to: { ride: { id: 'b' } },
    });
    const overnight = twoRides(1).value;
    expect(transfersAhead(overnight, currentState(overnight, ms('08:10'), {}), {})).toEqual([]);
  });

  it('names stays and transfers in route order, a stay before the transfer made at it', () => {
    const { value } = twoRides();
    const items = comingUp(value, currentState(value, ms('08:10'), {}), {});
    expect(
      items.map((item) => (item.kind === 'stay' ? item.stay.name : `transfer ${item.transfer.to.ride.id}`)),
    ).toEqual(['Kranj', 'transfer b', 'Lesce-Bled']);
    expect(items[0]).toMatchObject({ kind: 'stay', arrival: { iso: at('08:35'), zone: ZONE }, nights: 0 });
    expect(comingUp(value, currentState(value, ms('08:10'), {}), {}, new Set(['b']))[1]).toMatchObject({
      missed: true,
    });
  });
});

/**
 * Ljubljana → Kranj (0 nights) → Lesce-Bled (0 nights) → Bled. Ride 1 09:00–10:00 to Radovljica, walk 3 min, ride 2
 * 10:15–10:40 to Kranj; ride 3 10:50–11:10 to Lesce-Bled; ride 4 11:20–11:30 to Bled.
 */
function delayed() {
  const r1 = ride('r1', 'ljubljana', 'radovljica', '09:00', '10:00');
  const r2 = ride('r2', 'radovljica', 'kranj', '10:15', '10:40');
  const r3 = ride('r3', 'kranj', 'lesce', '10:50', '11:10');
  const r4 = ride('r4', 'lesce', 'bled', '11:20', '11:30');
  const value = journey(
    [stay('ljubljana'), stay('kranj'), stay('lesce'), stay('bled')],
    [connection(r1, walk('radovljica', 'radovljica', 3), r2), connection(r3), connection(r4)],
  );
  const statuses: RideStatuses = { r1: status(r1, { state: 'departed', arrival: '10:12' }) };
  return { value, r1, r2, r3, r4, statuses };
}

describe('delayImpact', () => {
  it('carries the current ride’s delay to the following transfers', () => {
    const { value, statuses } = delayed();
    const impact = delayImpact(value, ms('09:30'), statuses);
    expect(impact?.off).toBe(false);
    expect(impact?.currentMissed).toBeNull();
    expect(impact?.margins.map((margin) => [margin.kind, 'minutes' in margin ? margin.minutes : null])).toEqual([
      ['margin', 0],
      ['missed', 2],
      ['dependsOnMissed', null],
    ]);
  });

  it('is not shown on time and is switched off by a line-up problem ahead', () => {
    const { value, statuses } = delayed();
    expect(delayImpact(value, ms('09:30'), {})).toBeNull();
    value.stays[1].departure = at('10:30');
    expect(delayImpact(value, ms('09:30'), statuses)?.off).toBe(true);
  });

  it('shows a cancelled following ride and what depends on it', () => {
    const { value, r3 } = delayed();
    r3.realisation.cancelled = true;
    expect(delayImpact(value, ms('09:30'), {})?.margins.map((margin) => margin.kind)).toEqual([
      'margin',
      'cancelled',
      'dependsOnMissed',
    ]);
  });

  it('starts from a current ride marked missed', () => {
    const { value, r1 } = delayed();
    r1.realisation.missed = true;
    const impact = delayImpact(value, ms('08:50'), {});
    expect(impact?.currentMissed?.ride.id).toBe('r1');
    expect(impact?.margins.every((margin) => margin.kind === 'dependsOnMissed')).toBe(true);
  });

  it('ends at a walk without times', () => {
    const { value, statuses } = delayed();
    value.sections[1].transport = { kind: 'walk', description: null, departure: null, arrival: null };
    expect(delayImpact(value, ms('09:30'), statuses)).toMatchObject({
      untimedSection: { from: 'Kranj', to: 'Lesce-Bled' },
      margins: [{ kind: 'margin', minutes: 0 }],
    });
  });
});

describe('paid rides', () => {
  it('names a paid ride whose transfer holds', () => {
    const { value, r2, statuses } = delayed();
    r2.realisation.paid = true;
    expect(paidRideSearch(value, ms('09:30'), statuses, null)).toEqual({
      kind: 'reachable',
      paidRide: expect.objectContaining({ ride: r2 }),
      departure: ms('10:15'),
    });
  });

  it('searches from the current ride’s exit stop for a missed paid ride', () => {
    const { value, r3, statuses } = delayed();
    r3.realisation.paid = true;
    expect(paidRideSearch(value, ms('09:30'), statuses, null)).toMatchObject({
      kind: 'catchUp',
      paidRide: { ride: { id: 'r3' } },
      departure: ms('10:50'),
      start: { kind: 'stop', stop: { name: 'Radovljica' } },
      startTime: ms('10:12'),
      deadline: ms('10:48'),
      candidate: { kind: 'search', toStopId: PLACES.kranj.id },
      onBoard: true,
    });
  });

  it('takes the first paid ride whose transfer is missed over an earlier paid ride that holds', () => {
    const { value, r2, r3, statuses } = delayed();
    r2.realisation.paid = true;
    r3.realisation.paid = true;
    expect(paidRideSearch(value, ms('09:30'), statuses, null)).toMatchObject({
      kind: 'catchUp',
      paidRide: { ride: { id: 'r3' } },
    });
  });

  it('takes a paid ride that depends on a missed transfer', () => {
    const { value, r2, r4, statuses } = delayed();
    r2.realisation.paid = true;
    r4.realisation.paid = true;
    expect(paidRideSearch(value, ms('09:30'), statuses, null)).toMatchObject({
      kind: 'catchUp',
      paidRide: { ride: { id: 'r4' } },
    });
  });

  it('says a cancelled paid ride is cancelled', () => {
    const { value, r3 } = delayed();
    r3.realisation.paid = true;
    r3.realisation.cancelled = true;
    expect(paidRideSearch(value, ms('09:30'), {}, null)).toMatchObject({
      kind: 'cancelled',
      paidRide: { ride: { id: 'r3' } },
    });
  });

  it('walks to a boarding stop within 1000 m and starts from the position when the rider is not on board', () => {
    const { value, r1, r2 } = delayed();
    r1.realisation.missed = true;
    r2.realisation.paid = true;
    r2.from = { ...r2.from, id: null, lat: PLACES.ljubljana.lat + 0.005 };
    r2.from.lon = PLACES.ljubljana.lon;
    const search = paidRideSearch(value, ms('08:50'), {}, { lat: PLACES.ljubljana.lat, lon: PLACES.ljubljana.lon });
    expect(search).toMatchObject({
      kind: 'catchUp',
      start: { kind: 'position' },
      startTime: ms('08:50'),
      candidate: { kind: 'walk', minutes: walkMinutes(556) },
      onBoard: false,
    });
  });

  it('has no stop to search to for a paid ride boarding at a stop without id', () => {
    const { value, r3, statuses } = delayed();
    r3.realisation.paid = true;
    r3.from = { ...r3.from, id: null };
    expect(paidRideSearch(value, ms('09:30'), statuses, null)).toMatchObject({
      kind: 'catchUp',
      paidRide: { ride: { id: 'r3' } },
      start: { kind: 'stop', stop: { name: 'Radovljica' } },
      candidate: { kind: 'noStop' },
    });
  });

  it('computes walking time and picks the earliest catch-up arriving in time', () => {
    expect(walkMinutes(1000)).toBe(19);
    const early = itinerary({ id: 'early', scheduled_arrival: '2026-12-01T09:40:00Z' });
    const late = itinerary({ id: 'late', scheduled_arrival: '2026-12-01T09:47:00Z' });
    const tooLate = itinerary({ id: 'too-late', scheduled_arrival: '2026-12-01T09:49:00Z' });
    expect(pickCatchUpItinerary([late, tooLate, early], ms('10:48'))?.id).toBe('early');
    expect(pickCatchUpItinerary([tooLate], ms('10:48'))).toBeNull();
    const noTrip = itinerary({ id: 'no-trip', scheduled_arrival: '2026-12-01T09:30:00Z' });
    noTrip.legs = noTrip.legs.map((entry) => (entry.mode === 'walk' ? entry : { ...entry, trip_id: null }));
    expect(pickCatchUpItinerary([noTrip, late], ms('10:48'))?.id).toBe('late');
    expect(searchReaches(journeysPage([late]).itineraries, ms('10:48'))).toBe(true);
    expect(searchReaches([tooLate], ms('10:48'))).toBe(false);
  });

  it('offers alternatives that catch the paid ride with 2 minutes to spare', () => {
    const { value, r4, statuses } = delayed();
    r4.realisation.paid = true;
    value.alternatives = [
      alternative(
        'fits',
        'kranj',
        'lesce',
        [],
        [{ kind: 'other', description: 'Taxi', departure: at('10:56'), arrival: at('11:10') }],
      ),
      alternative(
        'tight',
        'kranj',
        'lesce',
        [],
        [{ kind: 'other', description: 'Taxi', departure: at('10:53'), arrival: at('11:05') }],
      ),
    ];
    const search = paidRideSearch(value, ms('09:30'), statuses, null);
    if (search?.kind !== 'catchUp') throw new Error('expected a catch-up');
    expect(alternativesCatchingPaidRide(value, search, ms('09:30'), statuses)).toEqual(['fits']);
  });

  it('builds the alternative "Via <exit stop>" of a catch-up', () => {
    const { value, r3, statuses } = delayed();
    r3.realisation.paid = true;
    const search = paidRideSearch(value, ms('09:30'), statuses, null);
    if (search?.kind !== 'catchUp') throw new Error('expected a catch-up');
    const draft = catchUpAlternative(value, search, currentState(value, ms('09:30'), statuses), {
      kind: 'walk',
      minutes: 10,
    });
    expect(draft.fromStayId).toBe('ljubljana');
    expect(draft.toStayId).toBe('lesce');
    expect(draft.stays).toMatchObject([{ name: 'Radovljica', kind: 'stop', nights: 0, arrival: at('10:00') }]);
    expect(draft.sections).toHaveLength(2);
    const [first, second] = draft.sections;
    expect(
      first?.kind === 'connection' && first.legs.map((entry) => (entry.kind === 'ride' ? entry.id : 'walk')),
    ).toEqual(['r1']);
    expect(
      second?.kind === 'connection' && second.legs.map((entry) => (entry.kind === 'ride' ? entry.id : entry.minutes)),
    ).toEqual([10, 'r3']);
    expect(bypassedStays(value, draft)).toEqual(['Kranj']);
  });
});

describe('catch-up alternatives', () => {
  function legIds(transport: Journey['sections'][number]['transport'] | null): (string | number)[] | false {
    return (
      transport?.kind === 'connection' &&
      transport.legs.map((entry) => (entry.kind === 'ride' ? entry.id : entry.minutes))
    );
  }

  it('builds one section without own stays when the rider is not on the current ride', () => {
    const { value, r1, r2 } = delayed();
    r1.realisation.missed = true;
    r2.realisation.paid = true;
    const search = paidRideSearch(value, ms('08:50'), {}, null);
    if (search?.kind !== 'catchUp') throw new Error('expected a catch-up');
    expect(search).toMatchObject({ onBoard: false, start: { kind: 'stop', stop: { name: 'Ljubljana' } } });
    const draft = catchUpAlternative(value, search, currentState(value, ms('08:50'), {}), { kind: 'walk', minutes: 5 });
    expect(draft).toMatchObject({ fromStayId: 'ljubljana', toStayId: 'kranj', stays: [] });
    expect(draft.sections.map(legIds)).toEqual([[5, 'r2']]);
  });

  it('starts from the main stay the current ride’s exit stop matches, without an own stay', () => {
    const r1 = ride('r1', 'ljubljana', 'kranj', '09:00', '10:00');
    const r3 = ride('r3', 'kranj', 'lesce', '10:50', '11:10');
    const r4 = ride('r4', 'lesce', 'bled', '11:20', '11:30');
    r4.realisation.paid = true;
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce'), stay('bled')],
      [connection(r1), connection(r3), connection(r4)],
    );
    const statuses: RideStatuses = { r1: status(r1, { state: 'departed', arrival: '10:55' }) };
    const search = paidRideSearch(value, ms('09:30'), statuses, null);
    if (search?.kind !== 'catchUp') throw new Error('expected a catch-up');
    expect(search).toMatchObject({
      paidRide: { ride: { id: 'r4' } },
      start: { kind: 'stop', stop: { name: 'Kranj' } },
    });
    const draft = catchUpAlternative(value, search, currentState(value, ms('09:30'), statuses), {
      kind: 'walk',
      minutes: 10,
    });
    expect(draft).toMatchObject({ fromStayId: 'kranj', toStayId: 'bled', stays: [] });
    expect(draft.sections.map(legIds)).toEqual([[10, 'r4']]);
    expect(bypassedStays(value, draft)).toEqual(['Lesce-Bled']);
  });
});

describe('alternatives ahead and reachability', () => {
  function withAlternatives() {
    const { value, r1, statuses } = delayed();
    value.alternatives = [
      alternative('fromKranj', 'kranj', 'bled', [], [connection(ride('k', 'kranj', 'bled', '11:00', '11:40'))]),
      alternative(
        'fromLjubljana',
        'ljubljana',
        'kranj',
        [],
        [connection(ride('l', 'ljubljana', 'kranj', '09:30', '10:00'))],
      ),
      alternative(
        'byCar',
        'lesce',
        'bled',
        [],
        [{ kind: 'other', description: 'Car', departure: at('11:20'), arrival: at('11:30') }],
      ),
    ];
    return { value, r1, statuses };
  }

  it('offers alternatives from the current section’s stay until its first ride departs', () => {
    const { value, statuses } = withAlternatives();
    expect(alternativesAhead(value, currentState(value, ms('08:00'), {}), ms('08:00'))).toEqual([
      'fromLjubljana',
      'fromKranj',
      'byCar',
    ]);
    expect(alternativesAhead(value, currentState(value, ms('09:30'), statuses), ms('09:30'))).toEqual([
      'fromKranj',
      'byCar',
    ]);
  });

  it('decides reachability after a missed ride directly or by a search', () => {
    const { value } = withAlternatives();
    expect(reachabilityChecks(value, 'r1', ms('09:05'))).toEqual([
      {
        kind: 'search',
        alternativeId: 'fromKranj',
        fromStopId: PLACES.ljubljana.id,
        toStopId: PLACES.kranj.id,
        deadline: ms('10:58'),
        departure: ms('11:00'),
      },
      { kind: 'direct', alternativeId: 'fromLjubljana', departure: ms('09:30'), reachable: true },
      { kind: 'none', alternativeId: 'byCar' },
    ]);
    expect(reachabilityChecks(value, 'r1', ms('09:31'))[1]).toMatchObject({ kind: 'direct', reachable: false });
    expect(reachabilityChecks(value, 'nope', ms('09:05'))).toEqual([]);
  });
});
