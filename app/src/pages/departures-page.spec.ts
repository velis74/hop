import { config } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { type Router, RouterView } from 'vue-router';

import type { Departure } from '../api/hop-api';
import StopMap from '../components/stop-map.vue';
import { usePreferencesStore } from '../stores/preferences';
import { useTripDetailsStore } from '../stores/trip-details';
import { trip } from '../test-journeys';
import {
  APP_ROUTES,
  flushPromises,
  HttpResponse,
  maplibreFake,
  mockApi,
  mockGeolocation,
  mountApp,
  TEXT_INPUT,
} from '../test-utils';

import DeparturesPage from './departures-page.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

// Render the real departures list element instead of the test-utils transition stub.
config.global.stubs = { ...config.global.stubs, 'transition-group': false };

const HERE = { lat: 46.0569, lon: 14.5058 };
const LJUBLJANA = {
  id: 'si:1',
  name: 'Ljubljana',
  lat: 46.0569,
  lon: 14.5058,
  modes: ['rail'],
  distance_m: 150,
};
const LJUBLJANA_AP = {
  id: 'si:3',
  name: 'Ljubljana AP',
  lat: 46.058,
  lon: 14.5147,
  modes: ['bus'],
  distance_m: 162,
};
const KOPER = {
  id: 'si:2',
  name: 'Koper',
  lat: 45.548,
  lon: 13.7302,
  modes: ['rail'],
};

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

/** Answers `/stops/nearby` with the stop closest to the user, and the stops within 300 m of it. */
function mockNearby(closest: unknown[] = [LJUBLJANA], around: unknown[] = [LJUBLJANA]) {
  return mockApi('get', '/stops/nearby', ({ request }: { request: Request }) =>
    HttpResponse.json(new URL(request.url).searchParams.get('radius_m') === '300' ? around : closest),
  );
}

/** Grants (or not) the location permission and follows the position with a watch the test moves. */
function mockWatchedPosition(state: PermissionState) {
  const watch: { watched: boolean; cleared: boolean; move: (coords: { lat: number; lon: number }) => void } = {
    watched: false,
    cleared: false,
    move: () => undefined,
  };
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: () => undefined,
      watchPosition(success: PositionCallback) {
        watch.watched = true;
        watch.move = ({ lat, lon }) =>
          success({ coords: { latitude: lat, longitude: lon }, timestamp: Date.now() } as GeolocationPosition);
        return 1;
      },
      clearWatch: () => (watch.cleared = true),
    },
  });
  const status = { state, addEventListener: () => undefined, removeEventListener: () => undefined };
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: async () => status },
  });
  return watch;
}

async function render(route = '/departures') {
  const mounted = await mountApp(DeparturesPage, { route });
  await settle();
  return mounted;
}

function departureItems(): string[] {
  return [...document.body.querySelectorAll('[role="table"] [role="row"].df-anchored')].map(
    (item) => item.textContent ?? '',
  );
}

function stopField(label: string): HTMLInputElement {
  const field = [...document.body.querySelectorAll('.v-autocomplete')].find(
    (candidate) => candidate.querySelector('label')?.textContent?.trim() === label,
  );
  if (!field) throw new Error(`No field ${label}`);
  return field.querySelector<HTMLInputElement>(TEXT_INPUT)!;
}

async function pickStop(label: string, name: string): Promise<void> {
  const input = stopField(label);
  input.focus();
  await settle();
  // Vue skips a listener attached at the event's timestamp, and the faked Date stands still: the select's capture
  // listener stamps the event first, so the input's own listener would not run.
  vi.advanceTimersByTime(1);
  input.value = name;
  input.dispatchEvent(new Event('input'));
  await wait(300);
  await settle();
  const option = [...document.body.querySelectorAll<HTMLElement>('.v-overlay-container .v-list-item')].find((item) =>
    item.textContent?.includes(name),
  );
  if (!option) throw new Error(`No option ${name} in: ${document.body.innerHTML}`);
  option.click();
  await settle();
}

