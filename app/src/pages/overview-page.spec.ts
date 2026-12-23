import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Departure } from '../api/hop-api';
import ActiveJourney from '../components/active-journey.vue';
import CurrentRideMap from '../components/current-ride-map.vue';
import NearbyStopLinks from '../components/nearby-stop-links.vue';
import NextJourneyCard from '../components/next-journey-card.vue';
import QuickStart from '../components/quick-start.vue';
import RouteCards from '../components/route-cards.vue';
import { CARD_POSITION_WAIT_MS } from '../composables/route-cards';
import { connection, journey, ride, stay } from '../journeys/test-data';
import type { Journey } from '../journeys/types';
import { seedJourneys } from '../test-journey-planner';
import { journeysPage } from '../test-journeys';
import { flushPromises, mockApi, mockGeolocation, mountApp, TEXT_INPUT } from '../test-utils';

import OverviewPage from './overview-page.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

const HERE = { lat: 46.0569, lon: 14.5058 };
const LJUBLJANA = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: ['rail'] };
const KRANJ = { id: 'si:4', name: 'Kranj', lat: 46.24, lon: 14.35, modes: ['rail'] };

function departure(overrides: Partial<Departure> = {}): Departure {
  return {
    trip_id: 'trip-1',
    stop_id: 'si:1',
    stop_name: 'Ljubljana',
    time_zone: 'Europe/Ljubljana',
    mode: 'rail',
    line: 'IC 502',
    headsign: 'Koper',
    operator: null,
    scheduled_departure: '2026-11-27T10:05:00+01:00',
    expected_departure: null,
    delay_minutes: 2,
    delay_source: 'official',
    platform: '3',
    next_stops: [],
    cancelled: false,
    ...overrides,
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Lets the mocked network and the component finish what they started. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await wait(5);
    await flushPromises();
  }
}

function seedRoute(): void {
  window.localStorage.setItem(
    'hop.routes',
    JSON.stringify({ version: 1, routes: [{ id: 'r1', name: 'Kranj – Ljubljana', from: KRANJ, to: LJUBLJANA }] }),
  );
}

/** Ljubljana → Kranj → Lesce-Bled with a ride per section; `active` makes it the active journey. */
function savedJourney(): Journey {
  const a = ride('a', 'ljubljana', 'kranj', '08:05', '08:35');
  const b = ride('b', 'kranj', 'lesce', '09:45', '10:05');
  return journey([stay('ljubljana'), stay('kranj'), stay('lesce')], [connection(a), connection(b)]);
}

async function render() {
  const mounted = await mountApp(OverviewPage);
  await settle();
  return mounted;
}

