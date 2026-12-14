import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { RouterView } from 'vue-router';

import { plannerJourney, seedJourneys } from '../test-journey-planner';
import { itinerary, journeysPage, trip } from '../test-journeys';
import { APP_ROUTES, flushPromises, mockApi, mockGeolocation, mountApp } from '../test-utils';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

const HERE = { lat: 46.0569, lon: 14.5058 };
const NEARBY = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: ['rail'], distance_m: 150 };

const Root = defineComponent(() => () => h(RouterView));

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await wait(5);
    await flushPromises();
  }
}

async function arrive(router: { currentRoute: { value: { fullPath: string } } }, path: string): Promise<void> {
  for (let attempt = 0; attempt < 200 && router.currentRoute.value.fullPath !== path; attempt += 1) await wait(10);
  await settle();
}

async function renderApp(route: string) {
  const mounted = await mountApp(Root, { routes: APP_ROUTES, route });
  await settle();
  return mounted;
}

function stopFieldText(label: string): string {
  const field = [...document.body.querySelectorAll('.v-autocomplete')].find(
    (candidate) => candidate.querySelector('label')?.textContent?.trim() === label,
  );
  return field?.textContent ?? '';
}

function buttons(text: string): HTMLButtonElement[] {
  return [...document.body.querySelectorAll<HTMLButtonElement>('button')].filter(
    (candidate) => candidate.textContent?.trim() === text && !candidate.closest('.df-grid-shadow-clip'),
  );
}

/** Selects the first journey of the results, which shows its legs and save buttons. */
async function selectFirstResult(): Promise<void> {
  [...document.body.querySelectorAll<HTMLButtonElement>('.journey-card-select')]
    .find((candidate) => !candidate.closest('.df-grid-shadow-clip'))!
    .click();
  await settle();
}

function bannerText(): string | null {
  return document.querySelector('section[aria-label="Finding transport"]')?.textContent ?? null;
}

describe('DeparturesPage finding transport for a journey section', () => {
  let journeyRequests: ReturnType<typeof mockApi>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-11-27T07:00:00Z'));
    mockGeolocation(HERE);
    mockApi('get', '/stops/nearby', [NEARBY]);
    mockApi('get', '/departures', []);
    journeyRequests = mockApi('get', '/journeys', journeysPage([itinerary()]));
    mockApi('get', '/trips/:id', trip());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plans between the stays\' stops at the from stay\'s departure, with the banner and "Use for"', async () => {
    seedJourneys([plannerJourney()]);
    const { router } = await renderApp('/departures?journey=j1&section=x1');

    expect(bannerText()).toContain('Finding transport for Coast and lakes: Ljubljana to Koper');
    expect(stopFieldText('From')).toContain('Ljubljana');
    expect(stopFieldText('To')).toContain('Koper');
    const params = Object.fromEntries(journeyRequests.at(-1)!.url.searchParams);
    expect(params).toMatchObject({
      from_stop_id: 'id:Ljubljana',
      to_stop_id: 'id:Koper',
      time: '2026-11-27T10:00:00+01:00',
    });
    expect(buttons('Use for Ljubljana to Koper')).toHaveLength(0);
    await selectFirstResult();
    expect(buttons('Use for Ljubljana to Koper')).toHaveLength(1);
    expect(buttons('Add to existing journey')).toHaveLength(1);
    expect(window.localStorage.getItem('hop.lastFrom')).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/departures?journey=j1&section=x1');
    // The save buttons of a result are shown with its legs once it is selected.
    expect(buttons('Save as my journey')).toHaveLength(1);
  });

  it('plans from the coordinates of a from stay without a stop, shown by its name', async () => {
    const journey = plannerJourney({ alternatives: [] });
    journey.stays = [journey.stays[2], journey.stays[0], journey.stays[1]];
    journey.sections = [
      { id: 'y1', fromStayId: 's3', toStayId: 's1', transport: null },
      { id: 'y2', fromStayId: 's1', toStayId: 's2', transport: null },
    ];
    seedJourneys([journey]);
    await renderApp('/departures?journey=j1&section=y1');

    expect(stopFieldText('From')).toContain('Bled');
    const params = Object.fromEntries(journeyRequests.at(-1)!.url.searchParams);
    expect(params).toMatchObject({ from_lat: '46.36917', from_lon: '14.11361', to_stop_id: 'id:Ljubljana' });
    expect(params.from_stop_id).toBeUndefined();
    await selectFirstResult();
    expect(buttons('Save route')).toHaveLength(1);
    expect(buttons('Save route')[0].closest('.journey-form')).toBeNull();
  });

  it('keeps the section in the address of the details, which also offer "Use for"', async () => {
    seedJourneys([plannerJourney()]);
    const { router } = await renderApp('/departures?journey=j1&section=x1');

    document.querySelector<HTMLButtonElement>('.journey-card-content button[aria-label="Details"]')!.click();
    await arrive(router, '/departures/journey?journey=j1&section=x1&id=it-1');

    expect(router.currentRoute.value.fullPath).toBe('/departures/journey?journey=j1&section=x1&id=it-1');
    expect(document.querySelector('.journey-page')?.textContent).toContain('Use for Ljubljana to Koper');
    expect(bannerText()).not.toBeNull();
  });

  it('shows nothing of a journey for an unknown journey', async () => {
    await renderApp('/departures?journey=nope&section=x1');
    expect(bannerText()).toBeNull();
    expect(buttons('Use for Ljubljana to Koper')).toHaveLength(0);
  });

  it('lists the results on a narrow screen', async () => {
    vi.stubGlobal('innerWidth', 400);
    seedJourneys([plannerJourney()]);
    const { router } = await renderApp('/departures?journey=j1&section=x1');

    expect(router.currentRoute.value.fullPath).toBe('/departures?journey=j1&section=x1&view=list');
    expect(document.querySelector('.search-summary')?.textContent).toContain('Ljubljana');
  });

  it('returns from details opened from the Overview to the Overview', async () => {
    window.sessionStorage.setItem('hop.detailsItinerary', JSON.stringify(itinerary()));
    const { router } = await renderApp('/departures/journey?id=it-1&return=overview');

    document.querySelector<HTMLButtonElement>('.back-to-list')!.click();

    // The Overview page loads lazily; the navigation ends once it has loaded.
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/'), { timeout: 5000 });
    window.sessionStorage.clear();
  });
});
