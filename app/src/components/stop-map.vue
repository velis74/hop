<template>
  <section :aria-label="t('map.title')" class="stop-map">
    <p class="visually-hidden">{{ textEquivalent }}</p>
    <div ref="container" class="stop-map-canvas" />
  </section>
</template>

<script setup lang="ts">
import type { FeatureCollection } from 'geojson';
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { computed, h, onBeforeUnmount, onMounted, ref, render, watch } from 'vue';
import { CachedIcon } from 'vue-cached-icon';
import { useI18n } from 'vue-i18n';

import type { Itinerary, Stop } from '../api/hop-api';
import type { MapPalette } from '../composables/journey-map-style';
import { itineraryRoute, type MapRoute } from '../composables/map-route';
import { DEFAULT_MAP_CENTER, type LonLat, type MapLibrary, useMapBase } from '../composables/use-map-base';

import 'maplibre-gl/dist/maplibre-gl.css';

/** `route` (a ride or journey of the open details) takes precedence over `itinerary`, which takes it over `stop`. */
const props = defineProps<{ stop: Stop | null; itinerary?: Itinerary | null; route?: MapRoute | null }>();

const JOURNEY_SOURCE = 'journey';
const STOPS_SOURCE = 'route-stops';

const { t } = useI18n();
const container = ref<HTMLElement | null>(null);
const { createMap, fitPoints, moveTo, palette, onStyleChange } = useMapBase(container);
let maplibre: MapLibrary | null = null;
let map: MapLibreMap | null = null;
let startMarker: Marker | null = null;
let endMarker: Marker | null = null;
/** The end marker's element, which holds a rendered icon. */
let endMarkerElement: HTMLElement | null = null;
/** The journey layers exist; `isStyleLoaded()` turns false again while tiles load, so it cannot tell. */
let layersAdded = false;
/** The route the view was last fitted to; a refresh of the same journey keeps the user's view. */
let fittedId: string | null = null;

const shown = computed<MapRoute | null>(
  () => props.route ?? (props.itinerary ? itineraryRoute(props.itinerary) : null),
);

const textEquivalent = computed(() => {
  if (props.route)
    return t(props.route.kind === 'ride' ? 'map.rideTextEquivalent' : 'map.journeyDetailsTextEquivalent');
  if (props.itinerary) return t('map.journeyTextEquivalent');
  return props.stop ? t('map.textEquivalent', { stop: props.stop.name }) : '';
});

function markerElement(kind: 'start' | 'end'): HTMLElement {
  const element = document.createElement('div');
  element.className = `stop-map-marker stop-map-marker--${kind}`;
  element.setAttribute('aria-hidden', 'true');
  if (kind === 'end') render(h(CachedIcon, { name: 'mdi-flag-checkered' }), element);
  return element;
}

function removeEndMarker(): void {
  if (endMarkerElement) render(null, endMarkerElement);
  endMarker?.remove();
  endMarker = endMarkerElement = null;
}

/** The route's lines as GeoJSON in `[lon, lat]` order. */
function journeyFeatures(route: MapRoute | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (route?.lines ?? []).map((line) => ({
      type: 'Feature',
      properties: { mode: line.mode, walk: line.mode === 'walk' },
      geometry: { type: 'LineString', coordinates: line.points.map(([lat, lon]) => [lon, lat]) },
    })),
  };
}

function stopFeatures(route: MapRoute | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (route?.stops ?? []).map((stop) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
    })),
  };
}

/** Line colours by mode; the list of journeys names every mode, so colour is not the only carrier. */
function modeColours(colours: MapPalette): ExpressionSpecification {
  return ['match', ['get', 'mode'], 'rail', colours.rail, 'bus', colours.bus, 'tram', colours.tram, colours.other];
}

/** Colours the journey layers with the palette of the current tiles. */
function colourLayers(target: MapLibreMap): void {
  const colours = palette.value;
  target.setPaintProperty('journey-ride', 'line-color', modeColours(colours));
  target.setPaintProperty('journey-walk', 'line-color', colours.walk);
  target.setPaintProperty('route-stops', 'circle-color', colours.casing);
  target.setPaintProperty('route-stops', 'circle-stroke-color', colours.walk);
}

