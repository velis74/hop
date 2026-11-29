import { describe, expect, it } from 'vitest';

import { usePreferencesStore } from '../stores/preferences';
import { ROUTES_KEY, type SavedRoute, useRoutesStore } from '../stores/routes';
import { journeysPage } from '../test-journeys';
import { flushPromises, mockApi, mountApp } from '../test-utils';

import RouteCards from './route-cards.vue';

const POSITION = { lat: 46.0584, lon: 14.5127 };

function stop(id: string, name: string, lat: number, lon: number) {
  return { id, name, lat, lon, modes: [] };
}

const KRANJ = stop('ijpp_1122811', 'Kranj', 46.238955, 14.348073);
const LJUBLJANA = stop('ijpp_1122804', 'Ljubljana', 46.058509, 14.512924);
const LESCE = stop('ijpp_1122816', 'Lesce-Bled', 46.360324, 14.157865);
const MARIBOR = stop('ijpp_1122913', 'Maribor', 46.562224, 15.658327);
const PTUJ = stop('ijpp_1122907', 'Ptuj', 46.422304, 15.878913);

const R1: SavedRoute = { id: 'r1', name: 'Kranj – Ljubljana', from: KRANJ, to: LJUBLJANA };
const R2: SavedRoute = { id: 'r2', name: 'Kranj – Lesce-Bled', from: KRANJ, to: LESCE };
const R4: SavedRoute = { id: 'r4', name: 'Maribor – Ptuj', from: MARIBOR, to: PTUJ };

function seed(routes: SavedRoute[], radius?: string): void {
  window.localStorage.setItem(ROUTES_KEY, JSON.stringify({ version: 1, routes }));
  if (radius) window.localStorage.setItem('hopwatch.routeRadius', radius);
}

async function render(props: Record<string, unknown>) {
  mockApi('get', '/journeys', journeysPage([]));
  const { wrapper } = await mountApp(RouteCards, { props });
  await flushPromises();
  return wrapper;
}

function headings(wrapper: { findAll(selector: string): { text(): string }[] }): string[] {
  return wrapper.findAll('h3').map((heading) => heading.text());
}

describe('RouteCards', () => {
  it('shows nothing without saved routes', async () => {
    const wrapper = await render({ position: POSITION, located: true });
    expect(wrapper.find('h2').exists()).toBe(false);
  });

  it('says that the cards are being chosen while the position is read', async () => {
    seed([R1]);
    const wrapper = await render({ position: null, located: false });
    expect(wrapper.get('h2').text()).toBe('My routes');
    expect(wrapper.text()).toContain('Choosing your route cards by your location…');
    expect(headings(wrapper)).toEqual([]);
  });

  it('shows the routes near the position, nearest first, from the nearer stop', async () => {
    seed([R2, R1]);
    const wrapper = await render({ position: POSITION, located: true });
    expect(headings(wrapper)).toEqual(['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
    expect(wrapper.findAll('[aria-live]')).toHaveLength(1);
    expect(wrapper.find('.route-cards-list [aria-live]').exists()).toBe(false);
  });

  it('offers every route when none is within the radius and focuses the first card', async () => {
    seed([R4], '100');
    const wrapper = await render({ position: POSITION, located: true });
    expect(wrapper.text()).toContain('None of your routes has a stop within 100 km of you.');
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Show all my routes')!;
    await button.trigger('click');
    await flushPromises();
    expect(headings(wrapper)).toEqual(['Maribor to Ptuj']);
    expect(document.activeElement).toBe(wrapper.get('h3').element);
  });

  it('shows every route in the saved direction without a position and stores a swap', async () => {
    seed([R1, R2, R4], '10');
    const wrapper = await render({ position: null, located: true });
    expect(headings(wrapper)).toEqual(['Kranj to Ljubljana', 'Kranj to Lesce-Bled', 'Maribor to Ptuj']);
    await wrapper.get('.route-card-swap').trigger('click');
    await flushPromises();
    expect(headings(wrapper)[0]).toBe('Ljubljana to Kranj');
    const stored = JSON.parse(window.localStorage.getItem(ROUTES_KEY)!).routes[0];
    expect([stored.from.id, stored.name]).toEqual([LJUBLJANA.id, 'Ljubljana – Kranj']);
  });

  it('leaves "Show all my routes" when the position, the distance or the routes change', async () => {
    seed([R4, R1], '10');
    const wrapper = await render({ position: { lat: 40, lon: 10 }, located: true });
    const showAll = () => wrapper.findAll('button').find((candidate) => candidate.text() === 'Show all my routes')!;
    await showAll().trigger('click');
    await flushPromises();
    expect(headings(wrapper)).toEqual(['Maribor to Ptuj', 'Kranj to Ljubljana']);

    await wrapper.setProps({ position: POSITION });
    await flushPromises();
    expect(headings(wrapper)).toEqual(['Ljubljana to Kranj']);

    await wrapper.setProps({ position: { lat: 40, lon: 10 } });
    await showAll().trigger('click');
    await flushPromises();
    usePreferencesStore().setRouteRadius('100');
    await flushPromises();
    expect(headings(wrapper)).toEqual([]);
    expect(showAll().exists()).toBe(true);

    await showAll().trigger('click');
    await flushPromises();
    useRoutesStore().remove(R4.id);
    await flushPromises();
    expect(showAll().exists()).toBe(true);
  });
});
