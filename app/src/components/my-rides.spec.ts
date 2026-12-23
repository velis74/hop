import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

import type { RideStatus } from '../api/hop-api';
import { MY_RIDES_KEY, type MyRide, partsOfItinerary, partsOfTrip } from '../stores/my-rides';
import { itinerary, trip } from '../test-journeys';
import { apiError, flushPromises, HttpResponse, mockApi, mountApp } from '../test-utils';

import MyRides from './my-rides.vue';
import TakeRideButton from './take-ride-button.vue';

const Blank = defineComponent({ render: () => null });
const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Blank },
  { path: '/departures/ride/:tripId', name: 'ride', component: Blank },
];
const TRAIN = trip();
const [, KRANJ, LESCE] = TRAIN.stops;
const DEPARTURE = Date.parse(KRANJ.scheduled_departure as string);
const ARRIVAL = Date.parse(LESCE.scheduled_arrival as string);
const MINUTE = 60_000;

function status(overrides: Partial<RideStatus> = {}, delay = 0): RideStatus {
  const later = (iso: string | null) => iso && new Date(Date.parse(iso) + delay * MINUTE).toISOString();
  return {
    trip_id: 'trip-1',
    state: 'upcoming',
    cancelled: false,
    real_time: true,
    ticket_url: null,
    boarding: { ...KRANJ, delay_minutes: delay, expected_departure: later(KRANJ.scheduled_departure), platform: '2' },
    exit: { ...LESCE, delay_minutes: delay, expected_arrival: later(LESCE.scheduled_arrival) },
    ...overrides,
  };
}

function seed(...rides: Partial<MyRide>[]): void {
  const value = rides.map((ride, index) => ({
    id: `r${index}`,
    hasTicket: false,
    parts: partsOfTrip(TRAIN, 1, 2),
    expectedArrival: null,
    ...ride,
  }));
  window.localStorage.setItem(MY_RIDES_KEY, JSON.stringify({ version: 1, rides: value }));
}

function stored(): MyRide[] {
  return JSON.parse(window.localStorage.getItem(MY_RIDES_KEY) ?? '{"rides":[]}').rides;
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await flushPromises();
  }
}

async function render() {
  const mounted = await mountApp(MyRides, { routes: ROUTES });
  await settle();
  return mounted.wrapper;
}

