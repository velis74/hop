import { describe, expect, it } from 'vitest';

import { flushPromises, HttpResponse, mockApi, mountApp } from '../test-utils';

import PlaceSearch from './place-search.vue';

const BLED_TOWN = {
  kind: 'place',
  id: 'node/862116228',
  name: 'Bled',
  area: 'Bled',
  lat: 46.36842,
  lon: 14.11006,
  time_zone: 'Europe/Ljubljana',
  modes: [],
};
const BLED_STOP = {
  kind: 'stop',
  id: 'ijpp_1123395',
  name: 'Bled',
  area: 'Bled',
  lat: 46.37127,
  lon: 14.10696,
  time_zone: 'Europe/Ljubljana',
  modes: ['bus'],
};
const LESCE_BLED = {
  kind: 'stop',
  id: 'ijpp_1122816',
  name: 'Lesce-Bled',
  area: 'Radovljica',
  lat: 46.36032,
  lon: 14.15786,
  time_zone: 'Europe/Ljubljana',
  modes: ['rail'],
};
const ADDRESS = {
  kind: 'address',
  id: null,
  name: 'Ljubljanska cesta 5',
  area: null,
  lat: 46.36882,
  lon: 14.11038,
  time_zone: 'Europe/Ljubljana',
  modes: [],
};
const NEAR_STOP = { ...BLED_STOP, distance_m: 310 };

const DEBOUNCE_MS = 250;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function render(props: Record<string, unknown> = {}) {
  const { wrapper } = await mountApp(PlaceSearch, { props });
  const input = wrapper.get<HTMLInputElement>('input:not([type="hidden"])');
  return { wrapper, input };
}

/** Types into the field and waits until the search has been answered. */
async function type(input: Awaited<ReturnType<typeof render>>['input'], text: string) {
  await input.trigger('focus');
  await input.setValue(text);
  await wait(DEBOUNCE_MS + 20);
  await flushPromises();
}

function optionItems(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>('.v-overlay-container .v-list-item')];
}

function options(): string[] {
  return optionItems().map((item) => (item.textContent ?? '').trim());
}

