import { describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { openJourneyPage, takeJourneyPageHandoff } from '../journeys/page-handoff';
import { isPositionStop, positionStop } from '../journeys/position-stop';
import type { RideLeg } from '../journeys/types';
import { canSaveRoute } from '../stores/routes';
import { plannerJourney } from '../test-journey-planner';

import {
  findingTransportFor,
  findingTransportLocation,
  formatZonedDateTime,
  plannerPrefill,
  planningQuery,
  withPlanningQuery,
} from './finding-transport';

function ride(overrides: Partial<RideLeg> = {}): RideLeg {
  return {
    kind: 'ride',
    id: 'r1',
    tripId: 'trip-1',
    mode: 'rail',
    line: 'LPV 2418',
    headsign: 'Jesenice',
    operator: null,
    from: {
      id: 'ijpp_1122811',
      name: 'Kranj',
      lat: 46.23614,
      lon: 14.35536,
      timeZone: 'Europe/Ljubljana',
      platform: '1',
    },
    to: { id: 'ijpp_1122816', name: 'Lesce-Bled', lat: 46.35993, lon: 14.15745, timeZone: null, platform: null },
    scheduledDeparture: '2026-11-27T10:30:00+01:00',
    scheduledArrival: '2026-11-27T10:55:00+01:00',
    ticketUrl: null,
    geometry: [],
    plan: { departure: '2026-11-27T10:30:00+01:00', arrival: '2026-11-27T10:55:00+01:00', price: null },
    realisation: {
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
    },
    ...overrides,
  };
}

describe('findingTransportFor', () => {
  it('names the section of the main route and its stays', () => {
    const context = findingTransportFor([plannerJourney()], { journey: 'j1', section: 'x1' });
    expect(context?.route).toEqual({ kind: 'main' });
    expect(context?.fromStay.name).toBe('Ljubljana');
    expect(context?.toStay.name).toBe('Koper');
    expect(context?.ride).toBeNull();
  });

  it("names a section of an alternative with the alternative's own stays", () => {
    const context = findingTransportFor([plannerJourney()], { journey: 'j1', section: 'x9' });
    expect(context?.route).toEqual({ kind: 'alternative', alternativeId: 'a1' });
    expect(context?.fromStay.name).toBe('Kranj');
    expect(context?.toStay.name).toBe('Bled');
  });

  it('is null for an unknown journey or section and without both keys', () => {
    expect(findingTransportFor([plannerJourney()], { journey: 'nope', section: 'x1' })).toBeNull();
    expect(findingTransportFor([plannerJourney()], { journey: 'j1', section: 'nope' })).toBeNull();
    expect(findingTransportFor([plannerJourney()], { journey: 'j1' })).toBeNull();
    expect(findingTransportFor([plannerJourney()], {})).toBeNull();
  });

  it('takes the ride named by `ride`', () => {
    const journey = plannerJourney();
    journey.sections[0] = { ...journey.sections[0], transport: { kind: 'connection', legs: [ride()] } };
    expect(findingTransportFor([journey], { journey: 'j1', section: 'x1', ride: 'r1' })?.ride?.id).toBe('r1');
  });
});

describe('planning query', () => {
  it('keeps the planning keys over a view change and lets the location set its own', () => {
    const query = { journey: 'j1', section: 'x1', view: 'list', id: 'it-1' };
    expect(planningQuery(query)).toEqual({ journey: 'j1', section: 'x1' });
    expect(withPlanningQuery({ name: 'departures', query: { view: 'list' } }, query)).toEqual({
      name: 'departures',
      query: { journey: 'j1', section: 'x1', view: 'list' },
    });
    expect(withPlanningQuery({ name: 'departures' }, {})).toEqual({ name: 'departures' });
    expect(withPlanningQuery('/about', query)).toBe('/about');
  });

  it('builds the Departures page address that finds transport for a section', () => {
    expect(findingTransportLocation('j1', 'x1')).toEqual({
      name: 'departures',
      query: { journey: 'j1', section: 'x1' },
    });
    expect(findingTransportLocation('j1', 'x1', 'r1')).toEqual({
      name: 'departures',
      query: { journey: 'j1', section: 'x1', ride: 'r1' },
    });
  });
});

describe('plannerPrefill', () => {
  it("plans from the from stay's stop to the to stay's stop at the from stay's departure", () => {
    const prefill = plannerPrefill(findingTransportFor([plannerJourney()], { journey: 'j1', section: 'x1' })!);
    expect(prefill.from.id).toBe('id:Ljubljana');
    expect(prefill.to?.id).toBe('id:Koper');
    expect(prefill.timeMode).toBe('depart');
    expect(prefill.time).toBe('2026-11-27T10:00:00+01:00');
  });

  it('takes the arrival when the from stay has no departure, and leaves now without either', () => {
    const journey = plannerJourney();
    const atArrival = plannerPrefill(findingTransportFor([journey], { journey: 'j1', section: 'x2' })!);
    expect(atArrival).toMatchObject({ timeMode: 'depart', time: '2026-11-27T12:00:00+01:00' });
    journey.stays[1] = { ...journey.stays[1], arrival: null };
    const now = plannerPrefill(findingTransportFor([journey], { journey: 'j1', section: 'x2' })!);
    expect(now).toMatchObject({ timeMode: 'now', time: '' });
  });

  it('plans from the position of a from stay without a stop, named by the stay, and to nothing without a stop', () => {
    const journey = plannerJourney();
    journey.stays = [journey.stays[2], journey.stays[0], journey.stays[1]];
    journey.sections = [
      { id: 'y1', fromStayId: 's3', toStayId: 's1', transport: null },
      { id: 'y2', fromStayId: 's1', toStayId: 's2', transport: null },
    ];
    journey.alternatives = [];
    const fromBled = plannerPrefill(findingTransportFor([journey], { journey: 'j1', section: 'y1' })!);
    expect(isPositionStop(fromBled.from)).toBe(true);
    expect(fromBled.from).toMatchObject({ name: 'Bled', lat: 46.36917, lon: 14.11361 });
    expect(canSaveRoute(fromBled.from, fromBled.to)).toBe(false);

    const toBled = plannerPrefill(findingTransportFor([plannerJourney()], { journey: 'j1', section: 'x2' })!);
    expect(toBled.to).toBeNull();
  });

  it("plans from a ride's boarding stop at now", () => {
    const journey = plannerJourney();
    journey.sections[0] = { ...journey.sections[0], transport: { kind: 'connection', legs: [ride()] } };
    const prefill = plannerPrefill(findingTransportFor([journey], { journey: 'j1', section: 'x1', ride: 'r1' })!);
    expect(prefill.from).toMatchObject({ id: 'ijpp_1122811', name: 'Kranj', time_zone: 'Europe/Ljubljana' });
    expect(prefill).toMatchObject({ timeMode: 'now', time: '' });
  });
});

describe('positionStop', () => {
  it('is a position, never a stop with an id the planner or My routes can use', () => {
    const stop = positionStop('Bled', 46.36917, 14.11361, 'Europe/Ljubljana');
    expect(isPositionStop(stop)).toBe(true);
    expect(isPositionStop({ id: 'ijpp_1123395' })).toBe(false);
    expect(isPositionStop({ id: null })).toBe(false);
    expect(stop.time_zone).toBe('Europe/Ljubljana');
  });
});

describe('formatZonedDateTime', () => {
  const now = new Date('2026-11-27T08:00:00Z');

  it("shows only the time on today's date in the zone", () => {
    expect(formatZonedDateTime('en-GB', '2026-11-27T10:05:00+01:00', 'Europe/Ljubljana', now)).toBe('10:05');
  });

  it('adds the day on another date in the zone', () => {
    expect(formatZonedDateTime('en-GB', '2026-12-01T05:12:00+01:00', 'Europe/Ljubljana', now)).toBe('Tue 1 Dec 05:12');
  });
});

describe('journey page handoff', () => {
  it('is taken once, by the page of its journey', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => null } },
        { path: '/journeys/:journeyId', component: { render: () => null } },
      ],
    });
    await openJourneyPage(router, 'j1', { focusSectionId: 'x1', status: 'Transport of Ljubljana to Koper set.' });
    expect(router.currentRoute.value.fullPath).toBe('/journeys/j1');
    expect(takeJourneyPageHandoff('j2')).toBeNull();

    await openJourneyPage(router, 'j1', { focusSectionId: 'x1' });
    expect(takeJourneyPageHandoff('j1')).toEqual({ journeyId: 'j1', focusSectionId: 'x1' });
    expect(takeJourneyPageHandoff('j1')).toBeNull();
  });
});
