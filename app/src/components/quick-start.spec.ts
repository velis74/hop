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
    const { wrapper, router } = await render({ position: POSITION, located: true, locationFailure: null });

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
    const { wrapper } = await render({ position: POSITION, located: true, locationFailure: null });

    expect(requests).toHaveLength(1);
    expect(wrapper.get('h3').text()).toBe('Nearby stops');
    expect(wrapper.findAll('li a').map((item) => item.attributes('aria-label'))).toContain('Kolodvor, Bus, 144 m');
    expect(wrapper.find(TEXT_INPUT).exists()).toBe(false);
    expect(button(wrapper, 'Use my location')).toBeUndefined();
  });

  it('says that stops are being found while the location is read', async () => {
    const { wrapper } = await render({ position: null, located: false, locationFailure: null });

    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(wrapper.find(TEXT_INPUT).exists()).toBe(false);
  });

  it.each([
    ['the device found no position', { located: true, locationFailure: 'unavailable' }],
    ['the location was read without a position', { located: true, locationFailure: null }],
  ])('offers a stop search and the location again when %s', async (_, state) => {
    const { wrapper } = await render({ position: null, ...state });

    expect(wrapper.find('h3').exists()).toBe(false);
    expect(wrapper.get('.quick-start-find label').text()).toBe('Find a stop');
    const locate = button(wrapper, 'Use my location')!;
    await locate.trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);
  });

  it.each([
    ['unavailable', 'The device could not find your location. Find a stop by name.'],
    ['timeout', 'Finding your location took too long. Find a stop by name.'],
  ])('says why there is no position (%s) next to "Use my location"', async (failure, message) => {
    const { wrapper } = await render({ position: null, located: true, locationFailure: failure });

    expect(wrapper.text()).toContain(message);
    expect(button(wrapper, 'Use my location')).toBeDefined();
  });

  it.each([
    [
      'denied',
      'Location access is turned off for this page. Find a stop by name, or allow location in the browser settings.',
    ],
    ['insecure', 'The browser gives a location only to pages served over HTTPS. Find a stop by name.'],
    ['unsupported', 'This device gives no location. Find a stop by name.'],
  ])('says why there is no position (%s), without "Use my location"', async (failure, message) => {
    const { wrapper } = await render({ position: null, located: true, locationFailure: failure });

    expect(wrapper.text()).toContain(message);
    expect(wrapper.get('.quick-start-find label').text()).toBe('Find a stop');
    expect(button(wrapper, 'Use my location')).toBeUndefined();
  });

  it('moves focus to the heading on "Use my location" and says why the next attempt failed', async () => {
    const { wrapper } = await render({ position: null, located: true, locationFailure: 'timeout' });

    await button(wrapper, 'Use my location')!.trigger('click');
    expect(wrapper.emitted('locate')).toHaveLength(1);
    const heading = wrapper.get('h2').element;
    expect(document.activeElement).toBe(heading);

    await wrapper.setProps({ located: false, locationFailure: null });
    expect(wrapper.text()).toContain('Finding stops near you…');
    expect(document.activeElement).toBe(heading);

    await wrapper.setProps({ located: true, locationFailure: 'denied' });
    expect(wrapper.text()).toContain('Location access is turned off for this page.');
    expect(document.activeElement).toBe(heading);
  });

  it('keeps the stop search and its text when a position arrives while the rider types', async () => {
    mockApi('get', '/stops', [LJUBLJANA]);
    mockApi('get', '/stops/nearby', [
      { id: 'si:3', name: 'Kolodvor', lat: 46.05, lon: 14.51, modes: ['bus'], distance_m: 144 },
    ]);
    const { wrapper } = await render({ position: null, located: true, locationFailure: null });

    const input = wrapper.get<HTMLInputElement>(`.quick-start-find ${TEXT_INPUT}`);
    input.element.focus();
    await input.setValue('Lju');
    await wrapper.setProps({ position: POSITION });
    await flushPromises();

    const kept = wrapper.get<HTMLInputElement>(`.quick-start-find ${TEXT_INPUT}`);
    expect(kept.element).toBe(input.element);
    expect(kept.element.value).toBe('Lju');
    expect(document.activeElement).toBe(input.element);
    expect(wrapper.get('h3').text()).toBe('Nearby stops');
    expect(button(wrapper, 'Use my location')).toBeUndefined();
  });

  it('opens the departures of the stop chosen in the search', async () => {
    mockApi('get', '/stops', [LJUBLJANA]);
    const { wrapper, router } = await render({ position: null, located: true, locationFailure: 'denied' });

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
