import { config } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { type Router, RouterView } from 'vue-router';

import type { Departure } from '../api/hop-api';
import { CARD_POSITION_WAIT_MS } from '../composables/route-cards';
import { usePreferencesStore } from '../stores/preferences';
import { useTripDetailsStore } from '../stores/trip-details';
import { itinerary, journeysPage, trip } from '../test-journeys';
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

import HomePage from './home-page.vue';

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

async function render() {
  const mounted = await mountApp(HomePage);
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

function button(text: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

describe('HomePage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fills From with the nearest stop and shows its departures', async () => {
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
    expect(stopField('To').value).toBe('');
    expect(wrapper.get('h2').text()).toBe('Ljubljana');
    expect(departures[0].url.searchParams.getAll('stop_id')).toEqual(['si:1']);
    expect(wrapper.get('[role="table"]').attributes('aria-label')).toBe('Departures from Ljubljana');
    expect(departureItems()[0]).toContain('IC 502');
    expect(wrapper.findAll('button').some((entry) => entry.text() === 'Change stop')).toBe(false);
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

  it('lets the user choose From by name without a location', async () => {
    mockGeolocation('denied');
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/stops/nearby', []);
    const departures = mockApi('get', '/departures', [departure({ stop_id: 'si:2', headsign: 'Ljubljana' })]);
    const { wrapper } = await render();
    expect(wrapper.text()).toContain('Location access is turned off for this page.');

    await pickStop('From', 'Koper');

    expect(wrapper.get('h2').text()).toBe('Koper');
    expect(wrapper.text()).not.toContain('Location access is turned off');
    expect(departures[0].url.searchParams.getAll('stop_id')).toEqual(['si:2']);
    expect(departureItems()[0]).toContain('to Ljubljana');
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
    const box = fieldset.get('[role="checkbox"]');
    expect(box.attributes('aria-label')).toBe('Ljubljana AP, Bus, 162 m');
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

    expect(wrapper.get('fieldset [role="checkbox"]').attributes('aria-checked')).toBe('true');
    expect(departures.at(-1)?.url.searchParams.getAll('stop_id')).toEqual(['si:1', 'si:3']);
  });

  it('plans journeys when To is set, draws the selected one on the map and shows departures again without To', async () => {
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    mockApi('get', '/stops', [KOPER]);
    const journeys = mockApi('get', '/journeys', journeysPage([itinerary(), itinerary({ id: 'it-2' })]));
    const { wrapper } = await render();

    await pickStop('To', 'Koper');

    expect(journeys.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { from_stop_id: 'si:1', to_stop_id: 'si:2' },
    ]);
    expect(wrapper.find('fieldset').exists()).toBe(false);
    expect(wrapper.find('[role="table"][aria-label^="Departures"]').exists()).toBe(false);
    expect(wrapper.get('h2').text()).toBe('Journeys');
    expect(wrapper.findAll('[role="row"].df-anchored')).toHaveLength(2);
    // The map stays on the stop until a journey is selected.
    expect(wrapper.get('section[aria-label="Map"]').text()).not.toContain('Map of the selected journey.');
    await wrapper.findAll('[role="row"].df-anchored')[0].get('.journey-card-select').trigger('click');
    await settle();
    const [map] = maplibreFake.maps;
    expect(map.getSource('journey')).toBeTruthy();
    expect(maplibreFake.markers).toHaveLength(2);
    expect(wrapper.get('section[aria-label="Map"]').text()).toContain('Map of the selected journey.');

    await wrapper.get('button[aria-label="Clear To"]').trigger('click');
    await settle();

    expect(wrapper.get('h2').text()).toBe('Ljubljana');
    expect(wrapper.get('section[aria-label="Map"]').text()).toContain('Map of the stop Ljubljana.');
  });

  it('asks where the journey starts when only To is set', async () => {
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    const { wrapper } = await render();

    button('Swap from and to').click();
    await settle();

    expect(wrapper.text()).toContain('Choose where the journey starts.');
    expect(stopField('To').closest('.v-autocomplete')?.textContent).toContain('Ljubljana');
    expect(maplibreFake.maps[0].removed).toBe(true);
  });

  it('swaps From and To and plans the other way', async () => {
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    mockApi('get', '/stops', [KOPER]);
    const journeys = mockApi('get', '/journeys', journeysPage([itinerary()]));
    await render();
    await pickStop('To', 'Koper');

    button('Swap from and to').click();
    await settle();

    expect(journeys.map((request) => request.url.searchParams.get('from_stop_id'))).toEqual(['si:1', 'si:2']);
    expect(journeys.at(-1)?.url.searchParams.get('to_stop_id')).toBe('si:1');
  });

  it('links to the data sources and attributions', async () => {
    const { wrapper } = await render();

    const links = wrapper.get('.data-attribution').findAll('a');
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Data sources and attributions', '/about'],
    ]);
  });
});