describe('DeparturesPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (navigator as { permissions?: Permissions }).permissions;
  });

  it('shows the departures of the nearest stop', async () => {
    mockGeolocation(HERE);
    const nearby = mockNearby();
    const departures = mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();

    expect(wrapper.get('h1').text()).toBe('Departures');
    expect(Object.fromEntries(nearby[0].url.searchParams)).toEqual({
      lat: '46.0569',
      lon: '14.5058',
      radius_m: '1000',
    });
    expect(stopField('From').closest('.v-autocomplete')?.textContent).toContain('Ljubljana');
    expect(wrapper.get('h2').text()).toBe('Ljubljana');
    expect(departures[0].url.searchParams.getAll('stop_id')).toEqual(['si:1']);
    expect(wrapper.get('[role="table"]').attributes('aria-label')).toBe('Departures from Ljubljana');
    expect(departureItems()[0]).toContain('IC 502');
    expect(stopField('To').value).toBe('');
    expect(wrapper.find('.journey-results').exists()).toBe(false);
    expect(maplibreFake.maps[0].options.center).toEqual([14.5058, 46.0569]);
  });

  it('says it is finding the location while the device answers', async () => {
    const geolocation = mockGeolocation('pending');
    mockNearby();
    mockApi('get', '/departures', []);
    const { wrapper } = await render();

    expect(wrapper.text()).toContain('Finding your location…');

    geolocation.resolve(HERE);
    await settle();

    expect(wrapper.text()).not.toContain('Finding your location…');
    expect(wrapper.get('h2').text()).toBe('Ljubljana');
  });

  it('looks further away when no stop is within a kilometre', async () => {
    mockGeolocation(HERE);
    const nearby = mockApi('get', '/stops/nearby', ({ request }: { request: Request }) =>
      HttpResponse.json(new URL(request.url).searchParams.get('radius_m') === '1000' ? [] : [LJUBLJANA]),
    );
    mockApi('get', '/departures', []);
    const { wrapper } = await render();

    expect(nearby.map((request) => request.url.searchParams.get('radius_m')).slice(0, 2)).toEqual(['1000', '5000']);
    expect(wrapper.get('h2').text()).toBe('Ljubljana');
  });

  it('asks for a stop by name when no stop is near', async () => {
    mockGeolocation(HERE);
    mockApi('get', '/stops/nearby', []);
    const { wrapper } = await render();

    expect(wrapper.text()).toContain('There is no stop near you. Find a stop by name.');
    expect(wrapper.find('h2').exists()).toBe(false);
    expect(maplibreFake.maps).toHaveLength(0);
  });

  it('asks for a stop by name when the nearby stops are not available', async () => {
    mockGeolocation(HERE);
    mockApi('get', '/stops/nearby', () => HttpResponse.error());
    const { wrapper } = await render();

    expect(wrapper.text()).toContain('Stops near you are not available right now. Find a stop by name.');
    expect(wrapper.text()).toContain('Try my location again');
  });

  it.each([
    ['unavailable', 'The device could not find your location.', true],
    ['timeout', 'Finding your location took too long.', true],
    ['denied', 'Location access is turned off for this page.', false],
  ] as const)('names the reason when the position is %s', async (failure, text, retry) => {
    mockGeolocation(failure);
    const { wrapper } = await render();

    expect(wrapper.text()).toContain(text);
    expect(wrapper.text().includes('Try my location again')).toBe(retry);
  });

  it('tries the location again on request', async () => {
    mockGeolocation('timeout');
    mockApi('get', '/stops/nearby', [LJUBLJANA]);
    mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();

    mockGeolocation(HERE);
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Try my location again')!;
    await retry.trigger('click');
    await settle();

    expect(wrapper.text()).not.toContain('Finding your location took too long.');
    expect(wrapper.get('h2').text()).toBe('Ljubljana');
  });

  it('starts from the stop chosen last on this device when there is no location', async () => {
    mockGeolocation('denied');
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/stops/nearby', []);
    const departures = mockApi('get', '/departures', [departure({ stop_id: 'si:2', headsign: 'Ljubljana' })]);
    const first = await render();
    await pickStop('From', 'Koper');
    first.wrapper.unmount();

    const { wrapper } = await render();

    expect(wrapper.get('h2').text()).toBe('Koper');
    expect(wrapper.text()).toContain('Location access is turned off for this page.');
    expect(departures.at(-1)!.url.searchParams.getAll('stop_id')).toEqual(['si:2']);
  });

  it('ignores a damaged last stop', async () => {
    localStorage.setItem('hop.lastFrom', '{not json');
    mockGeolocation('denied');
    mockApi('get', '/stops/nearby', []);
    const { wrapper } = await render();

    expect(wrapper.find('h2').exists()).toBe(false);
  });

  it('shows the board of a stop chosen by name and keeps the stop in the address', async () => {
    mockGeolocation('denied');
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/stops/nearby', []);
    const departures = mockApi('get', '/departures', [departure({ stop_id: 'si:2', headsign: 'Ljubljana' })]);
    const { wrapper, router } = await render();
    expect(wrapper.text()).toContain('Location access is turned off for this page.');

    await pickStop('From', 'Koper');

    expect(wrapper.get('h2').text()).toBe('Koper');
    expect(wrapper.text()).not.toContain('Location access is turned off');
    expect(departures[0].url.searchParams.getAll('stop_id')).toEqual(['si:2']);
    expect(departureItems()[0]).toContain('to Ljubljana');
    expect(router.currentRoute.value.fullPath).toBe('/departures?stop=si:2');
  });

  it('opens the board of the stop in the address without reading the location', async () => {
    const geolocation = mockGeolocation(HERE);
    const stops = mockApi('get', '/stops/:id', KOPER);
    mockNearby();
    const departures = mockApi('get', '/departures', [departure({ stop_id: 'si:2', headsign: 'Ljubljana' })]);
    const { wrapper } = await render('/departures?stop=si:2');

    expect(decodeURIComponent(stops[0].url.pathname)).toBe('/api/v1/stops/si:2');
    expect(geolocation.requests).toHaveLength(0);
    expect(wrapper.get('h2').text()).toBe('Koper');
    expect(departures.at(-1)!.url.searchParams.getAll('stop_id')).toEqual(['si:2']);
  });

  it('says that the stop in the address is not known and offers the search', async () => {
    mockGeolocation(HERE);
    mockApi('get', '/stops/:id', { detail: 'Not found.' }, { status: 404 });
    const { wrapper } = await render('/departures?stop=nope');

    expect(wrapper.text()).toContain('This stop is not known. Find a stop by name.');
    expect(wrapper.find('h2').exists()).toBe(false);
    expect(stopField('From')).toBeTruthy();
  });

  it('says that the stop in the address is not available when the request fails', async () => {
    mockGeolocation(HERE);
    mockApi('get', '/stops/:id', { detail: 'Unavailable.' }, { status: 503 });
    const { wrapper } = await render('/departures?stop=si:2');

    expect(wrapper.text()).toContain('The stop is not available right now. Find a stop by name.');
  });

  it('opens the board of another stop when the address changes', async () => {
    mockGeolocation(HERE);
    // Registered first: the later `/stops/nearby` takes precedence over `/stops/:id`.
    mockApi('get', '/stops/:id', KOPER);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    const { wrapper, router } = await render();
    expect(wrapper.get('h2').text()).toBe('Ljubljana');

    await router.push('/departures?stop=si:2');
    await settle();

    expect(wrapper.get('h2').text()).toBe('Koper');
  });

  it('merges the departures of the nearby stops the user checks and names their stops', async () => {
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    const departures = mockApi('get', '/departures', ({ request }: { request: Request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.getAll('stop_id').length > 1
          ? [
              departure(),
              departure({
                trip_id: 'b',
                stop_id: 'si:3',
                stop_name: 'Ljubljana AP',
                mode: 'bus',
              }),
            ]
          : [departure()],
      ),
    );
    const { wrapper } = await render();

    const fieldset = wrapper.get('fieldset');
    expect(fieldset.get('legend').text()).toBe('Nearby stops');
    const [from, box] = fieldset.findAll('[role="checkbox"]');
    expect(from.attributes('aria-label')).toBe('Ljubljana, Train');
    expect(from.attributes('aria-checked')).toBe('true');
    expect(box.attributes('aria-label')).toBe('Ljubljana AP, Bus');
    expect(box.attributes('aria-checked')).toBe('false');
    expect(departureItems()[0]).not.toContain('From Ljubljana');

    await box.trigger('click');
    await settle();

    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:1', 'si:3']);
    // The grid renders an added record once its windowing throttle (100 ms) has passed.
    await vi.waitFor(() => expect(departureItems()).toHaveLength(2));
    expect(departureItems()[0]).toContain('From Ljubljana');
    expect(departureItems()[1]).toContain('From Ljubljana AP');
  });

  it('includes the nearby stops of the modes chosen in the settings', async () => {
    setActivePinia(createPinia());
    usePreferencesStore().setNearbyModes(['bus']);
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    const departures = mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();

    expect(wrapper.findAll('fieldset [role="checkbox"]')[1].attributes('aria-checked')).toBe('true');
    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:1', 'si:3']);
  });

  it('offers "Did I miss it?" for the stop and the checked nearby stops', async () => {
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();

    const context = () => {
      const opener = wrapper.findAll('button').find((candidate) => candidate.text() === 'Did I miss it?');
      return opener && wrapper.get(`[id="${opener.attributes('aria-describedby')}"]`).text();
    };
    expect(context()).toBe('Departures from Ljubljana');

    const [from, ap] = wrapper.findAll('fieldset [role="checkbox"]');
    await ap.trigger('click');
    await settle();
    expect(context()).toBe('Departures from Ljubljana, Ljubljana AP');

    await from.trigger('click');
    await settle();
    expect(context()).toBe('Departures from Ljubljana AP');
  });

  it('leaves From out of the board when its chip is unchecked', async () => {
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    const departures = mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();
    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:1']);

    const [from, ap] = wrapper.findAll('fieldset [role="checkbox"]');
    await ap.trigger('click');
    await from.trigger('click');
    await settle();

    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:3']);
    expect(from.attributes('aria-checked')).toBe('false');
    expect(ap.attributes('aria-disabled')).toBe('true');
  });

  it('names the board and its departures after the checked stop when From is unchecked', async () => {
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    mockApi('get', '/departures', ({ request }: { request: Request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.getAll('stop_id').includes('si:1')
          ? [departure()]
          : [departure({ trip_id: 'b', stop_id: 'si:3', stop_name: 'Ljubljana AP', mode: 'bus' })],
      ),
    );
    const { wrapper } = await render();

    const [from, ap] = wrapper.findAll('fieldset [role="checkbox"]');
    await ap.trigger('click');
    await from.trigger('click');
    await settle();

    expect(wrapper.get('.departures-board h2').text()).toBe('Ljubljana AP');
    expect(wrapper.get('[role="table"]').attributes('aria-label')).toBe('Departures from Ljubljana AP');
    await vi.waitFor(() => expect(departureItems()[0]).toContain('From Ljubljana AP'));
  });

  it('shows the board of a new From that was checked, with that From and its default checks', async () => {
    mockGeolocation(HERE);
    mockApi('get', '/stops/:id', ({ params }: { params: { id: string } }) =>
      HttpResponse.json(params.id === 'si:3' ? LJUBLJANA_AP : LJUBLJANA),
    );
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP, { ...KOPER, distance_m: 250 }]);
    const departures = mockApi('get', '/departures', ({ request }: { request: Request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.getAll('stop_id').map((id) => departure({ trip_id: id, stop_id: id })),
      ),
    );
    const { wrapper, router } = await render('/departures?stop=si:1');
    const chip = (name: string) =>
      wrapper
        .findAll('fieldset [role="checkbox"]')
        .find((box) => box.attributes('aria-label')?.startsWith(`${name},`))!;
    await chip('Ljubljana AP').trigger('click');
    await chip('Koper').trigger('click');
    await settle();
    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:1', 'si:3', 'si:2']);

    await router.push('/departures?stop=si:3');
    await settle();

    expect(wrapper.get('.departures-board h2').text()).toBe('Ljubljana AP');
    expect(wrapper.text()).not.toContain('Loading departures…');
    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:3']);
    expect(chip('Ljubljana AP').attributes('aria-checked')).toBe('true');
    expect(chip('Ljubljana').attributes('aria-checked')).toBe('false');
    expect(chip('Koper').attributes('aria-checked')).toBe('false');
  });

  it('passes the chips and the position to the map of the departures board', async () => {
    const watch = mockWatchedPosition('granted');
    mockApi('get', '/stops/:id', KOPER);
    mockNearby([LJUBLJANA], [{ ...KOPER, distance_m: 0, direction: 'Izola' }, LJUBLJANA_AP]);
    mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render('/departures?stop=si:2');

    watch.move({ lat: 45.55, lon: 13.73 });
    await settle();

    const map = wrapper.findComponent(StopMap);
    const attrs = { ...map.vm.$attrs, ...map.props() } as Record<string, unknown>;
    expect(attrs.position).toEqual({ lat: 45.55, lon: 13.73 });
    expect(
      (attrs.nearby as { stop: { id: string }; checked: boolean; direction: string | null }[]).map(
        ({ stop, checked, direction }) => [stop.id, checked, direction],
      ),
    ).toEqual([
      ['si:2', true, 'Izola'],
      ['si:3', false, null],
    ]);

    wrapper.unmount();
    expect(watch.cleared).toBe(true);
  });

  it('does not follow the position or ask for it when the permission is not granted', async () => {
    const watch = mockWatchedPosition('prompt');
    mockApi('get', '/stops/:id', KOPER);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render('/departures?stop=si:2');

    const map = wrapper.findComponent(StopMap);
    const attrs = { ...map.vm.$attrs, ...map.props() } as Record<string, unknown>;
    expect(attrs.position ?? null).toBeNull();
    expect(watch.watched).toBe(false);
  });

  it('links to the data sources and attributions', async () => {
    mockGeolocation('denied');
    const { wrapper } = await render();

    const links = wrapper.get('.data-attribution').findAll('a');
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Data sources and attributions', '/about'],
    ]);
  });
});

