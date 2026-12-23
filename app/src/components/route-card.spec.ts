import { config } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';

import type { Itinerary } from '../api/hop-api';
import { usePreferencesStore } from '../stores/preferences';
import { REMINDERS_KEY } from '../stores/reminders';
import { ROUTES_KEY, type SavedRoute } from '../stores/routes';
import { useTripDetailsStore } from '../stores/trip-details';
import { itinerary, journeysPage, leg, legStop } from '../test-journeys';
import { flushPromises, HttpResponse, mockApi, mountApp } from '../test-utils';

import RouteCard from './route-card.vue';

// Attributes reach the alert element through VAlert's transition; the test-utils transition stub keeps them on itself.
config.global.stubs = { ...config.global.stubs, transition: false };

const ZONE = 'Europe/Ljubljana';
const LJUBLJANA = { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.058509, lon: 14.512924, modes: [], time_zone: ZONE };
const KRANJ = { id: 'ijpp_1122811', name: 'Kranj', lat: 46.238955, lon: 14.348073, modes: [], time_zone: ZONE };

const R1: SavedRoute = { id: 'r1', name: 'Kranj – Ljubljana', from: KRANJ, to: LJUBLJANA };
const R6: SavedRoute = { id: 'r6', name: 'Commute', from: LJUBLJANA, to: KRANJ };

/** 09:00 in Ljubljana. */
const NOW = '2026-11-27T08:00:00Z';

/** HH:MM of `iso` in the device's time zone, as the stale notice shows it. */
function deviceTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await wait(5);
    await flushPromises();
  }
}

/** A direct train departing and arriving at these instants. */
function direct(
  id: string,
  departure: string,
  arrival: string,
  overrides: Partial<Itinerary['legs'][0]> = {},
): Itinerary {
  return itinerary({
    id,
    scheduled_departure: departure,
    scheduled_arrival: arrival,
    transfers: 0,
    legs: [
      leg({
        line: 'LPV 2418',
        trip_id: `trip-${id}`,
        from: legStop('Ljubljana', departure, { platform: '2' }),
        to: legStop('Kranj', arrival),
        ...overrides,
      }),
    ],
  });
}

async function render(props: Record<string, unknown> = {}, slots: Record<string, unknown> = {}) {
  const mounted = await mountApp(RouteCard, {
    props: { route: R6, reversed: false, storedSwap: false, ...props },
    slots,
  });
  await settle();
  return mounted;
}

function name(element: Element | undefined | null): string {
  return element?.getAttribute('aria-label') ?? '';
}

function connectionButtons(wrapper: { element: Element }): HTMLButtonElement[] {
  return [...wrapper.element.querySelectorAll<HTMLButtonElement>('.route-card-connections button.route-connection')];
}

function day(instant: string): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: ZONE }).format(
    new Date(instant),
  );
}