/** The app's routes rendered as the app does, so that the start page shows its details views. */
const Root = defineComponent(() => () => h(RouterView));

async function renderApp(route = '/') {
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
  return document.querySelector('.home-page > [aria-live="polite"]')?.textContent ?? '';
}

function shown(selector: string): boolean {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.style.display === 'none') return false;
  }
  return true;
}

describe('HomePage views', () => {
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

  it('puts the list and the map side by side on a wide screen', async () => {
    await renderApp();

    expect(document.querySelector('.home-page--wide')).not.toBeNull();
    expect(document.querySelector('.home-list-column [role="table"]')).not.toBeNull();
    expect(document.querySelector('.home-map-column section[aria-label="Map"]')).not.toBeNull();
    expect(document.querySelector('button[type="submit"]')).toBeNull();
  });

  it('opens the ride of a departure in place of the list, keeps the form, and goes back to the list', async () => {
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
    expect(document.querySelector('.home-map-column')?.textContent).toContain('Map of the selected ride.');

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(shown('.departures-board')).toBe(true);
    expect(document.activeElement?.textContent?.trim()).toBe('Ljubljana');
    expect(useTripDetailsStore().mapRoute).toBeNull();
  });

  it('closes the details when the search changes', async () => {
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/journeys', journeysPage([itinerary()]));
    const { router } = await renderApp('/ride/trip-1?from=s2');
    expect(document.querySelector('.ride-page')).not.toBeNull();

    await pickStop('To', 'Koper');

    expect(router.currentRoute.value.name).toBe('home');
    expect(document.querySelector('.ride-page')).toBeNull();
  });

  it('keeps details opened from an address while the location fills From', async () => {
    const { router } = await renderApp('/ride/trip-1');

    expect(router.currentRoute.value.name).toBe('ride');
    expect(stopField('From').closest('.v-autocomplete')?.textContent).toContain('Ljubljana');
  });

  it('focuses the heading of details opened from an address and announces the ride once it has loaded', async () => {
    await renderApp('/ride/trip-1?from=s2');

    const heading = document.querySelector<HTMLElement>('.ride-page h2')!;
    expect(document.activeElement).toBe(heading);
    expect(liveText()).toBe('Train RG 2100 to Jesenice');
  });

  it('announces the list beside the form when the details close on a wide screen', async () => {
    const { router } = await renderApp();
    document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
    await arrive(router, ridePath(router));

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
    await settle();

    expect(liveText()).toBe('List: Ljubljana');
  });

  it('opens the details of a journey', async () => {
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/journeys', journeysPage([itinerary()]));
    const { router } = await renderApp();
    await pickStop('To', 'Koper');

    document.querySelector<HTMLButtonElement>('.journey-card-content button[aria-label="Details"]')!.click();
    await arrive(router, '/journey?id=it-1');

    expect(router.currentRoute.value.fullPath).toBe('/journey?id=it-1');
    expect(document.activeElement?.textContent?.trim()).toBe('Journey from Ljubljana to Koper');
    expect(useTripDetailsStore().mapRoute?.id).toBe('journey:it-1');
  });

  describe('on a narrow screen', () => {
    beforeEach(() => {
      vi.stubGlobal('innerWidth', 400);
    });

    it('goes from the form to the list with a summary of the search, and back', async () => {
      const { router } = await renderApp();
      expect(document.querySelector('.home-page--wide')).toBeNull();

      button('Show departures').click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/?view=list');
      expect(shown('.journey-form')).toBe(false);
      expect(document.querySelector('.search-summary')?.textContent).toContain('Departures from Ljubljana');
      expect(document.activeElement?.textContent?.trim()).toBe('Ljubljana');
      expect(liveText()).toBe('List: Ljubljana');

      button('Change').click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/');
      expect(shown('.journey-form')).toBe(true);
      expect(document.querySelector('.search-summary')).toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe('Departures');
    });

    it('summarises a journey search', async () => {
      mockApi('get', '/stops', [KOPER]);
      mockApi('get', '/journeys', journeysPage([itinerary()]));
      await renderApp();
      await pickStop('To', 'Koper');

      button('Find journeys').click();
      await settle();

      expect(document.querySelector('.search-summary-text')?.textContent).toBe('Ljubljana → Koper, leave now');
    });

    it('summarises a journey at a chosen time in the zone of From', async () => {
      const browserZone = process.env.TZ;
      process.env.TZ = 'Europe/Ljubljana';
      try {
        vi.setSystemTime(new Date('2026-11-27T09:41:00Z'));
        mockNearby([{ ...LJUBLJANA, time_zone: 'Europe/London' }]);
        mockApi('get', '/stops', [KOPER]);
        mockApi('get', '/journeys', journeysPage([itinerary()]));
        await renderApp();
        await pickStop('To', 'Koper');

        document.querySelector<HTMLInputElement>('input[type="radio"][value="depart"]')!.click();
        await settle();
        button('Find journeys').click();
        await settle();

        expect(document.querySelector('.search-summary-text')?.textContent).toBe('Ljubljana → Koper, depart Fri 09:41');
      } finally {
        process.env.TZ = browserZone;
      }
    });

    it('shows the details alone, and returns to the list with the browser Back', async () => {
      const { router } = await renderApp();
      button('Show departures').click();
      await settle();

      document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
      await arrive(router, ridePath(router));

      expect(shown('.journey-form')).toBe(false);
      expect(document.querySelector('.search-summary')).toBeNull();
      expect(shown('.departures-board')).toBe(false);
      expect(document.querySelector('.ride-page')).not.toBeNull();

      router.back();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/?view=list');
      expect(shown('.departures-board')).toBe(true);
      expect(document.querySelector('.search-summary')).not.toBeNull();

      router.back();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/');
      expect(shown('.journey-form')).toBe(true);
    });

    it('goes back in the history from details opened by a link in the list', async () => {
      const { router } = await renderApp();
      button('Show departures').click();
      await settle();
      document.querySelector<HTMLAnchorElement>('a.departure-link')!.click();
      await arrive(router, ridePath(router));
      // The browser history keeps the location a view was opened from; the memory history of the tests does not.
      Object.assign(router.options.history.state, { back: '/?view=list' });
      const back = vi.spyOn(router, 'back');

      document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
      await settle();

      expect(back).toHaveBeenCalledOnce();
      expect(router.currentRoute.value.fullPath).toBe('/?view=list');
      Object.assign(router.options.history.state, { back: undefined });
    });

    it('shows the form for a list address while From is not known', async () => {
      mockGeolocation('pending');
      const { router } = await renderApp('/?view=list');

      expect(router.currentRoute.value.fullPath).toBe('/?view=list');
      expect(shown('.journey-form')).toBe(true);
      expect(document.querySelector('.search-summary')).toBeNull();
    });

    it('goes back to the list from details opened from an address', async () => {
      const { router } = await renderApp('/ride/trip-1');

      document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/?view=list');
    });
  });

  it('shows the route cards above the journey form with the position read once', async () => {
    const kranj = { id: 'si:4', name: 'Kranj', lat: 46.24, lon: 14.35, modes: ['rail'] };
    window.localStorage.setItem(
      'hop.routes',
      JSON.stringify({ version: 1, routes: [{ id: 'r1', name: 'Kranj – Ljubljana', from: kranj, to: LJUBLJANA }] }),
    );
    const geolocation = mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/departures', [departure()]);
    const journeys = mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();

    expect(geolocation.requests).toHaveLength(1);
    const section = wrapper.get('section.route-cards');
    expect(section.get('h2').text()).toBe('My routes');
    expect(section.get('h3').text()).toBe('Ljubljana to Kranj');
    expect(journeys[0].url.searchParams.get('from_stop_id')).toBe('si:1');
    const form = wrapper.get('form.journey-form').element;
    expect(section.element.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the route cards without a position while the device does not answer in time', async () => {
    const kranj = { id: 'si:4', name: 'Kranj', lat: 46.24, lon: 14.35, modes: ['rail'] };
    window.localStorage.setItem(
      'hop.routes',
      JSON.stringify({ version: 1, routes: [{ id: 'r1', name: 'Kranj – Ljubljana', from: kranj, to: LJUBLJANA }] }),
    );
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
      mockNearby();
      mockApi('get', '/departures', [departure()]);
      mockApi('get', '/journeys', journeysPage([]));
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
    const kranj = { id: 'si:4', name: 'Kranj', lat: 46.24, lon: 14.35, modes: ['rail'] };
    window.localStorage.setItem(
      'hop.routes',
      JSON.stringify({ version: 1, routes: [{ id: 'r1', name: 'Kranj – Ljubljana', from: kranj, to: LJUBLJANA }] }),
    );
    mockGeolocation(HERE);
    mockNearby();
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
    mockApi('get', '/journeys', journeysPage([]));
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

  it('offers "Did I miss it?" for From and the checked nearby stops only while To is empty', async () => {
    mockGeolocation(HERE);
    mockNearby([LJUBLJANA], [LJUBLJANA, LJUBLJANA_AP]);
    mockApi('get', '/departures', [departure()]);
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/journeys', journeysPage([]));
    const { wrapper } = await render();

    const context = () => {
      const opener = wrapper.findAll('button').find((candidate) => candidate.text() === 'Did I miss it?');
      return opener && wrapper.get(`[id="${opener.attributes('aria-describedby')}"]`).text();
    };
    expect(context()).toBe('Departures from Ljubljana');

    await wrapper.get('fieldset [role="checkbox"]').trigger('click');
    await settle();
    expect(context()).toBe('Departures from Ljubljana, Ljubljana AP');

    await pickStop('To', 'Koper');
    expect(context()).toBeUndefined();
  });
});