function described(input: Awaited<ReturnType<typeof render>>['input']): (string | undefined)[] {
  return (input.attributes('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim());
}

async function pick(text: string) {
  optionItems()
    .find((item) => item.textContent?.includes(text))!
    .click();
  await flushPromises();
  await wait(20);
  await flushPromises();
}

describe('PlaceSearch', () => {
  it('is the field "Add a stay" with a hint', async () => {
    const { wrapper, input } = await render();

    expect(wrapper.get('label').text()).toBe('Add a stay');
    expect(described(input)).toContain('Type at least two letters of a place name, or coordinates.');
  });

  it('searches the typed name near the given position and offers the places found', async () => {
    const requests = mockApi('get', '/places', [BLED_TOWN, BLED_STOP, LESCE_BLED, ADDRESS]);
    const { input } = await render({ bias: { lat: 46.2, lon: 14.3 } });

    await type(input, ' Bl ');

    expect(requests.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { q: 'Bl', lat: '46.2', lon: '14.3' },
    ]);
    // The area is left out where it is the name; the kind is always there.
    expect(options()).toEqual([
      'Bled, Town or place',
      'Bled, Stop',
      'Lesce-Bled, Radovljica, Stop',
      'Ljubljanska cesta 5, Address',
    ]);
  });

  it('names each option "<name>, <area>, <kind>"', async () => {
    mockApi('get', '/places', [BLED_TOWN, LESCE_BLED]);
    const { input } = await render();

    await type(input, 'Bled');

    expect(optionItems().map((item) => item.getAttribute('aria-label'))).toEqual([
      'Bled, Town or place',
      'Lesce-Bled, Radovljica, Stop',
    ]);
    // The visible text, words apart, is part of the name (WCAG 2.5.3).
    const visible = optionItems().map((item) => {
      const copy = item.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.d-sr-only').forEach((hidden) => hidden.remove());
      return copy.querySelector('.v-list-item-title')?.textContent;
    });
    expect(visible).toEqual(['Bled Town or place', 'Lesce-Bled Radovljica, Stop']);
  });

  it('searches without a position when it has none', async () => {
    const requests = mockApi('get', '/places', []);
    const { input } = await render();

    await type(input, 'Bled');

    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ q: 'Bled' });
  });

  it('does not search fewer than two letters', async () => {
    const requests = mockApi('get', '/places', [BLED_TOWN]);
    const { input } = await render();

    await type(input, 'B');

    expect(requests).toHaveLength(0);
    expect(options()).toEqual(['Type at least two letters of a place name, or coordinates.']);
  });

  it('says so when no place matches or the search fails', async () => {
    mockApi('get', '/places', []);
    const { input } = await render();
    await type(input, 'Xyz');
    expect(options()).toEqual(['No places found.']);

    mockApi('get', '/places', () => HttpResponse.error());
    await type(input, 'Xyzw');
    expect(options()).toEqual(['No places found.']);
  });

  it.each([
    ['46.1, 14.2', 'Place at 46.1000, 14.2000, Map point'],
    ['46,1; 14,2', 'Place at 46.1000, 14.2000, Map point'],
  ])('offers the single map point of the typed coordinates %j without searching', async (text, option) => {
    const requests = mockApi('get', '/places', [BLED_TOWN]);
    const { input } = await render();

    await type(input, text);

    expect(requests).toHaveLength(0);
    expect(options()).toEqual([option]);
    expect(optionItems()[0].getAttribute('aria-label')).toBe(option);
  });

  it('adds a stop as a stop stay and empties the field, keeping focus in it', async () => {
    mockApi('get', '/places', [BLED_STOP]);
    const nearby = mockApi('get', '/stops/nearby', []);
    const { wrapper, input } = await render();
    await type(input, 'Bled');

    await pick('Bled');

    expect(wrapper.emitted('choose')).toMatchObject([
      [
        {
          name: 'Bled',
          kind: 'stop',
          lat: BLED_STOP.lat,
          lon: BLED_STOP.lon,
          timeZone: 'Europe/Ljubljana',
          stop: {
            id: 'ijpp_1123395',
            name: 'Bled',
            lat: BLED_STOP.lat,
            lon: BLED_STOP.lon,
            modes: ['bus'],
            time_zone: 'Europe/Ljubljana',
          },
        },
      ],
    ]);
    expect(nearby).toHaveLength(0);
    expect(input.element.value).toBe('');
    expect(wrapper.find('.v-autocomplete .v-chip').exists()).toBe(false);
    expect(document.activeElement).toBe(input.element);
  });

  it('adds a town with its nearest stop within 1000 m', async () => {
    mockApi('get', '/places', [BLED_TOWN]);
    const nearby = mockApi('get', '/stops/nearby', [NEAR_STOP]);
    const { wrapper, input } = await render();
    await type(input, 'Bled');

    await pick('Town or place');

    const [[draft]] = wrapper.emitted('choose') as [[Record<string, unknown>]];
    expect(draft).toMatchObject({ name: 'Bled', kind: 'place', lat: BLED_TOWN.lat, lon: BLED_TOWN.lon });
    expect(draft.stop).toMatchObject({ id: 'ijpp_1123395', name: 'Bled' });
    expect(draft.stop).not.toHaveProperty('distance_m');
    expect(nearby.map((request) => request.url.searchParams.get('radius_m'))).toEqual(['1000']);
  });

  it('adds an address without a stop when none is within 5000 m', async () => {
    mockApi('get', '/places', [ADDRESS]);
    const nearby = mockApi('get', '/stops/nearby', []);
    const { wrapper, input } = await render();
    await type(input, 'Ljubljanska 5');

    await pick('Ljubljanska cesta 5');

    const [[draft]] = wrapper.emitted('choose') as [[Record<string, unknown>]];
    expect(draft).toMatchObject({ name: 'Ljubljanska cesta 5', kind: 'address', stop: null });
    expect(nearby.map((request) => request.url.searchParams.get('radius_m'))).toEqual(['1000', '5000']);
  });

  it('adds typed coordinates as a map click there would: the stop within 50 m', async () => {
    const reverse = mockApi('get', '/places/reverse', [{ ...BLED_STOP, distance_m: 20 }]);
    const { wrapper, input } = await render();
    await type(input, '46.3713, 14.1070');

    await pick('Map point');

    expect(Object.fromEntries(reverse[0].url.searchParams)).toEqual({ lat: '46.3713', lon: '14.107' });
    const [[draft]] = wrapper.emitted('choose') as [[Record<string, unknown>]];
    expect(draft).toMatchObject({ name: 'Bled', kind: 'stop', stop: { id: 'ijpp_1123395' } });
  });

  it('names typed coordinates without a place near them "Place at <lat>, <lon>"', async () => {
    mockApi('get', '/places/reverse', []);
    mockApi('get', '/stops/nearby', []);
    const { wrapper, input } = await render();
    await type(input, '43.5, 13.5');

    await pick('Map point');

    const [[draft]] = wrapper.emitted('choose') as [[Record<string, unknown>]];
    expect(draft).toMatchObject({ name: 'Place at 43.5000, 13.5000', kind: 'point', lat: 43.5, lon: 13.5, stop: null });
  });

  it('is disabled with the given description when asked to', async () => {
    const { input } = await render({ enabled: false, disabledHint: 'A journey holds at most 30 stays.' });

    expect(input.element.disabled).toBe(true);
    expect(described(input)).toContain('A journey holds at most 30 stays.');
  });

  it('takes focus when asked to and leaves it alone by default', async () => {
    const first = await render();
    expect(document.activeElement).not.toBe(first.input.element);
    first.wrapper.unmount();

    const { input } = await render({ autofocus: true });
    expect(document.activeElement).toBe(input.element);
  });
});
