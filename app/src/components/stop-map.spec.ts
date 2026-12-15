import type { TransformStyleFunction } from 'maplibre-gl';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, onMounted, type Ref, ref } from 'vue';
import { useTheme } from 'vuetify';

import type { Itinerary, Leg } from '../api/hop-api';
import { MAP_PALETTES } from '../composables/journey-map-style';
import { itineraryRoute, rideRoute } from '../composables/map-route';
import i18n from '../i18n';
import { usePreferencesStore } from '../stores/preferences';
import { trip } from '../test-journeys';
import { flushPromises, maplibreFake, mountApp } from '../test-utils';

import StopMap from './stop-map.vue';

vi.mock('maplibre-gl', async () => (await import('../test-utils')).maplibreFake.module);

const LJUBLJANA = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: [] };
const KOPER = { id: 'si:2', name: 'Koper', lat: 45.548, lon: 13.7302, modes: [] };

function legStop(name: string, lat: number, lon: number) {
  return {
    id: name,
    name,
    lat,
    lon,
    scheduled: '2026-11-27T10:00:00Z',
    expected: null,
    platform: null,
    time_zone: 'Europe/Ljubljana',
  };
}

function leg(overrides: Partial<Leg> = {}): Leg {
  return {
    mode: 'rail',
    line: 'IC 502',
    headsign: 'Koper',
    operator: null,
    trip_id: 't1',
    from: legStop('Ljubljana', 46.0569, 14.5058),
    to: legStop('Divača', 45.68, 13.97),
    delay_minutes: null,
    delay_source: null,
    intermediate_stops: [],
    geometry: [
      [46.0569, 14.5058],
      [45.9, 14.2],
      [45.68, 13.97],
    ],
    distance_m: null,
    ticket_url: null,
    ...overrides,
  };
}

const ITINERARY: Itinerary = {
  id: 'i1',
  scheduled_departure: '2026-11-27T10:00:00Z',
  expected_departure: null,
  scheduled_arrival: '2026-11-27T11:30:00Z',
  expected_arrival: null,
  duration_minutes: 90,
  transfers: 0,
  legs: [
    leg(),
    leg({
      mode: 'walk',
      line: null,
      headsign: null,
      trip_id: null,
      from: legStop('Divača', 45.68, 13.97),
      to: legStop('Koper', 45.548, 13.7302),
      geometry: [],
      distance_m: 300,
    }),
  ],
};

type Feature = { properties: { mode: string; walk: boolean }; geometry: { coordinates: number[][] } };

function journeyFeatures(): Feature[] {
  return (maplibreFake.maps[0].getSource('journey')!.data as { features: Feature[] }).features;
}

function reducedMotion(reduce: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }) as MediaQueryList,
  );
}

async function render(stop = LJUBLJANA) {
  const mounted = await mountApp(StopMap, { props: { stop } });
  await flushPromises();
  return mounted;
}

/** The map of `itinerary` at Ljubljana; returns the app's theme. */
async function renderThemed(itinerary: Ref<Itinerary>) {
  const theme: { value?: ReturnType<typeof useTheme> } = {};
  const Host = defineComponent({
    setup() {
      theme.value = useTheme();
    },
    render: () => h(StopMap, { stop: LJUBLJANA, itinerary: itinerary.value }),
  });
  await mountApp(Host);
  await flushPromises();
  return theme.value!;
}