/** The app's routes rendered as the app does, so that the page shows its details views. */
const Root = defineComponent(() => () => h(RouterView));

async function renderApp(route = '/departures') {
  const mounted = await mountApp(Root, { routes: APP_ROUTES, route });
  await settle();
  return mounted;
}

/** Waits until the router is at `path`: a details page loads lazily. */
async function arrive(router: { currentRoute: { value: { fullPath: string } } }, path: string): Promise<void> {
  for (let attempt = 0; attempt < 200 && router.currentRoute.value.fullPath !== path; attempt += 1) await wait(10);
  await settle();
}

/** The address of the ride of the mocked departure. */
function ridePath(router: Router): string {
  return router.resolve({
    name: 'ride',
    params: { tripId: 'trip-1' },
    query: { from: 's2', at: '2026-11-27T10:05:00+01:00' },
  }).fullPath;
}

function liveText(): string {
  return document.querySelector('.departures-page > [aria-live="polite"]')?.textContent ?? '';
}

function shown(selector: string): boolean {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.style.display === 'none') return false;
  }
  return true;
}

describe('DeparturesPage views', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/departures', [departure({ trip_id: 'trip-1', stop_id: 's2' })]);
    mockApi('get', '/trips/:id', trip());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the board and the map side by side on a wide screen', async () => {
    await renderApp();

    expect(document.querySelector('.departures-page--wide')).not.toBeNull();
    expect(document.querySelector('.departures-list-column [role="table"]')).not.toBeNull();
    expect(document.querySelector('.departures-map-column section[aria-label="Map"]')).not.toBeNull();
  });

  it('opens the ride of a departure in place of the board, keeps the search, and goes back to the board', async () => {
    const { router } = await renderApp();

    document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
    await arrive(router, ridePath(router));

    expect(router.currentRoute.value.fullPath).toBe(ridePath(router));
    const heading = document.querySelector<HTMLElement>('.ride-page h2')!;
    expect(heading.textContent?.trim()).toBe('Train RG 2100 to Jesenice');
    expect(document.activeElement).toBe(heading);
    expect(liveText()).toBe('Train RG 2100 to Jesenice');
    expect(shown('.departures-board')).toBe(false);
    expect(shown('.journey-form')).toBe(true);
    expect(useTripDetailsStore().mapRoute?.kind).toBe('ride');
    expect(document.querySelector('.departures-map-column')?.textContent).toContain('Map of the selected ride.');

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/departures');
    expect(shown('.departures-board')).toBe(true);
    expect(document.activeElement?.textContent?.trim()).toBe('Ljubljana');
    expect(liveText()).toBe('List: Ljubljana');
    expect(useTripDetailsStore().mapRoute).toBeNull();
  });

  it('closes the details when another stop is chosen', async () => {
    mockApi('get', '/stops', [{ id: 'si:2', name: 'Koper', lat: 45.548, lon: 13.7302, modes: ['rail'] }]);
    const { router } = await renderApp('/departures/ride/trip-1?from=s2');
    expect(document.querySelector('.ride-page')).not.toBeNull();

    await pickStop('From', 'Koper');

    expect(router.currentRoute.value.fullPath).toBe('/departures?stop=si:2');
    expect(document.querySelector('.ride-page')).toBeNull();
  });

  it('keeps details opened from an address while the location fills the stop', async () => {
    const { router } = await renderApp('/departures/ride/trip-1');

    expect(router.currentRoute.value.name).toBe('ride');
    expect(stopField('From').closest('.v-autocomplete')?.textContent).toContain('Ljubljana');
  });

  it('focuses the heading of details opened from an address and announces the ride once it has loaded', async () => {
    await renderApp('/departures/ride/trip-1?from=s2');

    const heading = document.querySelector<HTMLElement>('.ride-page h2')!;
    expect(document.activeElement).toBe(heading);
    expect(liveText()).toBe('Train RG 2100 to Jesenice');
  });

  it('announces the name of the ride once, also when a delay changes the picture in its heading', async () => {
    await renderApp('/departures/ride/trip-1?from=s2');
    const spoken: string[] = [];
    const observer = new MutationObserver(() => spoken.push(liveText()));
    observer.observe(document.querySelector('.departures-page > [aria-live="polite"]')!, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    const picture = document.querySelector('.ride-page h2 .transit-scene')!.outerHTML;

    const late = trip();
    mockApi('get', '/trips/:id', { ...late, stops: late.stops.map((stop) => ({ ...stop, delay_minutes: 9 })) });
    await vi.advanceTimersByTimeAsync(30_000);
    await settle();

    expect(document.querySelector('.ride-page h2 .transit-scene')!.outerHTML).not.toBe(picture);
    expect(spoken).toEqual([]);
    observer.disconnect();
  });

  it('returns from a ride opened from the Overview to the Overview', async () => {
    const { router } = await renderApp('/departures/ride/trip-1?from=s2&return=overview');

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
    await arrive(router, '/');

    expect(router.currentRoute.value.fullPath).toBe('/');
  });

  describe('on a narrow screen', () => {
    beforeEach(() => {
      vi.stubGlobal('innerWidth', 400);
    });

    it('shows the search and the board together', async () => {
      await renderApp();

      expect(document.querySelector('.departures-page--wide')).toBeNull();
      expect(shown('.journey-form')).toBe(true);
      expect(shown('.departures-board')).toBe(true);
      expect(document.querySelector('button[type="submit"]')).toBeNull();
    });

    it('shows the details alone, and returns to the board with the browser Back', async () => {
      const { router } = await renderApp();

      document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
      await arrive(router, ridePath(router));

      expect(shown('.journey-form')).toBe(false);
      expect(shown('.departures-board')).toBe(false);
      expect(document.querySelector('.ride-page')).not.toBeNull();

      router.back();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/departures');
      expect(shown('.departures-board')).toBe(true);
      expect(shown('.journey-form')).toBe(true);
    });

    it('goes back in the history from details opened by a link on the board', async () => {
      const { router } = await renderApp();
      document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
      await arrive(router, ridePath(router));
      // The browser history keeps the location a view was opened from; the memory history of the tests does not.
      Object.assign(router.options.history.state, { back: '/departures' });
      const back = vi.spyOn(router, 'back');

      document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
      await settle();

      expect(back).toHaveBeenCalledOnce();
      expect(router.currentRoute.value.fullPath).toBe('/departures');
      Object.assign(router.options.history.state, { back: undefined });
    });

    it('goes back to the board from details opened from an address', async () => {
      const { router } = await renderApp('/departures/ride/trip-1');

      document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/departures');
    });
  });
});
