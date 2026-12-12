import { config } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { RouterView } from 'vue-router';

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

import PlanPage from './plan-page.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

// Render the real list elements instead of the test-utils transition stub.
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
const KOPER = {
  id: 'si:2',
  name: 'Koper',
  lat: 45.548,
  lon: 13.7302,
  modes: ['rail'],
};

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

async function render(route = '/plan') {
  const mounted = await mountApp(PlanPage, { route });
  await settle();
  return mounted;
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

describe('PlanPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fills From with the nearest stop and asks where the journey ends', async () => {
    mockGeolocation(HERE);
    mockNearby();
    const { wrapper } = await render();

    expect(wrapper.get('h1').text()).toBe('Plan a journey');
    expect(stopField('From').closest('.v-autocomplete')?.textContent).toContain('Ljubljana');
    expect(stopField('To').value).toBe('');
    expect(wrapper.text()).toContain('Choose where the journey ends.');
    expect(wrapper.find('[role="table"][aria-label^="Departures"]').exists()).toBe(false);
    expect(maplibreFake.maps[0].options.center).toEqual([14.5058, 46.0569]);
  });

  it('starts from the From stop chosen last on this device when there is no location', async () => {
    window.localStorage.setItem('hop.lastFrom', JSON.stringify(KOPER));
    mockGeolocation('denied');
    const { wrapper } = await render();

    expect(stopField('From').closest('.v-autocomplete')?.textContent).toContain('Koper');
    expect(wrapper.text()).toContain('Location access is turned off for this page.');
  });

  it('plans journeys for To, draws the selected one on the map and asks for To again without it', async () => {
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/stops', [KOPER]);
    const journeys = mockApi('get', '/journeys', journeysPage([itinerary(), itinerary({ id: 'it-2' })]));
    const { wrapper } = await render();

    await pickStop('To', 'Koper');

    expect(journeys.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { from_stop_id: 'si:1', to_stop_id: 'si:2' },
    ]);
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

    expect(wrapper.text()).toContain('Choose where the journey ends.');
    expect(wrapper.get('section[aria-label="Map"]').text()).toContain('Map of the stop Ljubljana.');
  });

  it('asks where the journey starts when only To is set', async () => {
    mockGeolocation(HERE);
    mockNearby();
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

async function renderApp(route = '/plan') {
  const mounted = await mountApp(Root, { routes: APP_ROUTES, route });
  await settle();
  return mounted;
}

/** Waits until the router is at `path`: a details page loads lazily. */
async function arrive(router: { currentRoute: { value: { fullPath: string } } }, path: string): Promise<void> {
  for (let attempt = 0; attempt < 200 && router.currentRoute.value.fullPath !== path; attempt += 1) await wait(10);
  await settle();
}

function liveText(): string {
  return document.querySelector('.plan-page > [aria-live="polite"]')?.textContent ?? '';
}

function shown(selector: string): boolean {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.style.display === 'none') return false;
  }
  return true;
}

describe('PlanPage views', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    mockGeolocation(HERE);
    mockNearby();
    mockApi('get', '/stops', [KOPER]);
    mockApi('get', '/journeys', journeysPage([itinerary()]));
    mockApi('get', '/trips/:id', trip());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the form, the results and the map side by side on a wide screen', async () => {
    await renderApp();
    await pickStop('To', 'Koper');

    expect(document.querySelector('.plan-page--wide')).not.toBeNull();
    expect(document.querySelector('.plan-list-column .journey-results')).not.toBeNull();
    expect(document.querySelector('.plan-map-column section[aria-label="Map"]')).not.toBeNull();
    expect(document.querySelector('button[type="submit"]')).toBeNull();
  });

  it('opens the details of a journey in place of the results and goes back to them', async () => {
    const { router } = await renderApp();
    await pickStop('To', 'Koper');

    document.querySelector<HTMLButtonElement>('.journey-card-content button[aria-label="Details"]')!.click();
    await arrive(router, '/plan/journey?id=it-1');

    expect(router.currentRoute.value.fullPath).toBe('/plan/journey?id=it-1');
    expect(document.activeElement?.textContent?.trim()).toBe('Journey from Ljubljana to Koper');
    expect(useTripDetailsStore().mapRoute?.id).toBe('journey:it-1');
    expect(shown('.journey-form')).toBe(true);

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();
    await settle();

    expect(router.currentRoute.value.fullPath).toBe('/plan');
    expect(liveText()).toBe('List: Journeys');
  });

  it('closes the details when the search changes', async () => {
    window.sessionStorage.setItem('hop.detailsItinerary', JSON.stringify(itinerary()));
    const { router } = await renderApp('/plan/journey?id=it-1');
    expect(document.querySelector('.journey-page')).not.toBeNull();

    await pickStop('To', 'Koper');

    expect(router.currentRoute.value.name).toBe('plan');
    expect(document.querySelector('.journey-page')).toBeNull();
    window.sessionStorage.clear();
  });

  describe('on a narrow screen', () => {
    beforeEach(() => {
      vi.stubGlobal('innerWidth', 400);
    });

    it('goes from the form to the results with a summary of the search, and back', async () => {
      const { router } = await renderApp();
      expect(document.querySelector('.plan-page--wide')).toBeNull();
      await pickStop('To', 'Koper');

      button('Find journeys').click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/plan?view=list');
      expect(shown('.journey-form')).toBe(false);
      expect(document.querySelector('.search-summary-text')?.textContent).toBe('Ljubljana → Koper, leave now');
      expect(document.activeElement?.textContent?.trim()).toBe('Journeys');
      expect(liveText()).toBe('List: Journeys');

      button('Change').click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/plan');
      expect(shown('.journey-form')).toBe(true);
      expect(document.querySelector('.search-summary')).toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe('Plan a journey');
    });

    it('summarises a journey at a chosen time in the zone of From', async () => {
      const browserZone = process.env.TZ;
      process.env.TZ = 'Europe/Ljubljana';
      try {
        vi.setSystemTime(new Date('2026-11-27T09:41:00Z'));
        mockNearby([{ ...LJUBLJANA, time_zone: 'Europe/London' }]);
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

    it('stays on the form without To', async () => {
      const { router } = await renderApp();

      button('Find journeys').click();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/plan');
      expect(shown('.journey-form')).toBe(true);
    });

    it('shows the form for a results address while From is not known', async () => {
      mockGeolocation('pending');
      const { router } = await renderApp('/plan?view=list');

      expect(router.currentRoute.value.fullPath).toBe('/plan?view=list');
      expect(shown('.journey-form')).toBe(true);
      expect(document.querySelector('.search-summary')).toBeNull();
    });

    it('shows the details alone, and returns to the results with the browser Back', async () => {
      const { router } = await renderApp();
      await pickStop('To', 'Koper');
      button('Find journeys').click();
      await settle();

      document.querySelector<HTMLButtonElement>('.journey-card-content button[aria-label="Details"]')!.click();
      await arrive(router, '/plan/journey?id=it-1');

      expect(shown('.journey-form')).toBe(false);
      expect(document.querySelector('.search-summary')).toBeNull();
      expect(document.querySelector('.journey-page')).not.toBeNull();

      router.back();
      await settle();

      expect(router.currentRoute.value.fullPath).toBe('/plan?view=list');
      expect(document.querySelector('.search-summary')).not.toBeNull();
    });
  });
});
