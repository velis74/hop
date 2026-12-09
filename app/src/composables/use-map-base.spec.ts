import type { TransformStyleFunction } from 'maplibre-gl';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, onMounted, ref } from 'vue';
import { useTheme } from 'vuetify';

import { usePreferencesStore } from '../stores/preferences';
import { flushPromises, maplibreFake, mountApp } from '../test-utils';

import { MAP_PALETTES } from './journey-map-style';
import { boundsOf, type LonLat, MAP_ATTRIBUTION, MAP_STYLE_URL, useMapBase, withAppLayers } from './use-map-base';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

type Base = ReturnType<typeof useMapBase>;

/** A component with a map at Bled; `base` is its composable. */
function host() {
  const exposed: {
    base?: Base;
    created?: Awaited<ReturnType<Base['createMap']>>;
    theme?: ReturnType<typeof useTheme>;
  } = {};
  const component = defineComponent(() => {
    const container = ref<HTMLElement | null>(null);
    exposed.base = useMapBase(container);
    exposed.theme = useTheme();
    onMounted(async () => {
      exposed.created = await exposed.base!.createMap([14.11, 46.37], 12);
    });
    return () => h('div', { ref: container, class: 'host-map' });
  });
  return { component, exposed };
}

function reducedMotion(reduce: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }) as MediaQueryList,
  );
}

describe('useMapBase', () => {
  it('creates the map with the app style and attribution, without keyboard handling, the canvas hidden', async () => {
    const { component, exposed } = host();
    const { wrapper } = await mountApp(component);
    await flushPromises();

    const [map] = maplibreFake.maps;
    expect(exposed.created?.map).toBe(map);
    expect(map.options).toMatchObject({
      style: MAP_STYLE_URL,
      center: [14.11, 46.37],
      zoom: 12,
      keyboard: false,
      fadeDuration: 300,
      attributionControl: { compact: false, customAttribution: MAP_ATTRIBUTION },
    });
    expect(map.options.container).toBe(wrapper.get('.host-map').element);
    const canvas = map.getCanvas();
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    expect(canvas.getAttribute('tabindex')).toBe('-1');
    expect(canvas.hasAttribute('role')).toBe(false);
    expect(maplibreFake.workerUrl).toBeTruthy();
  });

  it('fits and moves without animation in the simple experience and with reduced motion', async () => {
    setActivePinia(createPinia());
    usePreferencesStore().setExperience('simple');
    const { component, exposed } = host();
    await mountApp(component);
    await flushPromises();
    const [map] = maplibreFake.maps;
    expect(map.options.fadeDuration).toBe(0);

    reducedMotion(true);
    exposed.base!.fitPoints(map as never, [
      [14, 46],
      [15, 47],
    ]);
    exposed.base!.moveTo(map as never, { center: [14, 46], zoom: 10 });

    expect(map.fits.at(-1)).toEqual({
      bounds: [
        [14, 46],
        [15, 47],
      ],
      options: { padding: 40, animate: false },
    });
    expect(map.moves.at(-1)).toEqual({ kind: 'jumpTo', center: [14, 46], zoom: 10 });
  });

  it('animates in the lively experience without reduced motion', async () => {
    reducedMotion(false);
    const { component, exposed } = host();
    await mountApp(component);
    await flushPromises();
    const [map] = maplibreFake.maps;

    exposed.base!.moveTo(map as never, { center: [14, 46], zoom: 10 });

    expect(exposed.base!.animate()).toBe(true);
    expect(map.moves.at(-1)?.kind).toBe('easeTo');
  });

  it('gives no map without WebGL and removes the map when the component leaves the page', async () => {
    maplibreFake.failure = new Error('no WebGL');
    const failing = host();
    await mountApp(failing.component);
    await flushPromises();
    expect(failing.exposed.created).toBeNull();

    maplibreFake.failure = null;
    const { component } = host();
    const { wrapper } = await mountApp(component);
    await flushPromises();
    const [map] = maplibreFake.maps;
    wrapper.unmount();
    expect(map.removed).toBe(true);
  });

  it('changes to the style and palette of the theme, then lets the page colour its layers', async () => {
    const { component, exposed } = host();
    await mountApp(component);
    await flushPromises();
    const [map] = maplibreFake.maps;
    const recoloured: string[] = [];
    exposed.base!.onStyleChange(() => recoloured.push(exposed.base!.palette.value.rail));
    expect(exposed.base!.palette.value).toBe(MAP_PALETTES.light);

    exposed.theme!.change('dark');
    await flushPromises();

    expect(map.styles.map((entry) => entry.style)).toEqual([MAP_STYLE_URL]);
    expect(map.styles[0].options.transformStyle).toBe(map.options.transformStyle);
    // The dark theme shows the same style turned dark.
    const transform = map.options.transformStyle as TransformStyleFunction;
    const light = {
      version: 8 as const,
      sources: {},
      layers: [{ id: 'land', type: 'background' as const, paint: { 'background-color': '#f8f4f0' } }],
    };
    expect(transform(undefined, light).layers[0]).toMatchObject({
      paint: { 'background-color': 'rgba(31, 27, 23, 1)' },
    });
    expect(recoloured).toEqual([]);
    map.loadNewStyle();
    expect(recoloured).toEqual([MAP_PALETTES.dark.rail]);
  });

  it('keeps the app sources and layers over a new base style, without source attributions', () => {
    const base = { version: 8 as const, sources: {}, layers: [] };
    const previous = {
      ...base,
      sources: {
        openmaptiles: { type: 'vector' as const, url: 'light' },
        journey: { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } },
      },
      layers: [
        { id: 'water', type: 'fill' as const, source: 'openmaptiles', 'source-layer': 'water' },
        { id: 'journey-ride', type: 'line' as const, source: 'journey' },
      ],
    };
    const next = {
      ...base,
      sources: { openmaptiles: { type: 'vector' as const, url: 'dark', attribution: 'OMT' } },
      layers: [{ id: 'background', type: 'background' as const }],
    };

    const style = withAppLayers(previous, next, new Set(['openmaptiles']));

    expect(Object.keys(style.sources)).toEqual(['openmaptiles', 'journey']);
    expect(style.sources.openmaptiles).toEqual({ type: 'vector', url: 'dark', attribution: '' });
    expect(style.layers.map((layer) => layer.id)).toEqual(['background', 'journey-ride']);
    expect(withAppLayers(undefined, next, new Set()).layers).toEqual(next.layers);
  });

  it('bounds points, and none without points', () => {
    const points: LonLat[] = [
      [14.5, 46.1],
      [14.1, 46.4],
      [14.3, 46.2],
    ];
    expect(boundsOf(points)).toEqual([
      [14.1, 46.1],
      [14.5, 46.4],
    ]);
    expect(boundsOf([])).toBeNull();
  });
});