describe('StopMap', () => {
  it('is a map region with a text equivalent naming the stop', async () => {
    const { wrapper } = await render();

    const region = wrapper.get('section');
    expect(region.attributes('aria-label')).toBe('Map');
    expect(region.text()).toBe('Map of the stop Ljubljana. The list of departures is the text version of this map.');
  });

  it('shows the stop at the centre with a marker, attributing OpenMapTiles and OpenStreetMap', async () => {
    const { wrapper } = await render();

    const [map] = maplibreFake.maps;
    expect(map.options).toMatchObject({
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [14.5058, 46.0569],
      zoom: 15,
      keyboard: false,
    });
    expect(map.options.container).toBe(wrapper.get('.stop-map-canvas').element);
    expect(map.options.attributionControl).toEqual({
      compact: false,
      customAttribution:
        '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · ' +
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
    });
    const [marker] = maplibreFake.markers;
    expect(marker.lngLat).toEqual([14.5058, 46.0569]);
    expect(marker.map).toBe(map);
    expect(marker.options.element?.getAttribute('aria-hidden')).toBe('true');
    expect(wrapper.find('.stop-map-marker').exists()).toBe(true);
    expect(maplibreFake.workerUrl).toBeTruthy();
  });

  it("drops the sources' own attributions, so the map shows only its own", async () => {
    await render();

    const transform = maplibreFake.maps[0].options.transformStyle as TransformStyleFunction;
    const style = {
      version: 8 as const,
      sources: {
        openmaptiles: { type: 'vector' as const, url: 'https://tiles.openfreemap.org/planet' },
        shaded: { type: 'raster' as const, url: 'https://tiles.openfreemap.org/natural_earth', attribution: 'NE' },
      },
      layers: [{ id: 'background', type: 'background' as const }],
    };

    const transformed = transform(undefined, style);
    expect(transformed.sources).toEqual({
      openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '' },
      shaded: { type: 'raster', url: 'https://tiles.openfreemap.org/natural_earth', attribution: '' },
    });
    expect(transformed.layers).toBe(style.layers);
  });

  it('hides the map picture from assistive technology and from the tab order', async () => {
    const { wrapper } = await render();

    const canvas = wrapper.get('canvas');
    expect(canvas.attributes('role')).toBeUndefined();
    expect(canvas.attributes('aria-label')).toBeUndefined();
    expect(canvas.attributes('aria-hidden')).toBe('true');
    expect(canvas.attributes('tabindex')).toBe('-1');
    expect(wrapper.findAll('[role="region"]')).toHaveLength(0);
  });

  it('fades tiles in the lively experience', async () => {
    await render();

    expect(maplibreFake.maps[0].options.fadeDuration).toBe(300);
  });

  it('does not fade tiles in the simple experience', async () => {
    // The choice is kept on the device, so the next page load starts with it.
    setActivePinia(createPinia());
    usePreferencesStore().setExperience('simple');
    await render();

    expect(maplibreFake.maps[0].options.fadeDuration).toBe(0);
  });

  it('does not fade tiles when the device asks for reduced motion', async () => {
    reducedMotion(true);
    await render();

    expect(maplibreFake.maps[0].options.fadeDuration).toBe(0);
  });

  it('glides to another stop in the lively experience', async () => {
    const { wrapper } = await render();

    await wrapper.setProps({ stop: KOPER });

    const [map] = maplibreFake.maps;
    expect(map.moves).toEqual([{ kind: 'easeTo', center: [13.7302, 45.548], zoom: 15 }]);
    expect(maplibreFake.markers[0].lngLat).toEqual([13.7302, 45.548]);
    expect(wrapper.text()).toContain('Map of the stop Koper.');
  });

  it('jumps to another stop with reduced motion', async () => {
    reducedMotion(true);
    const { wrapper } = await render();

    await wrapper.setProps({ stop: KOPER });

    expect(maplibreFake.maps[0].moves).toEqual([{ kind: 'jumpTo', center: [13.7302, 45.548], zoom: 15 }]);
  });

  it('keeps only the text equivalent without WebGL', async () => {
    maplibreFake.failure = new Error('no WebGL');
    const { wrapper } = await render();

    await wrapper.setProps({ stop: KOPER });

    expect(maplibreFake.maps).toHaveLength(0);
    expect(wrapper.find('canvas').exists()).toBe(false);
    expect(wrapper.text()).toContain('Map of the stop Koper.');
  });

  it('releases the map when it leaves the page', async () => {
    const { wrapper } = await render();
    const [map] = maplibreFake.maps;

    wrapper.unmount();

    expect(map.removed).toBe(true);
  });

  it('does not create a map when it leaves the page before the map library has loaded', async () => {
    // The parent removes the map right after it is mounted, while the library is still loading.
    const Parent = defineComponent(() => {
      const shown = ref(true);
      onMounted(() => (shown.value = false));
      return () => (shown.value ? h(StopMap, { stop: LJUBLJANA }) : null);
    });
    await mountApp(Parent);
    await flushPromises();

    expect(maplibreFake.maps).toHaveLength(0);
  });

  it('draws the legs of an itinerary as lines coloured by mode, walks dashed, with markers at both ends', async () => {
    const { wrapper } = await render();

    await wrapper.setProps({ itinerary: ITINERARY });

    const [map] = maplibreFake.maps;
    expect(journeyFeatures().map((feature) => feature.properties)).toEqual([
      { mode: 'rail', walk: false },
      { mode: 'walk', walk: true },
    ]);
    expect(journeyFeatures()[0].geometry.coordinates).toEqual([
      [14.5058, 46.0569],
      [14.2, 45.9],
      [13.97, 45.68],
    ]);
    // A leg without a path is drawn straight from its start to its end.
    expect(journeyFeatures()[1].geometry.coordinates).toEqual([
      [13.97, 45.68],
      [13.7302, 45.548],
    ]);
    const ride = map.layers.find((layer) => layer.id === 'journey-ride')!;
    const walk = map.layers.find((layer) => layer.id === 'journey-walk')!;
    expect(ride.paint['line-color']).toEqual(expect.arrayContaining(['rail', 'bus', 'tram']));
    expect(ride.paint['line-dasharray']).toBeUndefined();
    expect(walk.paint['line-dasharray']).toBeTruthy();
    expect(maplibreFake.markers.map((marker) => marker.lngLat)).toEqual([
      [14.5058, 46.0569],
      [13.7302, 45.548],
    ]);
    expect(maplibreFake.markers.every((marker) => marker.options.element?.getAttribute('aria-hidden') === 'true')).toBe(
      true,
    );
    expect(map.fits.at(-1)).toEqual({
      bounds: [
        [13.7302, 45.548],
        [14.5058, 46.0569],
      ],
      options: { padding: 40, animate: true },
    });
    expect(wrapper.text()).toBe('Map of the selected journey. The list of journeys is the text version of this map.');
  });

  it('colours the lines for the dark tiles once the dark theme has changed the map style', async () => {
    const theme = await renderThemed(ref(ITINERARY));
    const [map] = maplibreFake.maps;
    const paint = (id: string) => map.layers.find((layer) => layer.id === id)!.paint;
    expect(paint('journey-ride')['line-color']).toContain(MAP_PALETTES.light.rail);

    theme.change('dark');
    await flushPromises();
    map.loadNewStyle();

    expect(map.styles.map((entry) => entry.style)).toEqual(['https://tiles.openfreemap.org/styles/liberty']);
    expect(paint('journey-ride')['line-color']).toContain(MAP_PALETTES.dark.rail);
    expect(paint('journey-walk')['line-color']).toBe(MAP_PALETTES.dark.walk);
    expect(paint('route-stops')['circle-color']).toBe(MAP_PALETTES.dark.casing);
  });

  it('draws the route chosen while the dark style was loading once it has loaded', async () => {
    const itinerary = ref<Itinerary>(ITINERARY);
    const theme = await renderThemed(itinerary);
    const [map] = maplibreFake.maps;

    theme.change('dark');
    await flushPromises();
    itinerary.value = { ...ITINERARY, id: 'i2', legs: [ITINERARY.legs[1]] };
    await flushPromises();
    map.loadNewStyle();

    expect(journeyFeatures().map((feature) => feature.properties.mode)).toEqual(['walk']);
  });

  it('fits the itinerary without animation with reduced motion', async () => {
    reducedMotion(true);
    const { wrapper } = await render();

    await wrapper.setProps({ itinerary: ITINERARY });

    expect(maplibreFake.maps[0].fits.at(-1)?.options.animate).toBe(false);
  });

  it('shows an itinerary given before the map loaded, once its style has loaded', async () => {
    maplibreFake.styleLoading = true;
    await mountApp(StopMap, { props: { stop: null, itinerary: ITINERARY } });
    await flushPromises();
    const [map] = maplibreFake.maps;
    expect(map.options.center).toEqual([14.5058, 46.0569]);
    expect(map.getSource('journey')).toBeUndefined();

    map.loadStyle();

    expect(journeyFeatures()).toHaveLength(2);
    expect(maplibreFake.markers).toHaveLength(2);
  });

  it('draws another itinerary while map tiles are still loading', async () => {
    const { wrapper } = await render();
    await wrapper.setProps({ itinerary: ITINERARY });
    const [map] = maplibreFake.maps;
    // The real map reports its style as not loaded while it fetches tiles, and fires no second `load`.
    map.styleLoaded = false;

    await wrapper.setProps({ itinerary: { ...ITINERARY, id: 'other', legs: [ITINERARY.legs[0]] } });

    expect(journeyFeatures()).toHaveLength(1);
  });

  it('keeps the view when a refresh brings the same itinerary again', async () => {
    const { wrapper } = await render();
    await wrapper.setProps({ itinerary: ITINERARY });
    const [map] = maplibreFake.maps;
    const fits = map.fits.length;

    await wrapper.setProps({ itinerary: { ...ITINERARY, legs: [ITINERARY.legs[0]] } });

    expect(map.fits).toHaveLength(fits);
    expect(journeyFeatures()).toHaveLength(1);
  });

  it('goes back to the stop and removes the journey when the itinerary is cleared', async () => {
    const { wrapper } = await render();
    await wrapper.setProps({ itinerary: ITINERARY });

    await wrapper.setProps({ itinerary: null });

    expect(journeyFeatures()).toEqual([]);
    expect(maplibreFake.markers[1].map).toBeNull();
    expect(maplibreFake.markers[0].lngLat).toEqual([14.5058, 46.0569]);
    expect(maplibreFake.maps[0].moves.at(-1)).toEqual({ kind: 'easeTo', center: [14.5058, 46.0569], zoom: 15 });
    expect(wrapper.text()).toContain('Map of the stop Ljubljana.');
  });

  it('has no text without a stop or an itinerary', async () => {
    const { wrapper } = await mountApp(StopMap, { props: { stop: null } });
    await flushPromises();

    await wrapper.setProps({ itinerary: null });

    expect(wrapper.text()).toBe('');
    expect(maplibreFake.maps[0].moves).toEqual([]);
  });

  it('draws the route of the open details with a dot at each stop, in place of the itinerary', async () => {
    const { wrapper } = await render();
    await wrapper.setProps({ itinerary: ITINERARY });

    await wrapper.setProps({ route: rideRoute(trip(), 1, 3) });

    const [map] = maplibreFake.maps;
    expect(journeyFeatures().map((feature) => feature.properties)).toEqual([{ mode: 'rail', walk: false }]);
    expect((map.getSource('route-stops')!.data as { features: unknown[] }).features).toHaveLength(3);
    expect(map.layers.find((layer) => layer.id === 'route-stops')).toBeTruthy();
    expect(maplibreFake.markers.map((marker) => marker.lngLat)).toEqual([
      [14.36, 46.24],
      [14.05, 46.43],
    ]);
    expect(map.fits.at(-1)?.bounds).toEqual([
      [14.05, 46.24],
      [14.36, 46.43],
    ]);
    expect(wrapper.text()).toBe('Map of the selected ride. The ride details are the text version of this map.');

    await wrapper.setProps({ route: itineraryRoute(ITINERARY) });
    expect(wrapper.text()).toBe('Map of the selected journey. The journey details are the text version of this map.');
  });

  describe('with nearby stops and the position', () => {
    const NEAR_A = { id: 'si:3', name: 'Ljubljana AP', lat: 46.0575, lon: 14.507, modes: [] };
    const NEAR_B = { id: 'si:4', name: 'Ljubljana Tivoli', lat: 46.058, lon: 14.5, modes: [] };
    const NEARBY = [
      { stop: LJUBLJANA, checked: true, direction: null },
      { stop: NEAR_A, checked: true, direction: 'Center' },
      { stop: NEAR_B, checked: false, direction: null },
    ];
    const HERE = { lat: 46.0565, lon: 14.504 };

    function element(index: number): HTMLElement {
      return maplibreFake.markers[index].options.element!;
    }

    async function renderNearby(props: Record<string, unknown> = {}) {
      const mounted = await mountApp(StopMap, { props: { stop: LJUBLJANA, nearby: NEARBY, ...props } });
      await flushPromises();
      return mounted;
    }

    it('marks the other nearby stops, filled when checked, named with their direction', async () => {
      const { wrapper } = await renderNearby();

      const [map] = maplibreFake.maps;
      expect(maplibreFake.markers.map((marker) => marker.lngLat)).toEqual([
        [14.5058, 46.0569],
        [14.507, 46.0575],
        [14.5, 46.058],
      ]);
      expect(maplibreFake.markers.every((marker) => marker.map === map)).toBe(true);
      expect(element(1).classList).toContain('stop-map-marker--nearby');
      expect(element(1).classList).toContain('stop-map-marker--checked');
      expect(element(2).classList).not.toContain('stop-map-marker--checked');
      expect(element(1).title).toBe('Ljubljana AP → Center');
      expect(element(2).title).toBe('Ljubljana Tivoli');
      expect(element(1).getAttribute('aria-hidden')).toBe('true');
      expect(wrapper.text()).toBe(
        'Map of the stop Ljubljana and the nearby stops. The list of departures is the text version of this map.',
      );
    });

    it("draws the stop's marker filled or outlined by its own check, named with its direction", async () => {
      const { wrapper } = await renderNearby({
        nearby: [{ stop: LJUBLJANA, checked: true, direction: 'Vič' }, ...NEARBY.slice(1)],
      });

      expect(element(0).classList).toContain('stop-map-marker--start');
      expect(element(0).classList).not.toContain('stop-map-marker--unchecked');
      expect(element(0).title).toBe('Ljubljana → Vič');

      await wrapper.setProps({ nearby: [{ ...NEARBY[0], checked: false }, ...NEARBY.slice(1)] });
      expect(element(0).classList).toContain('stop-map-marker--unchecked');
      expect(element(0).title).toBe('Ljubljana');

      await wrapper.setProps({ itinerary: ITINERARY });
      expect(element(0).classList).not.toContain('stop-map-marker--unchecked');
      expect(element(0).hasAttribute('title')).toBe(false);
    });

    it("leaves the stop's marker filled and unnamed without nearby entries", async () => {
      await render();

      expect(element(0).classList).not.toContain('stop-map-marker--unchecked');
      expect(element(0).hasAttribute('title')).toBe(false);
    });

    it('names the position in the language chosen later', async () => {
      await renderNearby({ position: HERE });

      i18n.global.locale.value = 'sl';
      await flushPromises();

      expect(maplibreFake.markers[3].options.element!.title).toBe('Tu ste');
    });

    it('fits the view to the stop and the nearby stops', async () => {
      await renderNearby();

      const [map] = maplibreFake.maps;
      expect(map.moves).toEqual([]);
      expect(map.fits).toEqual([
        {
          bounds: [
            [14.5, 46.0569],
            [14.507, 46.058],
          ],
          options: { padding: 40, animate: true, maxZoom: 17 },
        },
      ]);
    });

    it('marks the position and includes it in the view when it is near the stop', async () => {
      await renderNearby({ position: HERE });

      const position = maplibreFake.markers[3];
      expect(position.lngLat).toEqual([14.504, 46.0565]);
      expect(position.options.element!.classList).toContain('stop-map-marker--position');
      expect(position.options.element!.title).toBe('You are here');
      expect(maplibreFake.maps[0].fits.at(-1)?.bounds).toEqual([
        [14.5, 46.0565],
        [14.507, 46.058],
      ]);
    });

    it('marks a distant position without including it in the view', async () => {
      await renderNearby({ position: { lat: 45.548, lon: 13.7302 } });

      expect(maplibreFake.markers[3].lngLat).toEqual([13.7302, 45.548]);
      expect(maplibreFake.maps[0].fits.at(-1)?.bounds).toEqual([
        [14.5, 46.0569],
        [14.507, 46.058],
      ]);
    });

    it('updates the markers in place when checks change and the position moves, keeping the view', async () => {
      const { wrapper } = await renderNearby({ position: HERE });
      const [map] = maplibreFake.maps;
      const fits = map.fits.length;

      await wrapper.setProps({
        nearby: [NEARBY[0], { ...NEARBY[1], checked: false }, { ...NEARBY[2], checked: true }],
        position: { lat: 46.0566, lon: 14.5045 },
      });

      expect(maplibreFake.maps).toHaveLength(1);
      expect(maplibreFake.markers).toHaveLength(4);
      expect(element(1).classList).not.toContain('stop-map-marker--checked');
      expect(element(2).classList).toContain('stop-map-marker--checked');
      expect(maplibreFake.markers[3].lngLat).toEqual([14.5045, 46.0566]);
      expect(map.fits).toHaveLength(fits);
      expect(map.moves).toEqual([]);
    });

    it('removes the markers of stops that leave the list and of a lost position', async () => {
      const { wrapper } = await renderNearby({ position: HERE });

      await wrapper.setProps({ nearby: NEARBY.slice(0, 2), position: null });

      expect(maplibreFake.markers[2].map).toBeNull();
      expect(maplibreFake.markers[3].map).toBeNull();
      expect(maplibreFake.markers[1].map).toBe(maplibreFake.maps[0]);
      expect(wrapper.findAll('.stop-map-marker--nearby')).toHaveLength(1);
      expect(wrapper.find('.stop-map-marker--position').exists()).toBe(false);
    });

    it('removes the markers while an itinerary is shown and brings them back with the stop', async () => {
      const { wrapper } = await renderNearby({ position: HERE });

      await wrapper.setProps({ itinerary: ITINERARY });
      expect(wrapper.findAll('.stop-map-marker--nearby')).toHaveLength(0);
      expect(wrapper.find('.stop-map-marker--position').exists()).toBe(false);

      await wrapper.setProps({ position: { lat: 46.0566, lon: 14.5045 } });
      expect(wrapper.find('.stop-map-marker--position').exists()).toBe(false);

      await wrapper.setProps({ itinerary: null });
      expect(wrapper.findAll('.stop-map-marker--nearby')).toHaveLength(2);
      expect(wrapper.find('.stop-map-marker--position').exists()).toBe(true);
      expect(maplibreFake.maps[0].fits.at(-1)?.bounds).toEqual([
        [14.5, 46.0566],
        [14.507, 46.058],
      ]);
    });

    it('keeps the plain stop view with the stop alone in the list', async () => {
      const { wrapper } = await renderNearby({ nearby: [NEARBY[0]] });

      expect(maplibreFake.markers).toHaveLength(1);
      expect(maplibreFake.maps[0].fits).toEqual([]);
      expect(wrapper.text()).toBe('Map of the stop Ljubljana. The list of departures is the text version of this map.');
    });
  });
});