describe('RouteCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => vi.useRealTimers());

  it('is a region named by its heading and shows the name of a named route', async () => {
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();
    const region = wrapper.get('section');
    const heading = wrapper.get('h3');
    expect(heading.text()).toBe('Ljubljana to Kranj');
    expect(region.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(wrapper.get('.route-card-name').text()).toBe('Commute');
  });

  it('shows no extra name for a route with the default name, also reversed', async () => {
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render({ route: R1, reversed: true });
    expect(wrapper.get('h3').text()).toBe('Ljubljana to Kranj');
    expect(wrapper.find('.route-card-name').exists()).toBe(false);
  });

  it('counts down to the expected start of the first connection only in lively mode', async () => {
    const first = direct('a', '2026-11-27T08:01:00Z', '2026-11-27T08:30:00Z');
    mockApi(
      'get',
      '/journeys',
      journeysPage([
        { ...first, expected_departure: '2026-11-27T08:02:10Z' },
        direct('b', '2026-11-27T08:05:00Z', '2026-11-27T08:35:00Z'),
      ]),
    );
    const { wrapper } = await render();
    expect(wrapper.findAll('.route-countdown')).toHaveLength(1);
    expect(wrapper.get('.route-countdown').text()).toContain('Departs in 2 min');
    await vi.advanceTimersByTimeAsync(15000);
    expect(wrapper.get('.route-countdown').text()).toContain('Departs in 1 min');
    usePreferencesStore().setExperience('simple');
    await flushPromises();
    expect(wrapper.find('.route-countdown').exists()).toBe(false);
  });

  it('lists the next three connections from now in the card direction', async () => {
    const requests = mockApi(
      'get',
      '/journeys',
      journeysPage([
        direct('past', '2026-11-27T07:50:00Z', '2026-11-27T08:20:00Z'),
        direct('c', '2026-11-27T09:10:00Z', '2026-11-27T09:40:00Z'),
        direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z'),
        direct('b', '2026-11-27T08:40:00Z', '2026-11-27T09:10:00Z'),
        direct('d', '2026-11-27T09:40:00Z', '2026-11-27T10:10:00Z'),
      ]),
    );
    const { wrapper } = await render();
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      from_stop_id: LJUBLJANA.id,
      to_stop_id: KRANJ.id,
      time: '2026-11-27T09:00:00+01:00',
    });
    expect(wrapper.get('ul').attributes('aria-label')).toBe('Next connections');
    expect(connectionButtons(wrapper).map(name)).toEqual([
      '09:10 – 09:40, No transfers, Platform 2, Train LPV 2418',
      '09:40 – 10:10, No transfers, Platform 2, Train LPV 2418',
      '10:10 – 10:40, No transfers, Platform 2, Train LPV 2418',
    ]);
  });

  it('shows the departure delay, transfers and every ride, without walks', async () => {
    mockApi(
      'get',
      '/journeys',
      journeysPage([
        itinerary({ id: 'late', legs: [leg({ delay_minutes: 3 }), ...itinerary().legs.slice(1)] }),
        direct('on-time', '2026-11-27T09:30:00Z', '2026-11-27T10:00:00Z', {
          delay_minutes: 0,
          from: legStop('Ljubljana', '2026-11-27T09:30:00Z'),
        }),
      ]),
    );
    const { wrapper } = await render();
    const [late, onTime] = connectionButtons(wrapper);
    expect(name(late)).toBe('10:05 – 11:35, 1 transfer, +3 min, Platform 3, Train IC 502, Bus 1');
    expect(late.querySelector('.route-connection-delay')?.classList.contains('text-error')).toBe(true);
    expect(name(onTime)).toBe('10:30 – 11:00, No transfers, On time, Train LPV 2418');
  });

  it('keeps the words of its visible text apart, so the name contains them in the same order', async () => {
    mockApi('get', '/journeys', journeysPage([itinerary()]));
    const { wrapper } = await render();
    const [button] = connectionButtons(wrapper);
    const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    expect(words(button.textContent ?? '')).toEqual(words(name(button)));
  });

  it('dates a departure on another day and an arrival on another day than the departure', async () => {
    vi.setSystemTime(new Date('2026-11-27T22:45:00Z'));
    mockApi(
      'get',
      '/journeys',
      journeysPage([
        direct('tonight', '2026-11-27T22:50:00Z', '2026-11-27T23:20:00Z'),
        direct('tomorrow', '2026-11-28T04:10:00Z', '2026-11-28T04:40:00Z'),
      ]),
    );
    const { wrapper } = await render();
    const [tonight, tomorrow] = connectionButtons(wrapper).map(name);
    expect(tonight.startsWith(`23:50 – ${day('2026-11-27T23:20:00Z')} 00:20, `)).toBe(true);
    expect(tomorrow.startsWith(`${day('2026-11-28T04:10:00Z')} 05:10 – 05:40, `)).toBe(true);
  });

  it('tags a ride of a favourite operator', async () => {
    window.localStorage.setItem('hop.favouriteOperators', JSON.stringify(['1161']));
    mockApi('get', '/journeys', journeysPage([itinerary()]));
    const { wrapper } = await render();
    const button = connectionButtons(wrapper)[0];
    expect(name(button)).toBe('10:05 – 11:35, 1 transfer, Platform 3, Train IC 502, Favourite, Bus 1');
    expect(button.querySelector('.favourite-tag')).not.toBeNull();
  });

  it('opens the journey details of a connection', async () => {
    const connection = direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z');
    mockApi('get', '/journeys', journeysPage([connection]));
    const { wrapper, router } = await render();
    connectionButtons(wrapper)[0].click();
    await settle();
    expect(router.currentRoute.value.name).toBe('journey');
    expect(router.currentRoute.value.query.id).toBe('a');
    expect(useTripDetailsStore().itinerary?.id).toBe('a');
  });

  it('says while it finds connections, when there are none and when they are not available', async () => {
    let release: () => void = () => undefined;
    mockApi(
      'get',
      '/journeys',
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(HttpResponse.json(journeysPage([])) as Response);
        }),
    );
    const { wrapper } = await render();
    expect(wrapper.text()).toContain('Finding connections…');
    release();
    await settle();
    expect(wrapper.text()).toContain('No connections found.');

    mockApi('get', '/journeys', journeysPage([]), { status: 503 });
    const failing = await render({ route: R1 });
    expect(failing.wrapper.text()).toContain('Connections are not available right now.');
    expect(failing.wrapper.get('.route-card-error').attributes('role')).toBe('none');
  });

  it('refreshes every 30 seconds and keeps the connections with a stale notice when refreshing fails', async () => {
    const requests = mockApi(
      'get',
      '/journeys',
      journeysPage([direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z')]),
    );
    const { wrapper } = await render();
    expect(requests).toHaveLength(1);
    mockApi('get', '/journeys', journeysPage([]), { status: 503 });
    for (let step = 0; step < 5; step += 1) {
      vi.advanceTimersByTime(30000);
      await settle();
    }
    expect(connectionButtons(wrapper)).toHaveLength(1);
    expect(wrapper.text()).toContain(`Not updated since ${deviceTime(NOW)}`);
    expect(wrapper.text()).not.toContain('Connections are not available right now.');
  });

  it('announces a changed delay of the first connection once', async () => {
    const first = (delay: number | null) =>
      direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z', {
        delay_minutes: delay,
        from: legStop('Ljubljana', '2026-11-27T08:10:00Z'),
      });
    mockApi('get', '/journeys', journeysPage([first(null)]));
    const { wrapper } = await render();
    mockApi('get', '/journeys', journeysPage([first(4)]));
    vi.advanceTimersByTime(30000);
    await settle();
    vi.advanceTimersByTime(30000);
    await settle();
    expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:10: delay now +4 min.']]);

    mockApi('get', '/journeys', journeysPage([first(-2)]));
    vi.advanceTimersByTime(30000);
    await settle();
    expect(wrapper.emitted('announce')?.at(-1)).toEqual(['Ljubljana to Kranj, 09:10: now 2 min early.']);

    mockApi('get', '/journeys', journeysPage([first(0)]));
    vi.advanceTimersByTime(30000);
    await settle();
    expect(wrapper.emitted('announce')?.at(-1)).toEqual(['Ljubljana to Kranj, 09:10: now on time.']);

    mockApi(
      'get',
      '/journeys',
      journeysPage([direct('b', '2026-11-27T08:20:00Z', '2026-11-27T08:50:00Z', { delay_minutes: 9 })]),
    );
    vi.advanceTimersByTime(30000);
    await settle();
    expect(wrapper.emitted('announce')).toHaveLength(3);
  });

  describe('delay of the connection that was first', () => {
    const A_DEPARTURE = '2026-11-27T08:10:00Z';
    /** Connection `a` at 09:10 with `delay` minutes, departing that much later. */
    const a = (delay: number | null) => {
      const connection = direct('a', A_DEPARTURE, '2026-11-27T08:40:00Z', {
        delay_minutes: delay,
        from: legStop('Ljubljana', A_DEPARTURE),
      });
      const expected = delay === null ? null : new Date(Date.parse(A_DEPARTURE) + delay * 60000).toISOString();
      return { ...connection, expected_departure: expected };
    };
    /** Connection `b` at 09:15 with `delay` minutes. */
    const b = (delay: number | null) =>
      direct('b', '2026-11-27T08:15:00Z', '2026-11-27T08:45:00Z', {
        delay_minutes: delay,
        from: legStop('Ljubljana', '2026-11-27T08:15:00Z'),
      });

    async function refresh(itineraries: Itinerary[], status = 200): Promise<void> {
      mockApi('get', '/journeys', journeysPage(itineraries), { status });
      vi.advanceTimersByTime(30000);
      await settle();
    }

    it('is announced while the connection is listed behind the next one', async () => {
      mockApi('get', '/journeys', journeysPage([a(0), b(null)]));
      const { wrapper } = await render();
      await refresh([a(12), b(null)]);
      expect(connectionButtons(wrapper).map(name)[0]).toMatch(/^09:15/);
      expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:10: delay now +12 min.']]);

      await refresh([a(12), b(null)]);
      expect(wrapper.emitted('announce')).toHaveLength(1);

      await refresh([a(15), b(2)]);
      expect(wrapper.emitted('announce')).toEqual([
        ['Ljubljana to Kranj, 09:10: delay now +12 min.'],
        ['Ljubljana to Kranj, 09:10: delay now +15 min.'],
      ]);
    });

    it('is announced while the connection is in the answer behind the listed ones', async () => {
      /** Connection `id` departing `minutes` after 09:00 on time. */
      const later = (id: string, minutes: number) => {
        const departure = new Date(Date.parse('2026-11-27T08:00:00Z') + minutes * 60000).toISOString();
        return direct(id, departure, '2026-11-27T09:30:00Z', { from: legStop('Ljubljana', departure) });
      };
      mockApi('get', '/journeys', journeysPage([a(0), b(null), later('c', 20), later('d', 25)]));
      const { wrapper } = await render();
      await refresh([b(null), later('c', 20), later('d', 25), a(60)]);
      expect(connectionButtons(wrapper).map((button) => name(button).slice(0, 5))).toEqual(['09:15', '09:20', '09:25']);
      expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:10: delay now +60 min.']]);

      await refresh([b(null), later('c', 20), later('d', 25), a(45)]);
      expect(wrapper.emitted('announce')?.at(-1)).toEqual(['Ljubljana to Kranj, 09:10: delay now +45 min.']);
    });

    it('follows a connection with a leading walk whose start moves with the delay of the ride', async () => {
      const RIDE_DEPARTURE = '2026-11-27T08:20:00Z';
      /** A 10-minute walk to the 09:20 train, delayed by `delay` minutes; the walk starts that much later. */
      const walkFirst = (delay: number) => {
        const walkStart = new Date(Date.parse(RIDE_DEPARTURE) + (delay - 10) * 60000).toISOString();
        const rideStart = new Date(Date.parse(RIDE_DEPARTURE) + delay * 60000).toISOString();
        return itinerary({
          id: 'walk-first',
          scheduled_departure: walkStart,
          expected_departure: walkStart,
          scheduled_arrival: '2026-11-27T08:50:00Z',
          transfers: 0,
          legs: [
            leg({
              mode: 'walk',
              line: null,
              headsign: null,
              operator: null,
              trip_id: null,
              from: legStop('Home', walkStart),
              to: legStop('Ljubljana', rideStart),
              intermediate_stops: [],
              geometry: [],
              distance_m: 800,
            }),
            leg({
              line: 'LPV 2418',
              trip_id: 'trip-walk-first',
              delay_minutes: delay,
              from: legStop('Ljubljana', RIDE_DEPARTURE, { expected: rideStart }),
              to: legStop('Kranj', '2026-11-27T08:50:00Z'),
            }),
          ],
        });
      };
      mockApi('get', '/journeys', journeysPage([walkFirst(0)]));
      const { wrapper } = await render();
      await refresh([walkFirst(5)]);
      await refresh([walkFirst(8)]);
      expect(wrapper.emitted('announce')).toEqual([
        ['Ljubljana to Kranj, 09:20: delay now +5 min.'],
        ['Ljubljana to Kranj, 09:20: delay now +8 min.'],
      ]);
    });

    it('keeps the last known delay over an unknown one', async () => {
      mockApi('get', '/journeys', journeysPage([a(0)]));
      const { wrapper } = await render();
      await refresh([a(5)]);
      await refresh([a(null)]);
      await refresh([a(5)]);
      expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:10: delay now +5 min.']]);
    });

    it('stops when the connection leaves the list and follows the new first one silently', async () => {
      mockApi('get', '/journeys', journeysPage([a(0), b(null)]));
      const { wrapper } = await render();
      await refresh([b(3)]);
      expect(wrapper.emitted('announce')).toBeUndefined();

      await refresh([b(6)]);
      expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:15: delay now +6 min.']]);
    });

    it('stops after an empty answer and starts again without an announcement', async () => {
      mockApi('get', '/journeys', journeysPage([a(0)]));
      const { wrapper } = await render();
      await refresh([]);
      await refresh([a(5)]);
      expect(wrapper.emitted('announce')).toBeUndefined();
    });

    it('keeps the connection over a failed refresh', async () => {
      mockApi('get', '/journeys', journeysPage([a(0), b(null)]));
      const { wrapper } = await render();
      await refresh([], 503);
      await refresh([b(null), a(4)]);
      expect(wrapper.emitted('announce')).toEqual([['Ljubljana to Kranj, 09:10: delay now +4 min.']]);
    });

    it('starts again after a swap of direction', async () => {
      mockApi('get', '/journeys', journeysPage([a(0)]));
      const { wrapper } = await render();
      mockApi('get', '/journeys', journeysPage([a(5)]));
      await wrapper.get('.route-card-swap').trigger('click');
      await settle();
      expect(wrapper.get('h3').text()).toBe('Kranj to Ljubljana');
      expect(wrapper.emitted('announce')).toBeUndefined();

      await refresh([a(7)]);
      expect(wrapper.emitted('announce')).toEqual([['Kranj to Ljubljana, 09:10: delay now +7 min.']]);
    });

    it('starts again when the card is mounted again', async () => {
      mockApi('get', '/journeys', journeysPage([a(0)]));
      const first = await render();
      first.wrapper.unmount();
      mockApi('get', '/journeys', journeysPage([a(5)]));
      const { wrapper } = await render();
      expect(wrapper.emitted('announce')).toBeUndefined();
    });
  });

  it('has no live region of its own, also for the stale notice', async () => {
    mockApi('get', '/journeys', journeysPage([direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z')]));
    const { wrapper } = await render();
    mockApi('get', '/journeys', journeysPage([]), { status: 503 });
    for (let step = 0; step < 5; step += 1) {
      vi.advanceTimersByTime(30000);
      await settle();
    }
    expect(wrapper.text()).toContain(`Not updated since ${deviceTime(NOW)}`);
    expect(wrapper.find('[aria-live]').exists()).toBe(false);
  });

  it('swaps the direction for the page and loads the connections of the other direction', async () => {
    window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 1, routes: [R6] }));
    const requests = mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();
    const swap = wrapper.get('.route-card-swap');
    expect(swap.text()).toBe('Swap direction');
    await swap.trigger('click');
    await settle();
    expect(wrapper.get('h3').text()).toBe('Kranj to Ljubljana');
    expect(requests.at(-1)?.url.searchParams.get('from_stop_id')).toBe(KRANJ.id);
    expect(JSON.parse(window.localStorage.getItem(ROUTES_KEY)!).routes[0].from.id).toBe(LJUBLJANA.id);
  });

  it('stores the swap when told to', async () => {
    window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 1, routes: [R1] }));
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render({ route: R1, storedSwap: true });
    await wrapper.get('.route-card-swap').trigger('click');
    await settle();
    const route = JSON.parse(window.localStorage.getItem(ROUTES_KEY)!).routes[0];
    expect([route.from.id, route.to.id, route.name]).toEqual([LJUBLJANA.id, KRANJ.id, 'Ljubljana – Kranj']);
  });

  it('disables the swap for routes of a newer version', async () => {
    window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 2, routes: [R6] }));
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();
    expect(wrapper.get('.route-card-swap').attributes('disabled')).toBeDefined();
  });

  it('hands its "from" stop to the missed slot', async () => {
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render(
      { route: R1, reversed: true },
      { missed: ({ stop }: { stop: { name: string } }) => h('p', { class: 'missed-slot' }, stop.name) },
    );
    expect(wrapper.get('.missed-slot').text()).toBe('Ljubljana');
  });

  describe('"Get moving" bell', () => {
    function bells(wrapper: { element: Element }): HTMLButtonElement[] {
      return [...wrapper.element.querySelectorAll<HTMLButtonElement>('.route-card-connections .reminder-bell button')];
    }

    function seedReminder(tripId: string, scheduledDeparture: string, routeId = R6.id): void {
      window.localStorage.setItem(
        REMINDERS_KEY,
        JSON.stringify({
          version: 1,
          reminders: [
            {
              id: 'reminder-1',
              source: { kind: 'route', routeId },
              tripId,
              mode: 'rail',
              line: 'LPV 2418',
              boarding: { id: 'id:Ljubljana', name: 'Ljubljana', lat: 46, lon: 14.5, timeZone: ZONE },
              scheduledDeparture,
              minutesBefore: 3,
              reservePercent: 20,
              useLocation: false,
              loudAlarm: false,
              sound: 'chime',
              notifiedAt: null,
            },
          ],
        }),
      );
    }

    const PAGE = [
      direct('a', '2026-11-27T08:10:00Z', '2026-11-27T08:40:00Z'),
      direct('b', '2026-11-27T08:40:00Z', '2026-11-27T09:10:00Z'),
      direct('c', '2026-11-27T09:10:00Z', '2026-11-27T09:40:00Z'),
    ];

    it('follows the first connection button in the same list item', async () => {
      mockApi('get', '/journeys', journeysPage(PAGE));
      const { wrapper } = await render();
      const found = bells(wrapper);
      expect(found).toHaveLength(1);
      expect(found[0].getAttribute('aria-label')).toBe(
        'Get moving reminder for Train LPV 2418 from Ljubljana at 09:10',
      );
      const item = found[0].closest('li')!;
      expect(item.querySelector('button.route-connection')).toBe(connectionButtons(wrapper)[0]);
      const buttons = [...item.querySelectorAll('button')];
      expect(buttons.indexOf(found[0])).toBeGreaterThan(buttons.indexOf(connectionButtons(wrapper)[0]));
    });

    it('is shown on a later connection that has a reminder', async () => {
      seedReminder('trip-b', '2026-11-27T09:40:00+01:00');
      mockApi('get', '/journeys', journeysPage(PAGE));
      const { wrapper } = await render();
      const found = bells(wrapper);
      expect(found).toHaveLength(2);
      expect(found[1].closest('li')).toBe(connectionButtons(wrapper)[1].closest('li'));
      expect(found[1].getAttribute('aria-describedby')).toBeTruthy();
      expect(found[0].hasAttribute('aria-describedby')).toBe(false);
    });

    it('has no reminder for the other direction or another route', async () => {
      seedReminder('trip-a', '2026-11-27T09:10:00+01:00', R1.id);
      mockApi('get', '/journeys', journeysPage(PAGE));
      const { wrapper } = await render();
      expect(bells(wrapper)[0].hasAttribute('aria-describedby')).toBe(false);
    });

    it('is not shown while there are no connections', async () => {
      mockApi('get', '/journeys', journeysPage([]));
      const { wrapper } = await render();
      expect(wrapper.text()).toContain('No connections found.');
      expect(wrapper.find('.reminder-bell').exists()).toBe(false);
    });

    it('is not shown when the connections are not available', async () => {
      mockApi('get', '/journeys', journeysPage([]), { status: 503 });
      const { wrapper } = await render();
      expect(wrapper.text()).toContain('Connections are not available right now.');
      expect(wrapper.find('.reminder-bell').exists()).toBe(false);
    });

    it('is not disabled for routes of a newer version', async () => {
      window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 2, routes: [R6] }));
      mockApi('get', '/journeys', journeysPage(PAGE));
      const { wrapper } = await render();
      expect(bells(wrapper)[0].disabled).toBe(false);
    });
  });
});
