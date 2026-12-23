import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

import type { RideStatus } from '../api/hop-api';
import { MY_RIDES_KEY, type MyRide, partsOfItinerary, partsOfTrip, useMyRidesStore } from '../stores/my-rides';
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

  it('names the next ride only until it departs', async () => {
    const parts = partsOfItinerary(itinerary())!;
    vi.setSystemTime(Date.parse(parts[1].scheduledDeparture) + MINUTE);
    seed({ parts });
    mockApi('get', '/trips/:id/status', { detail: 'down' }, { status: 503 });
    expect((await render()).get('li').text()).not.toContain('Next:');
  });

  it('names the cancelled ride of a connection and keeps the delay of the current one', async () => {
    const parts = partsOfItinerary(itinerary())!;
    vi.setSystemTime(Date.parse(parts[0].scheduledDeparture) - 20 * MINUTE);
    seed({ parts });
    mockApi('get', '/trips/:id/status', ({ params }: { params: Record<string, unknown> }) => {
      const part = parts.find((entry) => entry.tripId === params.id)!;
      const known = status({}, 7);
      const exit = { ...known.exit, scheduled_arrival: part.scheduledArrival };
      return HttpResponse.json({ ...known, exit, cancelled: part === parts[1] } as never);
    });
    const wrapper = await render();
    expect(wrapper.findAll('.my-ride-cancelled').map((text) => text.text())).toEqual(['Bus 1 to Koper is cancelled.']);
    expect(wrapper.get('.my-ride-facts').text()).toContain('+7 min');
  });

  it('keeps the newer of two answers', async () => {
    seed({});
    const answers: ((value: Response) => void)[] = [];
    mockApi('get', '/trips/:id/status', () => new Promise<never>((resolve) => answers.push(resolve as never)));
    const wrapper = await render();
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(answers).toHaveLength(2);
    answers[1](HttpResponse.json(status({}, 25) as never));
    await settle();
    answers[0](HttpResponse.json(status({}, 1) as never));
    await settle();
    expect(wrapper.get('li').text()).toContain('+25 min');
    expect(Date.parse(stored()[0].expectedArrival!)).toBe(ARRIVAL + 25 * MINUTE);
  });

  it('does not take the first call at the exit stop for a later one', async () => {
    const [ride] = partsOfTrip(TRAIN, 1, 2)!;
    seed({ parts: [{ ...ride, scheduledArrival: new Date(ARRIVAL + 40 * MINUTE).toISOString() }] });
    mockApi('get', '/trips/:id/status', status({ state: 'arrived' }, 2));
    vi.setSystemTime(ARRIVAL + 35 * MINUTE);
    const wrapper = await render();
    expect(wrapper.findAll('li')).toHaveLength(1);
    expect(stored()[0].expectedArrival).toBeNull();
  });

  it('follows through coaches, whose trip does not call at the exit stop, by their boarding stop', async () => {
    seed({});
    const requests = mockApi('get', '/trips/:id/status', ({ request }: { request: Request }) =>
      new URL(request.url).searchParams.has('to_stop_id')
        ? HttpResponse.json(apiError('hop.stop_not_on_trip') as never, { status: 404 })
        : HttpResponse.json(status({ exit: { ...TRAIN.stops[3], cancelled: true } }, 6) as never),
    );
    const wrapper = await render();
    expect(wrapper.get('.my-ride-facts').text()).toContain('+6 min');
    expect(wrapper.get('.my-ride-facts').text()).toContain('Platform 2');
    expect(wrapper.find('.my-ride-cancelled').exists()).toBe(false);
    expect(stored()[0].expectedArrival).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(requests).toHaveLength(3);
  });

  it('keeps a late ride whose arrival the timetable has moved by minutes', async () => {
    const [ride] = partsOfTrip(TRAIN, 1, 2)!;
    seed({ parts: [{ ...ride, scheduledArrival: new Date(ARRIVAL - 2 * MINUTE).toISOString() }] });
    mockApi('get', '/trips/:id/status', status({ state: 'departed' }, 45));
    vi.setSystemTime(ARRIVAL + 31 * MINUTE);
    const wrapper = await render();
    expect(wrapper.findAll('li')).toHaveLength(1);
  });

  it('looks up every ride of a train whose trip id has changed', async () => {
    const [first, second] = partsOfItinerary(itinerary())!;
    seed({ parts: [first, second] }, { parts: [first, { ...second, line: '2' }] });
    vi.setSystemTime(Date.parse(first.scheduledDeparture) - 20 * MINUTE);
    mockApi('get', '/trips/:id/status', apiError('hop.trip_not_found'), { status: 404 });
    mockApi('get', '/departures', [
      {
        trip_id: 'trip-new',
        line: first.line,
        headsign: first.headsign,
        scheduled_departure: first.scheduledDeparture,
      },
    ]);
    await render();
    expect(stored().map((ride) => ride.parts[0].tripId)).toEqual(['trip-new', 'trip-new']);
  });

  it('moves the arrival of a ride said to have arrived', async () => {
    seed({});
    vi.setSystemTime(ARRIVAL + MINUTE);
    let answer = status({ state: 'arrived' });
    mockApi('get', '/trips/:id/status', () => HttpResponse.json(answer as never));
    await render();
    answer = status({ state: 'departed' }, 6);
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(Date.parse(stored()[0].expectedArrival!)).toBe(ARRIVAL + 6 * MINUTE);
  });

  it('announces every removal', async () => {
    const [ride] = partsOfTrip(TRAIN, 1, 2)!;
    seed({}, { parts: [{ ...ride, line: '2', tripId: 'b' }] }, { parts: [{ ...ride, line: '3', tripId: 'c' }] });
    mockApi('get', '/trips/:id/status', status());
    const wrapper = await render();
    await wrapper.get('.my-ride-remove').trigger('click');
    await settle();
    const changes: string[] = [];
    const observer = new MutationObserver(() => changes.push(wrapper.get('[role="status"]').text()));
    observer.observe(wrapper.get('[role="status"]').element, { childList: true, characterData: true, subtree: true });
    await wrapper.get('.my-ride-remove').trigger('click');
    await settle();
    observer.disconnect();
    expect(changes.at(-1)).toBe('Removed from My rides.');
  });

  it('looks a ride up once when several trains could be it, and asks a new trip for the exit stop again', async () => {
    const [ride] = partsOfTrip(TRAIN, 1, 2)!;
    seed({ parts: [{ ...ride, tripId: 'coach' }] });
    let gone = false;
    const withExit: string[] = [];
    mockApi(
      'get',
      '/trips/:id/status',
      ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
        if (params.id === 'gone' || gone)
          return HttpResponse.json(apiError('hop.trip_not_found') as never, { status: 404 });
        const exit = new URL(request.url).searchParams.has('to_stop_id');
        if (exit) withExit.push(String(params.id));
        return exit && params.id === 'coach'
          ? HttpResponse.json(apiError('hop.stop_not_on_trip') as never, { status: 404 })
          : HttpResponse.json(status({}, 3) as never);
      },
    );
    const departure = { line: ride.line, scheduled_departure: ride.scheduledDeparture };
    const lookups = mockApi('get', '/departures', [
      { ...departure, trip_id: 'a', headsign: 'A' },
      { ...departure, trip_id: 'b', headsign: 'B' },
    ]);
    const next = async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      await settle();
    };
    const wrapper = await render();
    gone = true;
    await next();
    await next();
    expect(lookups).toHaveLength(1);
    expect(wrapper.get('li').text()).not.toContain('timetable');

    gone = false;
    useMyRidesStore().setTripId('r0', 0, 'new');
    await next();
    expect(withExit).toEqual(['coach', 'new']);
    expect(Date.parse(stored()[0].expectedArrival!)).toBe(ARRIVAL + 3 * MINUTE);
  });

  it('looks a ride up once when the timetable no longer has it', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', apiError('hop.trip_not_found'), { status: 404 });
    const lookups = mockApi('get', '/departures', []);
    const wrapper = await render();
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(lookups).toHaveLength(1);
    expect(wrapper.get('li').text()).toContain('timetable');
  });

  it('describes the ticket and the removal by the ride and its times', async () => {
    seed({});
    mockApi('get', '/trips/:id/status', status());
    const wrapper = await render();
    const described = (selector: string) =>
      (wrapper.get(selector).attributes('aria-describedby') ?? '')
        .split(' ')
        .map((id) => wrapper.find(`[id="${id}"]`))
        .map((element) => (element.exists() ? element.text() : ''))
        .join(' ');
    expect(described('input[type="checkbox"]')).toMatch(/Kranj to Lesce-Bled.*10:27/u);
    expect(described('.my-ride-remove')).toContain('10:27');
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

  it('offers the same train to another stop, which replaces the exit and keeps the ticket', async () => {
    seed({ hasTicket: true });
    const wrapper = await button({ parts: partsOfTrip(TRAIN, 1, 3), wholeConnection: true });
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('false');
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('button').attributes('aria-pressed')).toBe('true');
    expect(stored().map((ride) => [ride.parts[0].to.name, ride.hasTicket])).toEqual([[TRAIN.stops[3].name, true]]);
  });

  it('is shown for a late ride after its scheduled arrival', async () => {
    vi.setSystemTime(ARRIVAL + 31 * MINUTE);
    const expectedArrival = new Date(ARRIVAL + 60 * MINUTE).toISOString();
    const wrapper = await button({ parts: partsOfTrip(TRAIN, 1, 2), expectedArrival });
    await wrapper.get('button').trigger('click');
    expect(stored()[0].expectedArrival).toBe(expectedArrival);
  });

  it('is not shown for a ride that has arrived', async () => {
    vi.setSystemTime(ARRIVAL + 31 * MINUTE);
    const wrapper = await button({ parts: partsOfTrip(TRAIN, 1, 2) });
    expect(wrapper.find('button').exists()).toBe(false);
  });
});
