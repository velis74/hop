import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

import type { Departure } from '../api/hop-api';
import { connection, journey, ms, ride, stay, ZONE } from '../journeys/test-data';
import { flushPromises, mountApp } from '../test-utils';

import JourneyStillReachable from './journey-still-reachable.vue';

const Blank = defineComponent({ render: () => null });
const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Blank },
  { path: '/departures', name: 'departures', component: Blank },
];

const JOURNEY = journey(
  [stay('ljubljana'), stay('kranj')],
  [connection(ride('r1', 'ljubljana', 'kranj', '08:00', '08:30'))],
  { id: 'jd' },
);

const DEPARTED: Departure = {
  trip_id: 'trip-r1',
  stop_id: 'ijpp_1122804',
  stop_name: 'Ljubljana',
  time_zone: ZONE,
  mode: 'rail',
  line: 'LPV r1',
  headsign: 'Kranj',
  operator: null,
  scheduled_departure: '2026-12-01T08:00:00+01:00',
  expected_departure: '2026-12-01T08:00:00+01:00',
  delay_minutes: 0,
  delay_source: 'official',
  platform: null,
  next_stops: [],
  cancelled: false,
};

describe('JourneyStillReachable', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ms('08:10'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('"Find a connection" opens the Departures page finding transport for the missed ride', async () => {
    const { wrapper, router } = await mountApp(JourneyStillReachable, {
      routes: ROUTES,
      props: { journey: JOURNEY, departure: DEPARTED },
    });
    await flushPromises();

    const find = wrapper.findAll('button').find((button) => button.text().startsWith('Find a connection'));
    expect(find?.text()).toBe('Find a connection from Ljubljana to Kranj');
    await find!.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.name).toBe('departures');
    expect(router.currentRoute.value.query).toEqual({ journey: 'jd', section: 'ljubljana-kranj', ride: 'r1' });
  });
});
