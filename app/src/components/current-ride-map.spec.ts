import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { Trip } from '../api/hop-api';
import { useActiveJourneyLive } from '../composables/active-journey';
import { REFRESH_INTERVAL_MS } from '../composables/use-refresh-scheduler';
import type { CurrentState } from '../journeys/model';
import { journey, legStop, ride, status, stay } from '../journeys/test-data';
import type { RideLeg } from '../journeys/types';
import { trip } from '../test-journeys';
import { apiError, flushPromises, maplibreFake, mockApi, mountApp } from '../test-utils';

import CurrentRideMap from './current-ride-map.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

/** The device position watch the map starts: its callback and how often it was stopped. */
const positionWatch = vi.hoisted(() => ({
  onPosition: null as ((coords: { lat: number; lon: number }) => void) | null,
  stopped: 0,
}));
vi.mock('../composables/use-geolocation', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  watchPosition: (onPosition: (coords: { lat: number; lon: number }) => void) => {
    positionWatch.onPosition = onPosition;
    return () => (positionWatch.stopped += 1);
  },
}));

/** Hours and minutes of `iso` in the device time zone, as the time of the last update is shown. */
function deviceTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** The ride Ljubljana – Jesenice of the test trip `trip-1`. */
const RIDE: RideLeg = ride('r1', 'ljubljana', 'lesce', '2026-11-27T10:00:00+01:00', '2026-11-27T10:58:00+01:00', {
  tripId: 'trip-1',
  from: legStop('ljubljana', { id: 's1', platform: '3' }),
  to: legStop('lesce', { id: 's4', name: 'Jesenice' }),
});

const JOURNEY = journey([stay('ljubljana'), stay('lesce')]);

function rideState(underWay: boolean): CurrentState {
  return {
    current: {
      kind: 'ride',
      sectionId: JOURNEY.sections[0].id,
      ride: RIDE,
      departure: Date.parse(RIDE.scheduledDeparture),
      arrival: Date.parse(RIDE.scheduledArrival),
      underWay,
    },
    arrived: null,
    done: false,
  };
}

/** The test trip with the stops at `passed` passed; `changes` are applied to the stops by index. */
function tripWith(passed: number[], changes: Record<number, Partial<Trip['stops'][number]>> = {}): Trip {
  const base = trip();
  return {
    ...base,
    stops: base.stops.map((stop, index) => ({ ...stop, passed: passed.includes(index), ...changes[index] })),
  };
}

/** The live status of RIDE: departure delay 4 min from platform 5, arrival delay 6 min. */
function liveStatus() {
  const answer = status(RIDE);
  return {
    ...answer,
    boarding: {
      ...answer.boarding,
      expected_departure: '2026-11-27T10:04:00+01:00',
      delay_minutes: 4,
      platform: '5',
    },
    exit: { ...answer.exit, expected_arrival: '2026-11-27T11:04:00+01:00', delay_minutes: 6 },
  };
}

/** The live status of RIDE answered at 10:00 and failed since; the clock at 10:05. */
function failedStatus(): void {
  const live = useActiveJourneyLive();
  live.now = Date.parse('2026-11-27T10:05:00+01:00');
  live.setStatuses({ r1: liveStatus() }, { r1: Date.parse('2026-11-27T10:00:00+01:00') }, new Set(['r1']));
}

async function render(
  options: {
    state?: CurrentState;
    position?: { lat: number; lon: number } | null;
    answer?: Trip;
    failTrip?: boolean;
  } = {},
) {
  if (options.failTrip) mockApi('get', '/trips/:id', apiError('hop.anything'), { status: 500 });
  else mockApi('get', '/trips/:id', options.answer ?? tripWith([]));
  const mounted = await mountApp(CurrentRideMap, {
    props: { journey: JOURNEY, state: options.state ?? rideState(false), position: options.position ?? null },
  });
  await flushPromises();
  return mounted;
}

afterEach(() => vi.restoreAllMocks());

