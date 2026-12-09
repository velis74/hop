import { describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, ref } from 'vue';
import { useTheme } from 'vuetify';

import { MAP_PALETTES } from '../composables/journey-map-style';
import { alternative, journey, stay } from '../journeys/test-data';
import type { Journey } from '../journeys/types';
import { flushPromises, maplibreFake, mockApi, mountApp } from '../test-utils';

import { JOURNEY_EDITOR, type JourneyEditor } from './journey-editor-context';
import JourneyMap from './journey-map.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

function editorFor(value: Journey, options: { staysFull?: boolean } = {}) {
  const shown = ref(value);
  const editor: JourneyEditor = {
    journey: computed(() => shown.value),
    readOnly: computed(() => false),
    staysFull: computed(() => options.staysFull ?? false),
    problems: computed(() => new Map()),
    alternativeName: (id) => (id === 'a1' ? 'Via Radovljica' : id),
    addPlace: vi.fn(async () => undefined),
    editStay: vi.fn(async () => undefined),
    moveStay: vi.fn(async () => undefined),
    removeStay: vi.fn(async () => undefined),
    skipStay: vi.fn(async () => undefined),
    findConnection: vi.fn(),
    markTransport: vi.fn(async () => undefined),
    removeTransport: vi.fn(async () => undefined),
    editRidePlan: vi.fn(async () => undefined),
    applyAlternative: vi.fn(async () => undefined),
    removeAlternative: vi.fn(async () => undefined),
    classifyConnection: vi.fn(async () => undefined),
    removeConnection: vi.fn(async () => undefined),
    showStay: vi.fn(),
    showAlternative: vi.fn(),
  };
  return { editor, shown };
}

function sample(): Journey {
  return journey([stay('ljubljana'), stay('kranj'), stay('lesce')], [], {
    alternatives: [alternative('a1', 'kranj', 'lesce', [stay('radovljica')])],
  });
}

async function render(value: Journey = sample(), options: { staysFull?: boolean } = {}) {
  const { editor, shown } = editorFor(value, options);
  const theme: { value?: ReturnType<typeof useTheme> } = {};
  const Host = defineComponent({
    provide: { [JOURNEY_EDITOR as symbol]: editor },
    setup() {
      theme.value = useTheme();
    },
    render: () => h(JourneyMap),
  });
  const mounted = await mountApp(Host);
  await flushPromises();
  return { ...mounted, editor, shown, theme: theme.value! };
}

function markers(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button.journey-map-marker')];
}

function popup(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.journey-map-popup[role="dialog"]');
}

function popupName(): string | null | undefined {
  const element = popup();
  return element && document.getElementById(element.getAttribute('aria-labelledby')!)?.textContent;
}

function popupButton(text: string): HTMLButtonElement | undefined {
  return [...(popup()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (button) => button.textContent?.trim() === text,
  );
}

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flushPromises();
  }
}