describe('MyRides', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(DEPARTURE - 20 * MINUTE);
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('shows nothing without rides', async () => {
    const wrapper = await render();
    expect(wrapper.find('section').exists()).toBe(false);
  });

  it('shows a ride days ahead without asking for its status', async () => {
    vi.setSystemTime(DEPARTURE - 5 * 24 * 60 * MINUTE);
    seed({});
    const requests = mockApi('get', '/trips/:id/status', status());
    const wrapper = await render();

    expect(wrapper.get('h2').text()).toBe('My rides');
    expect(wrapper.get('li').text()).toContain('Kranj to Lesce-Bled');
    expect(wrapper.get('li').text()).toContain('RG 2100');
    expect(wrapper.get('.my-ride-times').text()).toBe('Fri 27 Nov 10:27 – 10:45');
    expect(requests).toHaveLength(0);
  });

  it('follows the delay and platform, and links to the ride between its stops', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', status({}, 4));
    const wrapper = await render();

    const text = wrapper.get('li').text();
    expect(text).toContain('Departs in 24 min');
    expect(text).toContain('+4 min');
    expect(text).toContain('Platform 2');
    expect(wrapper.get('a').attributes('href')).toContain('return=overview');
    expect(wrapper.get('a').attributes('href')).toContain(`to=${LESCE.id}`);
  });

  it('says that the ride is cancelled', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', status({ state: 'cancelled', cancelled: true }));
    const wrapper = await render();
    expect(wrapper.find('.my-ride-cancelled').exists()).toBe(true);
  });

  it('forgets a ride that has arrived, but not a late one', async () => {
    vi.setSystemTime(ARRIVAL + 31 * MINUTE);
    seed({});
    let answer = status({ state: 'departed' }, 45);
    mockApi('get', '/trips/:id/status', () => HttpResponse.json(answer as never));
    const wrapper = await render();
    expect(wrapper.findAll('li')).toHaveLength(1);

    answer = status({ state: 'arrived' }, 45);
    vi.setSystemTime(ARRIVAL + 76 * MINUTE);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(wrapper.find('section').exists()).toBe(false);
    expect(stored()).toHaveLength(0);
  });

  it('keeps the ride shown when its status is not available', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', { detail: 'down' }, { status: 503 });
    const wrapper = await render();
    expect(wrapper.findAll('li')).toHaveLength(1);
    expect(wrapper.text()).not.toContain('timetable');
  });

  it('follows the ride under the id a new timetable gives it', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', apiError('hop.trip_not_found'), { status: 404 });
    mockApi('get', '/departures', [
      { trip_id: 'trip-new', line: 'RG 2100', scheduled_departure: KRANJ.scheduled_departure },
    ]);
    await render();
    expect(stored()[0].parts[0].tripId).toBe('trip-new');
  });

  it('shows the ride to change to once the first one has arrived', async () => {
    const parts = partsOfItinerary(itinerary())!;
    vi.setSystemTime(Date.parse(parts[0].scheduledArrival) + MINUTE);
    seed({ parts });
    mockApi('get', '/trips/:id/status', { detail: 'down' }, { status: 503 });
    const wrapper = await render();
    expect(wrapper.get('li').text()).toContain('Ljubljana to Koper');
    expect(wrapper.get('li').text()).toMatch(/Next: Bus 1 to Koper, .*11:25 from Divača AP/u);
    expect(wrapper.get('a').attributes('href')).toContain('trip-2');
  });

  it('stores the ticket, and removing a ride moves the focus to the heading or away', async () => {
    const [train] = partsOfTrip(TRAIN, 1, 2)!;
    seed({}, { parts: [{ ...train, line: 'other' }] });
    mockApi('get', '/trips/:id/status', status());
    const wrapper = await render();

    await wrapper.get('input[type="checkbox"]').setValue(true);
    expect(stored().map((ride) => ride.hasTicket)).toEqual([true, false]);

    await wrapper.get('.my-ride-remove').trigger('click');
    await settle();
    expect(document.activeElement).toBe(wrapper.get('h2').element);
    expect(wrapper.get('[role="status"]').text()).toBe('Removed from My rides.');

    await wrapper.get('.my-ride-remove').trigger('click');
    await settle();
    expect(wrapper.findComponent(MyRides).emitted('left')).toHaveLength(1);
  });
});

describe('TakeRideButton', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(DEPARTURE - 20 * MINUTE);
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  async function button(props: Record<string, unknown>) {
    const { wrapper } = await mountApp(defineComponent({ render: () => h(TakeRideButton, props as never) }), {
      routes: ROUTES,
    });
    return wrapper;
  }

  it('takes the ride, offers its ticket and leaves it again', async () => {
    const wrapper = await button({ parts: partsOfTrip(TRAIN, 1, 2) });
    const toggle = wrapper.get('button');
    expect(toggle.text()).toBe("I'm taking this ride");
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(wrapper.find('input').exists()).toBe(false);

    await toggle.trigger('click');
    expect(toggle.attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[role="status"]').text()).toBe('Added to My rides on the Overview.');
    await wrapper.get('input').setValue(true);
    expect(stored()[0].hasTicket).toBe(true);

    await toggle.trigger('click');
    expect(stored()).toHaveLength(0);
  });

  it('names the taken connection a ride belongs to', async () => {
    const parts = partsOfItinerary(itinerary())!;
    vi.setSystemTime(Date.parse(parts[0].scheduledDeparture) - MINUTE);
    seed({ parts });
    const wrapper = await button({ parts: [parts[1]] });
    expect(wrapper.text()).toBe('Part of your ride Ljubljana – Koper.');
  });

  it('is not shown for a ride that has arrived', async () => {
    vi.setSystemTime(ARRIVAL + 31 * MINUTE);
    const wrapper = await button({ parts: partsOfTrip(TRAIN, 1, 2) });
    expect(wrapper.find('button').exists()).toBe(false);
  });
});
