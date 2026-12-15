import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

import { nearbyStops, type NearbyStop } from '../api/hop-api';
import { flushPromises, mountApp } from '../test-utils';

import NearbyStopLinks from './nearby-stop-links.vue';

vi.mock('../api/hop-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/hop-api')>()),
  nearbyStops: vi.fn(),
}));

const fetchNearby = vi.mocked(nearbyStops);

const Blank = defineComponent({ render: () => null });
const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Blank },
  { path: '/departures', name: 'departures', component: Blank },
];

const POSITION = { lat: 46.0584, lon: 14.5127 };

function nearby(id: string, name: string, distance: number, modes: NearbyStop['modes'] = []): NearbyStop {
  return { id, name, lat: 46.05, lon: 14.51, modes, distance_m: distance, direction: null };
}

const AROUND: NearbyStop[] = [
  nearby('si:3', 'Kolodvor', 144.4, ['bus']),
  nearby('si:1', 'Ljubljana', 21, ['rail', 'bus']),
  nearby('si:5', 'Navje', 292),
  nearby('si:6', 'Bavarski dvor', 640, ['bus']),
  nearby('si:7', 'Tivoli', 980, ['rail']),
  nearby('si:8', 'Šentpeter', 999, ['bus']),
];

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** How the nearby stops are answered: at once, in the next macrotask, after animations, or with an error. */
const TIMINGS: [string, (stops: NearbyStop[]) => Promise<NearbyStop[]>][] = [
  ['at once', (stops) => Promise.resolve(stops)],
  ['in the next macrotask', (stops) => wait(0).then(() => stops)],
  ['after a delay', (stops) => wait(400).then(() => stops)],
];

async function render(props: Record<string, unknown>) {
  const { wrapper, router } = await mountApp(NearbyStopLinks, { props, routes: ROUTES });
  return { wrapper, router };
}

type Wrapper = Awaited<ReturnType<typeof render>>['wrapper'];

function stopLinks(wrapper: Wrapper) {
  return wrapper.findAll('li a');
}

async function settle(ms = 0): Promise<void> {
  if (ms) await wait(ms);
  await flushPromises();
}