describe('OverviewPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    mockApi('get', '/journeys', journeysPage([]));
    mockApi('get', '/departures', []);
    mockApi('get', '/stops/nearby', []);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has the heading "Overview" and links to the data sources', async () => {
    mockGeolocation(HERE);
    const { wrapper } = await render();

    expect(wrapper.get('h1').text()).toBe('Overview');
    const links = wrapper.get('.data-attribution').findAll('a');
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Data sources and attributions', '/about'],
    ]);
  });

  it('shows the next departure at the nearest stop on the first lively overview', async () => {
    vi.setSystemTime(new Date('2026-11-27T10:01:00+01:00'));
    mockGeolocation(HERE);
    mockApi('get', '/stops/nearby', [
      { ...KRANJ, distance_m: 300 },
      { ...LJUBLJANA, distance_m: 40 },
    ]);
    const requests = mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();
    await vi.waitFor(() => expect(wrapper.find('a.next-departure').exists()).toBe(true));
    expect(requests[0].url.searchParams.getAll('stop_id')).toEqual([LJUBLJANA.id]);
    const preview = wrapper.get('a.next-departure');
    expect(preview.attributes('href')).toContain('return=overview');
    expect(preview.text()).toContain('Ljubljana');
    expect(preview.text()).toContain('Koper');
    expect(preview.text()).toContain('Departs in 4 min');
    expect(wrapper.find('[role="table"]').exists()).toBe(false);

    // Failed refreshes keep the link, and with it the focus, until its data are two minutes old.
    mockApi('get', '/departures', { detail: 'down' }, { status: 503 });
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(wrapper.get('a.next-departure').element).toBe(preview.element);
    await vi.advanceTimersByTimeAsync(90_000);
    await settle();
    expect(wrapper.find('a.next-departure').exists()).toBe(false);
  });

  it('shows the quick start in place of the nearby stops to a rider without routes and journeys', async () => {
    mockGeolocation('denied');
    const { wrapper } = await render();

    const quickStart = wrapper.findComponent(QuickStart);
    expect(quickStart.exists()).toBe(true);
    expect(quickStart.props()).toEqual({ position: null, located: true, locationFailure: 'denied' });
    expect(wrapper.findComponent(NearbyStopLinks).exists()).toBe(false);
    expect(wrapper.findComponent(NextJourneyCard).exists()).toBe(true);
    expect(wrapper.findComponent(CurrentRideMap).exists()).toBe(false);
  });

  it('reads the location again when the quick start asks for it', async () => {
    mockGeolocation('denied');
    const { wrapper } = await render();

    const geolocation = mockGeolocation(HERE);
    wrapper.findComponent(QuickStart).vm.$emit('locate');
    await settle();

    expect(geolocation.requests).toHaveLength(1);
    expect(wrapper.findComponent(QuickStart).props()).toEqual({
      position: { lat: HERE.lat, lon: HERE.lon },
      located: true,
      locationFailure: null,
    });
  });

  it('shows the nearby stops with the position once the rider has a saved route', async () => {
    seedRoute();
    mockGeolocation(HERE);
    const { wrapper } = await render();

    expect(wrapper.findComponent(QuickStart).exists()).toBe(false);
    expect(wrapper.findComponent(NearbyStopLinks).props()).toMatchObject({
      position: { lat: HERE.lat, lon: HERE.lon },
      located: true,
      locationFailure: null,
    });
  });

  it('says why there is no position in place of the nearby stops once the rider has a saved route', async () => {
    seedRoute();
    mockGeolocation('denied');
    const { wrapper } = await render();

    expect(wrapper.findComponent(QuickStart).exists()).toBe(false);
    const nearby = wrapper.get('section.nearby-stop-links');
    expect(nearby.get('h2').text()).toBe('Nearby stops');
    expect(nearby.text()).toContain(
      'Location access is turned off for this page. Find a stop by name, or allow location in the browser settings.',
    );
    expect(nearby.find('button').exists()).toBe(false);
  });

  it('reads the location again from the nearby stops when the device found no position', async () => {
    seedRoute();
    mockGeolocation('unavailable');
    mockApi('get', '/stops/nearby', [{ ...LJUBLJANA, distance_m: 40 }]);
    const { wrapper } = await render();

    const nearby = () => wrapper.get('section.nearby-stop-links');
    expect(nearby().text()).toContain('The device could not find your location. Find a stop by name.');
    const geolocation = mockGeolocation(HERE);
    await nearby().get('button').trigger('click');
    await settle();

    expect(geolocation.requests).toHaveLength(1);
    expect(nearby().text()).not.toContain('The device could not find your location.');
    const links = nearby().findAll('li a');
    expect(links.map((link) => link.text())).toEqual(['Ljubljana, Train, 40 m']);
  });

  it('shows the nearby stops once the rider has a saved journey', async () => {
    seedJourneys([savedJourney()]);
    mockGeolocation(HERE);
    const { wrapper } = await render();

    expect(wrapper.findComponent(QuickStart).exists()).toBe(false);
    expect(wrapper.findComponent(NearbyStopLinks).exists()).toBe(true);
    expect(wrapper.findComponent(ActiveJourney).exists()).toBe(false);
    expect(wrapper.findComponent(RouteCards).exists()).toBe(true);
  });

  it('shows the ride map and the active journey in place of the route cards while a journey is active', async () => {
    seedRoute();
    seedJourneys([savedJourney()], { activeJourneyId: 'j1' });
    mockApi('get', '/trips/:id/status', { detail: 'Unavailable.' }, { status: 503 });
    mockGeolocation(HERE);
    const { wrapper } = await render();

    const map = wrapper.findComponent(CurrentRideMap);
    expect(map.exists()).toBe(true);
    expect(map.props('journey')).toMatchObject({ id: 'j1' });
    expect(map.props('position')).toEqual({ lat: HERE.lat, lon: HERE.lon });
    expect(wrapper.findComponent(ActiveJourney).props('rideFactsOnMap')).toBe(true);
    expect(wrapper.findComponent(RouteCards).exists()).toBe(false);
    expect(wrapper.find('section.route-cards').exists()).toBe(false);
    const headings = wrapper.findAll('h1, h2, h3').map((heading) => heading.element.tagName);
    expect(headings.slice(0, 3)).toEqual(['H1', 'H2', 'H3']);
    expect(wrapper.get('[data-current-ride-heading]').element.tagName).toBe('H3');
    const order = [CurrentRideMap, ActiveJourney, NextJourneyCard, NearbyStopLinks].map(
      (component) => wrapper.findComponent(component).element as Element,
    );
    for (let index = 1; index < order.length; index += 1) {
      expect(order[index - 1].compareDocumentPosition(order[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('shows the route cards with the position read once', async () => {
    seedRoute();
    const geolocation = mockGeolocation(HERE);
    const journeys = mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();

    expect(geolocation.requests).toHaveLength(1);
    const section = wrapper.get('section.route-cards');
    expect(section.get('h2').text()).toBe('My routes');
    expect(section.get('h3').text()).toBe('Ljubljana to Kranj');
    expect(journeys[0].url.searchParams.get('from_stop_id')).toBe('si:1');
  });

  it('shows the route cards without a position while the device does not answer in time', async () => {
    seedRoute();
    const realSetTimeout = globalThis.setTimeout;
    let positionWait: (() => void) | undefined;
    const timeouts = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      handler: () => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms !== CARD_POSITION_WAIT_MS) return realSetTimeout(handler, ms, ...args);
      positionWait = handler;
      return 0;
    }) as typeof setTimeout);
    try {
      const geolocation = mockGeolocation('pending');
      const { wrapper } = await render();

      const section = () => wrapper.get('section.route-cards');
      expect(section().text()).toContain('Choosing your route cards by your location…');
      expect(section().findAll('h3')).toHaveLength(0);

      positionWait!();
      await settle();
      expect(section().text()).not.toContain('Choosing your route cards by your location…');
      expect(section().get('h3').text()).toBe('Kranj to Ljubljana');

      geolocation.resolve(HERE);
      await settle();
      expect(section().get('h3').text()).toBe('Ljubljana to Kranj');
    } finally {
      timeouts.mockRestore();
    }
  });

  it('searches "Did I miss it?" from a route card at the card\'s start stop', async () => {
    seedRoute();
    mockGeolocation(HERE);
    const searches = mockApi('get', '/departures', [departure()]);
    const boarding = {
      id: 'si:1',
      name: 'Ljubljana',
      lat: LJUBLJANA.lat,
      lon: LJUBLJANA.lon,
      scheduled_arrival: null,
      expected_arrival: null,
      scheduled_departure: '2026-11-27T10:05:00+01:00',
      expected_departure: null,
      time_zone: 'Europe/Ljubljana',
      delay_minutes: 2,
      delay_source: 'official',
      platform: '3',
      cancelled: false,
      passed: false,
    };
    const statuses = mockApi('get', '/trips/:id/status', {
      trip_id: 'trip-1',
      state: 'upcoming',
      cancelled: false,
      real_time: true,
      ticket_url: null,
      boarding,
      exit: { ...boarding, id: 'si:9', name: 'Koper', scheduled_departure: null },
    });
    const { wrapper } = await render();

    const card = wrapper.get('section.route-card');
    const missed = card.findAll('button').find((candidate) => candidate.text() === 'Did I miss it?');
    expect(missed).toBeDefined();
    await missed!.trigger('click');
    await settle();
    const input = document.body.querySelector<HTMLInputElement>(`.v-overlay--active ${TEXT_INPUT}`);
    input!.value = 'IC 502';
    input!.dispatchEvent(new Event('input'));
    await settle();
    [...document.body.querySelectorAll<HTMLButtonElement>('.v-overlay--active button')]
      .find((candidate) => candidate.textContent?.trim() === 'Search')!
      .click();
    await settle();

    const search = searches.find((request) => request.url.searchParams.get('include_cancelled') === 'true');
    expect(search?.url.searchParams.getAll('stop_id')).toEqual(['si:1']);
    expect(search?.url.searchParams.get('line')).toBe('IC 502');
    expect(statuses.at(-1)?.url.searchParams.get('from_stop_id')).toBe('si:1');
    expect(card.find('.missed-panel h4').text()).toBe('Did I miss it?');
  });
});