describe('JourneyMap', () => {
  it('is the region "Journey map" whose text says the list is its text version', async () => {
    const { wrapper } = await render();

    const region = wrapper.get('section');
    expect(region.attributes('aria-label')).toBe('Journey map');
    const description = document.getElementById(region.attributes('aria-describedby')!);
    expect(description?.textContent?.trim()).toBe(
      'Map of the journey Test journey. The list of stays and sections is the text version of this map.',
    );
  });

  it('marks main stays with numbered buttons and alternative stays with hollow ones', async () => {
    await render();

    expect(markers().map((button) => [button.getAttribute('aria-label'), button.textContent])).toEqual([
      ['Stay 1: Ljubljana', '1'],
      ['Stay 2: Kranj', '2'],
      ['Stay 3: Lesce-Bled', '3'],
      ['Via Radovljica: Radovljica', ''],
    ]);
    expect(markers()[3].classList.contains('journey-map-marker--alternative')).toBe(true);
  });

  it('draws lines with a white casing and fits all stays when it opens', async () => {
    await render();

    const [map] = maplibreFake.maps;
    const casing = map.layers.find((layer) => layer.id === 'journey-casing')!;
    expect(casing.paint['line-color']).toBe('#ffffff');
    expect(map.layers.map((layer) => layer.id)).toEqual(
      expect.arrayContaining(['journey-ride', 'journey-walk', 'journey-missing', 'journey-alternative']),
    );
    expect(map.fits).toHaveLength(1);
    expect(map.fits[0].options).toMatchObject({ padding: 40, maxZoom: 14 });
  });

  it('fits the view again after a stay is added, and keeps it on other changes', async () => {
    const { shown } = await render();
    const [map] = maplibreFake.maps;

    shown.value = { ...shown.value, name: 'Renamed' };
    await flushPromises();
    expect(map.fits).toHaveLength(1);

    shown.value = { ...shown.value, stays: [...shown.value.stays, stay('bled')] };
    await flushPromises();
    expect(map.fits).toHaveLength(2);
  });

  it('opens a popup named by the stay with its buttons; Escape closes it and focus returns to the marker', async () => {
    const { editor } = await render();
    const marker = markers()[1];

    marker.click();
    await settle();

    expect(popupName()).toBe('Kranj');
    expect(popup()?.textContent).toContain('Show in the list');
    expect(document.activeElement).toBe(popupButton('Edit'));
    popup()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(markers()[1]);

    markers()[1].click();
    await settle();
    popupButton('Move down')!.click();
    await settle();
    expect(editor.moveStay).toHaveBeenCalledWith('kranj', 'down');
    expect(popup()).toBeNull();
  });

  it('disables moving the first stay up and skipping the first and last stay in their popups', async () => {
    await render();

    markers()[0].click();
    await settle();

    expect(popupButton('Move up')?.disabled).toBe(true);
    expect(popupButton('Skip')?.disabled).toBe(true);
    expect(popupButton('Move down')?.disabled).toBe(false);
  });

  it('moves focus to the stay in the list from "Show in the list"', async () => {
    const { editor } = await render();

    markers()[3].click();
    await settle();
    expect(popupName()).toBe('Radovljica');
    expect(popupButton('Move up')).toBeUndefined();
    popupButton('Show in the list')!.click();
    await settle();

    expect(editor.showStay).toHaveBeenCalledWith('radovljica');
  });

  it('passes the stay to every action of its popup', async () => {
    const { editor } = await render();

    for (const [label, action, args] of [
      ['Edit', editor.editStay, ['kranj']],
      ['Move up', editor.moveStay, ['kranj', 'up']],
      ['Move down', editor.moveStay, ['kranj', 'down']],
      ['Remove', editor.removeStay, ['kranj']],
      ['Skip', editor.skipStay, ['kranj']],
      ['Show in the list', editor.showStay, ['kranj']],
    ] as const) {
      markers()[1].click();
      await settle();
      popupButton(label)!.click();
      await settle();
      expect(action).toHaveBeenLastCalledWith(...args);
    }
  });

  it('passes the alternative to Apply, Remove and "Show in the list" of its popup', async () => {
    const { wrapper, editor } = await render();
    const [map] = maplibreFake.maps;
    (map as unknown as { queryRenderedFeatures: () => unknown[] }).queryRenderedFeatures = () => [
      { properties: { alternativeId: 'a1' } },
    ];
    const click = async () => {
      map.fire('click', {
        lngLat: { lng: 14.18, lat: 46.34 },
        point: { x: 10, y: 10 },
        originalEvent: { target: wrapper.get('.journey-map-canvas').element },
      });
      await settle();
    };

    for (const [label, action] of [
      ['Apply', editor.applyAlternative],
      ['Remove', editor.removeAlternative],
      ['Show in the list', editor.showAlternative],
    ] as const) {
      await click();
      expect(popupName()).toBe('Via Radovljica');
      popupButton(label)!.click();
      await settle();
      expect(action).toHaveBeenLastCalledWith('a1');
      expect(popup()).toBeNull();
    }
  });

  it('returns focus to the redrawn marker when the popup closes after the journey changed', async () => {
    const { shown } = await render();

    markers()[1].click();
    await settle();
    shown.value = { ...shown.value };
    await settle();
    popupButton('Close')!.click();
    await settle();

    expect(document.activeElement).toBe(markers()[1]);
    expect(markers()[1].isConnected).toBe(true);
  });

  it('moves the open popup with the map', async () => {
    await render();
    const [map] = maplibreFake.maps;
    let x = 20;
    (map as unknown as { project: () => { x: number; y: number } }).project = () => ({ x, y: 20 });
    const canvas = document.querySelector<HTMLElement>('.journey-map-canvas')!;
    Object.defineProperty(canvas, 'clientWidth', { value: 600 });
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });

    markers()[1].click();
    await settle();
    expect(popup()!.style.left).toBe('32px');
    x = 60;
    map.fire('move', {});
    await settle();

    expect(popup()!.style.left).toBe('72px');
  });

  it('offers a clicked point as a stay, named by the place found there', async () => {
    mockApi('get', '/places/reverse', [
      {
        kind: 'place',
        id: 'node/1',
        name: 'Zgornje Gorje',
        area: 'Gorje',
        lat: 46.38,
        lon: 14.07,
        time_zone: 'Europe/Ljubljana',
        modes: [],
        distance_m: 120,
      },
    ]);
    mockApi('get', '/stops/nearby', []);
    const { wrapper, editor } = await render();

    maplibreFake.maps[0].fire('click', {
      lngLat: { lng: 14.07, lat: 46.38 },
      point: { x: 10, y: 10 },
      originalEvent: { target: wrapper.get('.journey-map-canvas').element },
    });
    await settle();

    expect(popupName()).toBe('Add a stay here');
    expect(popup()?.textContent).toContain('Gorje');
    expect(document.getElementById(wrapper.get('section').attributes('aria-describedby')!)?.textContent).toContain(
      'Choose how to add this place, or press Escape.',
    );
    popupButton('Add as stay')!.click();
    await settle();

    expect(editor.addPlace).toHaveBeenCalledWith(expect.objectContaining({ name: 'Gorje', kind: 'point' }), 'stay');
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(wrapper.get('section').element);
  });

  it('ignores a map click while the style of another theme loads', async () => {
    const { wrapper, theme } = await render();
    const [map] = maplibreFake.maps;
    theme.change('dark');
    await flushPromises();

    map.fire('click', {
      lngLat: { lng: 14.07, lat: 46.38 },
      point: { x: 10, y: 10 },
      originalEvent: { target: wrapper.get('.journey-map-canvas').element },
    });
    await settle();

    expect(popup()).toBeNull();
  });

  it('offers only Cancel on a map click when the journey holds 30 stays', async () => {
    const { wrapper } = await render(sample(), { staysFull: true });

    maplibreFake.maps[0].fire('click', {
      lngLat: { lng: 14.07, lat: 46.38 },
      point: { x: 10, y: 10 },
      originalEvent: { target: wrapper.get('.journey-map-canvas').element },
    });
    await settle();

    expect(popup()?.textContent).toContain('A journey holds at most 30 stays.');
    expect([...popup()!.querySelectorAll('button')].map((button) => button.textContent?.trim())).toEqual(['Cancel']);
  });

  it('draws on the dark tiles in the dark theme, with a black casing, and colours the legend alike', async () => {
    const { wrapper, theme } = await render(
      journey([stay('ljubljana'), stay('kranj')], [null], {
        alternatives: [alternative('a1', 'ljubljana', 'kranj', [stay('radovljica')])],
      }),
    );
    const [map] = maplibreFake.maps;
    const colours = () =>
      (map.getSource('journey-lines')!.data as { features: { properties: { colour: string } }[] }).features.map(
        (feature) => feature.properties.colour,
      );
    const casing = () => map.layers.find((layer) => layer.id === 'journey-casing')!.paint['line-color'];
    const legendStrokes = () =>
      wrapper.findAll('.journey-map-legend-line line').map((line) => line.attributes('stroke'));
    expect(new Set(colours())).toEqual(new Set([MAP_PALETTES.light.missing, MAP_PALETTES.light.alternative]));

    theme.change('dark');
    await flushPromises();
    expect(map.styles.map((entry) => entry.style)).toEqual(['https://tiles.openfreemap.org/styles/liberty']);
    map.loadNewStyle();
    await flushPromises();

    expect(new Set(colours())).toEqual(new Set([MAP_PALETTES.dark.missing, MAP_PALETTES.dark.alternative]));
    expect(casing()).toBe(MAP_PALETTES.dark.casing);
    expect(legendStrokes().slice(0, 2)).toEqual([MAP_PALETTES.dark.casing, MAP_PALETTES.dark.rail]);
  });

  it('lists every line and marker style in the legend', async () => {
    const { wrapper } = await render();

    const legend = wrapper.get('ul[aria-label="Map legend"]');
    expect(legend.findAll('li').map((item) => item.text())).toEqual([
      'Stay',
      'Alternative stay',
      'Rail',
      'Bus',
      'Tram',
      'Other ride',
      'Walk or hike',
      'Other transport',
      'Missing transport',
      'Alternative route',
    ]);
  });
});