describe('NearbyStopLinks', () => {
  beforeEach(() => {
    fetchNearby.mockReset();
  });

  it.each(TIMINGS)(
    'lists the five nearest stops within 1 km as links to their departures (answer %s)',
    async (_, answer) => {
      fetchNearby.mockImplementation(() => answer(AROUND));
      const { wrapper, router } = await render({ position: POSITION, located: true });
      await settle(450);

      expect(fetchNearby.mock.calls).toEqual([[POSITION.lat, POSITION.lon, 1000]]);
      const region = wrapper.get('section');
      const heading = wrapper.get('h2');
      expect(heading.text()).toBe('Nearby stops');
      expect(region.attributes('aria-labelledby')).toBe(heading.attributes('id'));
      const links = stopLinks(wrapper);
      expect(links.every((link) => link.attributes('aria-label') === undefined)).toBe(true);
      expect(links.map((link) => link.text())).toEqual([
        'Ljubljana, Train and Bus, 21 m',
        'Kolodvor, Bus, 144 m',
        'Navje, 292 m',
        'Bavarski dvor, Bus, 640 m',
        'Tivoli, Train, 980 m',
      ]);
      expect(links.map((link) => link.attributes('href'))).toEqual(
        ['si:1', 'si:3', 'si:5', 'si:6', 'si:7'].map(
          (stop) => router.resolve({ name: 'departures', query: { stop } }).href,
        ),
      );
      const all = wrapper.get('.nearby-stop-links-all');
      expect(all.text()).toBe('All departures');
      expect(all.attributes('href')).toBe('/departures');
      expect(wrapper.text()).not.toContain('Finding stops near you…');
    },
  );

  it('shows mode icons hidden from screen readers, the modes as hidden text, and the distance', async () => {
    fetchNearby.mockResolvedValue(AROUND);
    const { wrapper } = await render({ position: POSITION, located: true });
    await settle();

    const first = stopLinks(wrapper)[0];
    const icons = first.findAll('.v-icon');
    expect(icons.map((icon) => icon.classes().find((name) => name.startsWith('mdi-')))).toEqual([
      'mdi-train',
      'mdi-bus',
    ]);
    expect(icons.every((icon) => icon.attributes('aria-hidden') === 'true')).toBe(true);
    expect(first.get('.nearby-stop-link-name > span:first-child').text()).toBe('Ljubljana');
    expect(first.get('.visually-hidden').text()).toBe(', Train and Bus,');
    expect(first.get('.nearby-stop-link-distance').text()).toBe('21 m');
    // A stop without modes shows the generic transit icon.
    const navje = stopLinks(wrapper)[2];
    expect(navje.findAll('.v-icon').map((icon) => icon.classes().find((name) => name.startsWith('mdi-')))).toEqual([
      'mdi-transit-connection-variant',
    ]);
  });

  it('searches 5 km when no stop is within 1 km and names distances in km', async () => {
    fetchNearby.mockImplementation((_lat, _lon, radius) =>
      Promise.resolve(radius === 1000 ? [] : [nearby('si:9', 'Vič', 2345, ['bus'])]),
    );
    const { wrapper } = await render({ position: POSITION, located: true });
    await settle();

    expect(fetchNearby.mock.calls.map((call) => call[2])).toEqual([1000, 5000]);
    expect(stopLinks(wrapper).map((link) => link.text())).toEqual(['Vič, Bus, 2.3 km']);
  });

  it('says that no stop is within 5 km and still offers all departures', async () => {
    fetchNearby.mockResolvedValue([]);
    const { wrapper } = await render({ position: POSITION, located: true });
    await settle();

    expect(wrapper.text()).toContain('No stops within 5 km.');
    expect(stopLinks(wrapper)).toHaveLength(0);
    expect(wrapper.find('ul').exists()).toBe(false);
    expect(wrapper.get('.nearby-stop-links-all').text()).toBe('All departures');
  });

  it('says that the stops are not available when the search fails', async () => {
    fetchNearby.mockRejectedValue(new Error('down'));
    const { wrapper } = await render({ position: POSITION, located: true });
    await settle();

    expect(wrapper.text()).toContain('Stops near you are not available right now.');
    expect(stopLinks(wrapper)).toHaveLength(0);
    expect(wrapper.get('.nearby-stop-links-all').attributes('href')).toBe('/departures');
  });

  it('says that stops are being found while the location is read, without searching', async () => {
    const { wrapper } = await render({ position: null, located: false });

    expect(wrapper.get('h2').text()).toBe('Nearby stops');
    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(fetchNearby).not.toHaveBeenCalled();
  });

  it.each(TIMINGS)('says that stops are being found until the answer arrives (answer %s)', async (_, answer) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fetchNearby.mockImplementation(() => gate.then(() => answer(AROUND)));
    const { wrapper } = await render({ position: POSITION, located: true });

    expect(wrapper.text()).toContain('Finding stops near you…');
    release();
    await settle(450);
    expect(wrapper.text()).not.toContain('Finding stops near you…');
    expect(stopLinks(wrapper)).toHaveLength(5);
  });

  it('says that stops are being found while the location request stays open past the wait', async () => {
    const { wrapper } = await render({ position: null, located: true });

    expect(wrapper.get('h2').text()).toBe('Nearby stops');
    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(fetchNearby).not.toHaveBeenCalled();
  });

  it('keeps the focused heading when "Try my location again" outlasts the wait', async () => {
    fetchNearby.mockResolvedValue(AROUND);
    const { wrapper } = await render({ position: null, located: true, locationFailure: 'timeout' });

    await wrapper.get('button').trigger('click');
    await wrapper.setProps({ located: false, locationFailure: null });
    await wrapper.setProps({ located: true });
    expect(document.activeElement).toBe(wrapper.get('h2').element);
    expect(wrapper.text()).toContain('Finding stops near you…');

    await wrapper.setProps({ position: POSITION });
    await settle();
    expect(document.activeElement).toBe(wrapper.get('h2').element);
    expect(stopLinks(wrapper)).toHaveLength(5);
  });

  it.each([
    [
      'denied',
      'Location access is turned off for this page. Find a stop by name, or allow location in the browser settings.',
    ],
    ['insecure', 'The browser gives a location only to pages served over HTTPS. Find a stop by name.'],
    ['unsupported', 'This device gives no location. Find a stop by name.'],
  ])('says why there is no position (%s), without "Try my location again"', async (failure, message) => {
    const { wrapper } = await render({ position: null, located: true, locationFailure: failure });

    expect(wrapper.get('h2').text()).toBe('Nearby stops');
    expect(wrapper.text()).toContain(message);
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.get('.nearby-stop-links-all').attributes('href')).toBe('/departures');
    expect(fetchNearby).not.toHaveBeenCalled();
  });

  it.each([
    ['unavailable', 'The device could not find your location. Find a stop by name.'],
    ['timeout', 'Finding your location took too long. Find a stop by name.'],
  ])('offers "Try my location again" when the device found no position (%s)', async (failure, message) => {
    const { wrapper } = await render({ position: null, located: true, locationFailure: failure });

    expect(wrapper.text()).toContain(message);
    const retry = wrapper.get('button');
    expect(retry.text()).toBe('Try my location again');
    await retry.trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);
    expect(document.activeElement).toBe(wrapper.get('h2').element);

    await wrapper.setProps({ located: false, locationFailure: null });
    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('keeps the stops of the latest position when an earlier answer arrives later', async () => {
    const elsewhere = { lat: 46.24, lon: 14.36 };
    fetchNearby.mockImplementation((lat) =>
      lat === POSITION.lat ? wait(300).then(() => AROUND) : Promise.resolve([nearby('si:20', 'Kranj', 50, ['rail'])]),
    );
    const { wrapper } = await render({ position: POSITION, located: true });
    await wrapper.setProps({ position: elsewhere });
    await settle(350);

    expect(stopLinks(wrapper).map((link) => link.text())).toEqual(['Kranj, Train, 50 m']);
  });

  it('uses a level 3 heading when asked', async () => {
    fetchNearby.mockResolvedValue(AROUND);
    const { wrapper } = await render({ position: POSITION, located: true, headingLevel: 3 });
    await settle();

    expect(wrapper.find('h2').exists()).toBe(false);
    expect(wrapper.get('h3').text()).toBe('Nearby stops');
  });

  it('navigates to the departures of a stop', async () => {
    fetchNearby.mockResolvedValue(AROUND);
    const { wrapper, router } = await render({ position: POSITION, located: true });
    await settle();

    await stopLinks(wrapper)[1].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('departures');
    expect(router.currentRoute.value.query).toEqual({ stop: 'si:3' });
  });
});