function addJourneyLayers(target: MapLibreMap): void {
  const colours = palette.value;
  target.addSource(JOURNEY_SOURCE, { type: 'geojson', data: journeyFeatures(shown.value) });
  target.addSource(STOPS_SOURCE, { type: 'geojson', data: stopFeatures(shown.value) });
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  target.addLayer({
    id: 'journey-ride',
    type: 'line',
    source: JOURNEY_SOURCE,
    filter: ['!', ['get', 'walk']],
    layout,
    paint: { 'line-color': modeColours(colours), 'line-width': 5 },
  });
  target.addLayer({
    id: 'journey-walk',
    type: 'line',
    source: JOURNEY_SOURCE,
    filter: ['get', 'walk'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': colours.walk, 'line-width': 4, 'line-dasharray': [1, 1.5] },
  });
  target.addLayer({
    id: 'route-stops',
    type: 'circle',
    source: STOPS_SOURCE,
    paint: {
      'circle-radius': 4,
      'circle-color': colours.casing,
      'circle-stroke-color': colours.walk,
      'circle-stroke-width': 2,
    },
  });
}

/** Shows the route when there is one, otherwise the stop. */
function show(): void {
  if (!map || !maplibre) return;
  const target = map;
  const route = shown.value;
  if (layersAdded) {
    (target.getSource(JOURNEY_SOURCE) as GeoJSONSource | undefined)?.setData(journeyFeatures(route));
    (target.getSource(STOPS_SOURCE) as GeoJSONSource | undefined)?.setData(stopFeatures(route));
  }
  if (route) {
    startMarker?.setLngLat([route.start.lon, route.start.lat]);
    endMarkerElement ??= markerElement('end');
    endMarker ??= new maplibre.Marker({ element: endMarkerElement });
    endMarker.setLngLat([route.end.lon, route.end.lat]).addTo(target);
    if (route.id === fittedId) return;
    fittedId = route.id;
    const points: LonLat[] = [
      [route.start.lon, route.start.lat],
      ...route.lines.flatMap((line) => line.points.map(([lat, lon]): LonLat => [lon, lat])),
      [route.end.lon, route.end.lat],
    ];
    fitPoints(target, points);
    return;
  }
  removeEndMarker();
  fittedId = null;
  if (props.stop) {
    const center: LonLat = [props.stop.lon, props.stop.lat];
    startMarker?.setLngLat(center);
    moveTo(target, { center, zoom: 15 });
  }
}

onBeforeUnmount(removeEndMarker);

onMounted(async () => {
  const start = props.route?.start ?? props.stop ?? props.itinerary?.legs[0]?.from;
  // Ljubljana until a stop is known.
  const center: LonLat = start ? [start.lon, start.lat] : DEFAULT_MAP_CENTER;
  const created = await createMap(center, 15);
  if (!created) return;
  maplibre = created.library;
  map = created.map;
  startMarker = new maplibre.Marker({ element: markerElement('start') }).setLngLat(center).addTo(map);
  const target = map;
  const addLayers = () => {
    addJourneyLayers(target);
    layersAdded = true;
  };
  if (target.isStyleLoaded()) addLayers();
  else target.once('load', addLayers);
  onStyleChange((changed) => {
    if (!layersAdded) return;
    // `setData` while the new style loads has no source to reach.
    (changed.getSource(JOURNEY_SOURCE) as GeoJSONSource | undefined)?.setData(journeyFeatures(shown.value));
    (changed.getSource(STOPS_SOURCE) as GeoJSONSource | undefined)?.setData(stopFeatures(shown.value));
    colourLayers(changed);
  });
  if (shown.value) show();
});

watch(() => [props.stop, shown.value], show);
</script>

<style scoped>
.stop-map {
  display: flex;
  flex-direction: column;
}

.stop-map-canvas {
  flex: 1 1 auto;
  min-height: 260px;
  border-radius: 8px;
  overflow: hidden;
}

:deep(.stop-map-marker) {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
  border: 3px solid v-bind('palette.casing');
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
}

:deep(.stop-map-marker--end) {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: rgb(var(--v-theme-on-primary));
  font-size: 16px;
}
</style>
