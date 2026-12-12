import { describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';
import type { Router, RouteRecordRaw } from 'vue-router';

import { flushPromises, mockApi, mountApp, TEXT_INPUT } from '../test-utils';

import QuickStart from './quick-start.vue';

const Blank = defineComponent({ render: () => null });
const ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: Blank },
  { path: '/departures', name: 'departures', component: Blank },
  { path: '/plan', name: 'plan', component: Blank },
  { path: '/routes', name: 'routes', component: Blank },
];

const POSITION = { lat: 46.0584, lon: 14.5127 };
const LJUBLJANA = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: ['rail', 'bus'] };
const DEBOUNCE_MS = 250;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits until the router is at the route `name`: the open menu's back-button guard delays a navigation by a timer. */
async function arrive(router: Router, name: string): Promise<void> {
  for (let attempt = 0; attempt < 100 && router.currentRoute.value.name !== name; attempt += 1) await wait(10);
}

async function render(props: Record<string, unknown>) {
  const { wrapper, router } = await mountApp(QuickStart, { props, routes: ROUTES });
  await flushPromises();
  return { wrapper, router };
}

type Wrapper = Awaited<ReturnType<typeof render>>['wrapper'];

function link(wrapper: Wrapper, text: string) {
  return wrapper.findAll('a').find((candidate) => candidate.text() === text)!;
}

function button(wrapper: Wrapper, text: string) {
  return wrapper.findAll('button').find((candidate) => candidate.text() === text);
}

describe('QuickStart', () => {
  it('is a region "Start here" with the intro and links to plan a journey and to save a route', async () => {
    mockApi('get', '/stops/nearby', []);
    const { wrapper, router } = await render({ position: POSITION, located: true, locationFailed: false });

    const heading = wrapper.get('h2');
    expect(heading.text()).toBe('Start here');
    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(wrapper.text()).toContain('Pick a stop and see what leaves.');
    expect(link(wrapper, 'Plan a journey').attributes('href')).toBe(router.resolve({ name: 'plan' }).href);
    expect(link(wrapper, 'Save a route you ride often').attributes('href')).toBe(
      router.resolve({ name: 'routes' }).href,
    );
  });

  it('shows the nearby stops under their own level 3 heading when the position is known', async () => {
    const requests = mockApi('get', '/stops/nearby', [
      { id: 'si:3', name: 'Kolodvor', lat: 46.05, lon: 14.51, modes: ['bus'], distance_m: 144 },
    ]);
    const { wrapper } = await render({ position: POSITION, located: true, locationFailed: false });

    expect(requests).toHaveLength(1);
    expect(wrapper.get('h3').text()).toBe('Nearby stops');
    expect(wrapper.findAll('li a').map((item) => item.attributes('aria-label'))).toContain('Kolodvor, Bus, 144 m');
    expect(wrapper.find(TEXT_INPUT).exists()).toBe(false);
    expect(button(wrapper, 'Use my location')).toBeUndefined();
  });

  it('says that stops are being found while the location is read', async () => {
    const { wrapper } = await render({ position: null, located: false, locationFailed: false });

    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(wrapper.find(TEXT_INPUT).exists()).toBe(false);
  });

  it.each([
    ['the location failed', { located: false, locationFailed: true }],
    ['the location was read without a position', { located: true, locationFailed: false }],
  ])('offers a stop search and the location again when %s', async (_, state) => {
    const { wrapper } = await render({ position: null, ...state });

    expect(wrapper.find('h3').exists()).toBe(false);
    expect(wrapper.get('.quick-start-find label').text()).toBe('Find a stop');
    const locate = button(wrapper, 'Use my location')!;
    await locate.trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);
  });

  it('opens the departures of the stop chosen in the search', async () => {
    mockApi('get', '/stops', [LJUBLJANA]);
    const { wrapper, router } = await render({ position: null, located: true, locationFailed: true });

    const input = wrapper.get<HTMLInputElement>(`.quick-start-find ${TEXT_INPUT}`);
    await input.trigger('focus');
    await input.setValue('Lj');
    await wait(DEBOUNCE_MS + 30);
    await flushPromises();
    const option = document.body.querySelector<HTMLElement>('.v-overlay-container .v-list-item');
    expect(option).not.toBeNull();
    option!.click();
    await arrive(router, 'departures');

    expect(router.currentRoute.value.name).toBe('departures');
    expect(router.currentRoute.value.query).toEqual({ stop: 'si:1' });
  });
});