describe('CurrentRideMap', () => {
  it('renders nothing while the current part of the journey is not a ride', async () => {
    const requests = mockApi('get', '/trips/:id', trip());
    const { wrapper } = await mountApp(CurrentRideMap, {
      props: { journey: JOURNEY, state: { current: null, arrived: null, done: true }, position: null },
    });
    await flushPromises();

    expect(wrapper.find('section').exists()).toBe(false);
    expect(requests).toHaveLength(0);
  });

  it('is a region named by its heading "Your ride"', async () => {
    const { wrapper } = await render();

    const region = wrapper.get('section');
    const heading = wrapper.get('h2');
    expect(heading.text()).toBe('Your ride');
    expect(region.attributes('aria-labelledby')).toBe(heading.attributes('id'));
  });

  it('says where to board, with the time and the platform, before departure', async () => {
    const { wrapper } = await render({ answer: tripWith([], { 0: { delay_minutes: 3 } }) });

    expect(wrapper.get('[data-next-stop]').text()).toBe('Board at Ljubljana');
    const details = wrapper.get('.current-ride-map__details').text();
    expect(details).toContain('10:00');
    expect(details).toContain('+3 min');
    expect(details).toContain('Platform 3');
    expect(wrapper.get('[data-exit-stop]').text()).toBe('Get off at Jesenice 10:58');
  });

  it('names the next stop with its expected time and delay once under way', async () => {
    const { wrapper } = await render({
      state: rideState(true),
      answer: tripWith([0], {
        1: { expected_arrival: '2026-11-27T10:27:00+01:00', delay_minutes: 2, platform: '1' },
        3: { expected_arrival: '2026-11-27T11:01:00+01:00' },
      }),
    });

    expect(wrapper.get('[data-next-stop]').text()).toBe('Next stop: Kranj');
    const details = wrapper.get('.current-ride-map__details').text();
    expect(details).toContain('10:27');
    expect(details).toContain('+2 min');
    expect(details).toContain('Platform 1');
    expect(wrapper.get('[data-exit-stop]').text()).toBe('Get off at Jesenice 11:01');
  });

  it('skips a cancelled stop as the next stop', async () => {
    const { wrapper } = await render({ state: rideState(true), answer: tripWith([0], { 1: { cancelled: true } }) });

    expect(wrapper.get('[data-next-stop]').text()).toBe('Next stop: Lesce-Bled');
  });

  it('announces the next stop in a polite live region when it changes', async () => {
    const { wrapper } = await render({ state: rideState(true), answer: tripWith([0]) });
    // The app's pinia, created by mountApp.
    const live = useActiveJourneyLive();

    const region = wrapper.get('[data-next-stop]').element.parentElement!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');

    mockApi('get', '/trips/:id', tripWith([0, 1]));
    live.now += REFRESH_INTERVAL_MS;
    await nextTick();
    await flushPromises();
    expect(region.textContent?.trim()).toBe('Next stop: Lesce-Bled');
  });

  it('lists the stops still ahead to the exit as the text version of the map', async () => {
    const { wrapper } = await render({ state: rideState(true), answer: tripWith([0, 1], { 2: { cancelled: true } }) });

    const list = wrapper.get('ol');
    const heading = wrapper.get(`#${list.attributes('aria-labelledby')}`);
    expect(heading.text()).toBe('Stops to Jesenice');
    const items = list.findAll('li');
    expect(items.map((item) => item.get('.current-ride-map__stop-name').text())).toEqual(['Lesce-Bled', 'Jesenice']);
    expect(items[0].text()).toContain('10:45');
    expect(items[0].text()).toContain('Stop cancelled');
    expect(items[1].text()).toContain('Get off here');
  });

  it('separates the words of the details and the stops in the text a screen reader reads', async () => {
    const { wrapper } = await render({ answer: tripWith([], { 0: { delay_minutes: 3 } }) });
    const spoken = (selector: string) => wrapper.get(selector).element.textContent?.replace(/\s+/g, ' ').trim();

    expect(spoken('.current-ride-map__details')).toMatch(/^10:00 \+3 min Platform 3$/);
    expect(spoken('ol li')).toMatch(/^Ljubljana 10:00 \+3 min Platform 3 Get on here$/);
  });

  it('lists the boarding stop before departure', async () => {
    const { wrapper } = await render();

    const items = wrapper.get('ol').findAll('li');
    expect(items).toHaveLength(4);
    expect(items[0].text()).toContain('Ljubljana');
    expect(items[0].text()).toContain('Get on here');
  });

  it('draws the ride from the last stop passed to the exit', async () => {
    await render({ state: rideState(true), answer: tripWith([0, 1]) });

    const map = maplibreFake.maps[0];
    const line = map.getSource('current-ride-line')!.data as { features: { geometry: { coordinates: number[][] } }[] };
    expect(line.features[0].geometry.coordinates).toEqual([
      [14.36, 46.24],
      [14.2, 46.3],
      [14.17, 46.36],
      [14.05, 46.43],
    ]);
    const stops = map.getSource('current-ride-stops')!.data as { features: unknown[] };
    expect(stops.features).toHaveLength(1);
    const markers = maplibreFake.markers.filter((marker) => marker.map === map);
    expect(markers.map((marker) => marker.lngLat)).toEqual([
      [14.36, 46.24],
      [14.05, 46.43],
    ]);
    expect(map.fits).toHaveLength(1);
  });

  it('shows the device position as a dot', async () => {
    await render({ state: rideState(true), answer: tripWith([0]), position: { lat: 46.1, lon: 14.4 } });

    const position = maplibreFake.markers.find((marker) =>
      marker.options.element?.classList.contains('current-ride-map-marker--position'),
    );
    expect(position?.lngLat).toEqual([14.4, 46.1]);
    expect(position?.options.element?.getAttribute('aria-hidden')).toBe('true');
  });

  it('moves the device position dot as the device moves, and stops following it when gone', async () => {
    positionWatch.stopped = 0;
    const { wrapper } = await render({
      state: rideState(true),
      answer: tripWith([0]),
      position: { lat: 46.1, lon: 14.4 },
    });
    const dot = () =>
      maplibreFake.markers.find((marker) =>
        marker.options.element?.classList.contains('current-ride-map-marker--position'),
      );

    positionWatch.onPosition!({ lat: 46.3, lon: 14.2 });
    await nextTick();
    expect(dot()?.lngLat).toEqual([14.2, 46.3]);

    wrapper.unmount();
    expect(positionWatch.stopped).toBe(1);
  });

  it('shows the journey ride before the trip has loaded', async () => {
    mockApi('get', '/trips/:id', () => new Promise(() => undefined));
    const { wrapper } = await mountApp(CurrentRideMap, {
      props: { journey: JOURNEY, state: rideState(false), position: null },
    });

    expect(wrapper.get('[data-next-stop]').text()).toBe('Board at Ljubljana');
    expect(wrapper.get('[data-exit-stop]').text()).toBe('Get off at Jesenice 10:58');
    expect(wrapper.find('ol').exists()).toBe(false);
  });
  it('shows the live status, its age and staleness while the trip has not loaded', async () => {
    mockApi('get', '/trips/:id', apiError('hop.anything'), { status: 500 });
    const { wrapper } = await mountApp(CurrentRideMap, {
      props: { journey: JOURNEY, state: rideState(false), position: null },
    });
    failedStatus();
    await flushPromises();

    const details = wrapper.get('.current-ride-map__details').text();
    expect(details).toContain('10:04');
    expect(details).toContain('+4 min');
    expect(details).toContain('Platform 5');
    expect(wrapper.text()).toContain(`Last updated ${deviceTime('2026-11-27T10:00:00+01:00')}`);
    expect(wrapper.text()).toContain(`Not updated since ${deviceTime('2026-11-27T10:00:00+01:00')}`);
  });

  it('shows the live exit time and delay on board while the trip has not loaded', async () => {
    mockApi('get', '/trips/:id', apiError('hop.anything'), { status: 500 });
    const { wrapper } = await mountApp(CurrentRideMap, {
      props: { journey: JOURNEY, state: rideState(true), position: null },
    });
    failedStatus();
    await flushPromises();

    expect(wrapper.get('[data-exit-stop]').text()).toBe('Get off at Jesenice 11:04 +6 min');
  });

  it('says the stops are not available when the trip fails to load', async () => {
    const { wrapper } = await render({ failTrip: true });

    expect(wrapper.text()).toContain('The stops of this ride are not available right now.');
  });

  it('shows when the trip was last loaded once a later load fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-11-27T10:00:00+01:00'));
    const { wrapper } = await render({ state: rideState(true), answer: tripWith([0]) });
    vi.useRealTimers();
    const live = useActiveJourneyLive();

    mockApi('get', '/trips/:id', apiError('hop.anything'), { status: 500 });
    live.now += REFRESH_INTERVAL_MS;
    await nextTick();
    await flushPromises();
    expect(wrapper.text()).toContain(`Last updated ${deviceTime('2026-11-27T10:00:00+01:00')}`);
    expect(wrapper.find('ol').exists()).toBe(true);
  });
});
