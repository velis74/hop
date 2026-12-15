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
import { distanceKm } from '../composables/route-cards';
import type { Coordinates } from '../composables/use-geolocation';
import { DEFAULT_MAP_CENTER, type LonLat, type MapLibrary, useMapBase } from '../composables/use-map-base';

import 'maplibre-gl/dist/maplibre-gl.css';

/** A stop near `stop` whose departures can be shown with its own; `direction` names where they head. */
export interface NearbyMapStop {
  stop: Stop;
  checked: boolean;
  direction: string | null;
}

/**
 * `route` (a ride or journey of the open details) takes precedence over `itinerary`, which takes it over `stop`.
 * With `stop`, the map also marks the `nearby` stops (filled when checked; the stop's own entry sets its marker) and
 * the device `position`.
 */
const props = defineProps<{
  stop: Stop | null;
  itinerary?: Itinerary | null;
  route?: MapRoute | null;
  nearby?: NearbyMapStop[];
  position?: Coordinates | null;
}>();

const JOURNEY_SOURCE = 'journey';
const STOPS_SOURCE = 'route-stops';
/** The stop view includes the position when it is at most this far from the stop (km). */
const POSITION_FIT_KM = 1;
/** The highest zoom of a stop view fitted to nearby stops a few metres apart. */
const STOP_FIT_MAX_ZOOM = 17;

const { t, locale } = useI18n();
const container = ref<HTMLElement | null>(null);
const { createMap, fitPoints, moveTo, palette, onStyleChange } = useMapBase(container);
let maplibre: MapLibrary | null = null;
let map: MapLibreMap | null = null;
let startMarker: Marker | null = null;
let startElement: HTMLElement | null = null;
let endMarker: Marker | null = null;
/** The end marker's element, which holds a rendered icon. */
let endMarkerElement: HTMLElement | null = null;
/** The journey layers exist; `isStyleLoaded()` turns false again while tiles load, so it cannot tell. */
let layersAdded = false;
/** The route the view was last fitted to; a refresh of the same journey keeps the user's view. */
let fittedId: string | null = null;
/** The points the stop view was last moved to; new checks or a moving position keep the user's view. */
let stopViewKey: string | null = null;
/** Markers of the nearby stops and their elements by stop id. */
const nearbyMarkers = new Map<string, { marker: Marker; element: HTMLElement }>();
let positionMarker: Marker | null = null;
let positionElement: HTMLElement | null = null;

const shown = computed<MapRoute | null>(
  () => props.route ?? (props.itinerary ? itineraryRoute(props.itinerary) : null),
);

const textEquivalent = computed(() => {
  if (props.route)
    return t(props.route.kind === 'ride' ? 'map.rideTextEquivalent' : 'map.journeyDetailsTextEquivalent');
  if (props.itinerary) return t('map.journeyTextEquivalent');
  if (!props.stop) return '';
  return (props.nearby?.length ?? 0) > 1
    ? t('map.stopsTextEquivalent', { stop: props.stop.name })
    : t('map.textEquivalent', { stop: props.stop.name });
});

/** The nearby entries other than the stop itself. */
const otherNearby = computed<NearbyMapStop[]>(() =>
  (props.nearby ?? []).filter((entry) => entry.stop.id !== props.stop?.id),
);

function markerElement(kind: 'start' | 'end' | 'nearby' | 'position'): HTMLElement {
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

function removeStopMarkers(): void {
  nearbyMarkers.forEach(({ marker }) => marker.remove());
  nearbyMarkers.clear();
  positionMarker?.remove();
  positionMarker = positionElement = null;
}

function nearbyTitle(entry: NearbyMapStop): string {
  return entry.direction ? `${entry.stop.name} → ${entry.direction}` : entry.stop.name;
}

/** Outlines the stop's marker when its own nearby entry is unchecked and names it like the nearby markers. */
function markStart(): void {
  if (!startElement) return;
  const stopId = props.stop?.id;
  const entry = shown.value ? undefined : props.nearby?.find((candidate) => candidate.stop.id === stopId);
  startElement.classList.toggle('stop-map-marker--unchecked', entry ? !entry.checked : false);
  if (entry) startElement.title = nearbyTitle(entry);
  else startElement.removeAttribute('title');
}

/** Marks the nearby stops, filled when checked, outlined otherwise. */
function showNearby(library: MapLibrary, target: MapLibreMap): void {
  const entries = otherNearby.value;
  const ids = new Set(entries.map((entry) => entry.stop.id));
  nearbyMarkers.forEach(({ marker }, id) => {
    if (ids.has(id)) return;
    marker.remove();
    nearbyMarkers.delete(id);
  });
  for (const entry of entries) {
    const lngLat: LonLat = [entry.stop.lon, entry.stop.lat];
    let existing = nearbyMarkers.get(entry.stop.id);
    if (existing) existing.marker.setLngLat(lngLat);
    else {
      const element = markerElement('nearby');
      existing = { marker: new library.Marker({ element }).setLngLat(lngLat).addTo(target), element };
      nearbyMarkers.set(entry.stop.id, existing);
    }
    const { element } = existing;
    element.classList.toggle('stop-map-marker--checked', entry.checked);
    element.title = nearbyTitle(entry);
  }
}

function showPosition(library: MapLibrary, target: MapLibreMap): void {
  const position = props.position;
  if (!position) {
    positionMarker?.remove();
    positionMarker = positionElement = null;
    return;
  }
  const lngLat: LonLat = [position.lon, position.lat];
  if (positionMarker) positionMarker.setLngLat(lngLat);
  else {
    positionElement = markerElement('position');
    positionMarker = new library.Marker({ element: positionElement }).setLngLat(lngLat).addTo(target);
  }
  if (positionElement) positionElement.title = t('map.youAreHere');
}

/** The points the stop view shows: the stop, the nearby stops and the position near the stop. */
function stopViewPoints(stop: Stop): LonLat[] {
  const points: LonLat[] = [[stop.lon, stop.lat], ...otherNearby.value.map(({ stop: s }): LonLat => [s.lon, s.lat])];
  const position = props.position;
  if (position && distanceKm(stop, position) <= POSITION_FIT_KM) points.push([position.lon, position.lat]);
  return points;
}

/** Identifies the stop view: the stop, the nearby stops and whether the position is in it. */
function viewKey(stop: Stop, points: readonly LonLat[]): string {
  return JSON.stringify([stop.id, otherNearby.value.map((entry) => entry.stop.id), points.length]);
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
  markStart();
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
  showNearby(maplibre, target);
  showPosition(maplibre, target);
  if (props.stop) {
    const center: LonLat = [props.stop.lon, props.stop.lat];
    startMarker?.setLngLat(center);
    const points = stopViewPoints(props.stop);
    const key = viewKey(props.stop, points);
    if (key === stopViewKey) return;
    stopViewKey = key;
    if (points.length > 1) fitPoints(target, points, 40, STOP_FIT_MAX_ZOOM);
    else moveTo(target, { center, zoom: 15 });
  }
}

/** Shows the route without the stop's markers. */
function showRoute(): void {
  removeStopMarkers();
  stopViewKey = null;
  show();
}

function update(): void {
  if (shown.value) showRoute();
  else show();
}

onBeforeUnmount(() => {
  removeEndMarker();
  removeStopMarkers();
});

onMounted(async () => {
  const start = props.route?.start ?? props.stop ?? props.itinerary?.legs[0]?.from;
  // Ljubljana until a stop is known.
  const center: LonLat = start ? [start.lon, start.lat] : DEFAULT_MAP_CENTER;
  const created = await createMap(center, 15);
  if (!created) return;
  maplibre = created.library;
  map = created.map;
  startElement = markerElement('start');
  startMarker = new maplibre.Marker({ element: startElement }).setLngLat(center).addTo(map);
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
  if (shown.value) showRoute();
  else if (props.stop) {
    // The map was created at the stop.
    stopViewKey = viewKey(props.stop, [center]);
    show();
  }
});

watch(() => [props.stop, shown.value], update);
watch(
  () => [props.nearby, props.position],
  () => {
    if (!shown.value) show();
  },
  { deep: true },
);
// The position marker's title is translated.
watch(locale, () => {
  if (!shown.value) show();
});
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

:deep(.stop-map-marker--start.stop-map-marker--unchecked) {
  background: v-bind('palette.casing');
  border-color: rgb(var(--v-theme-primary));
  box-shadow: none;
}

:deep(.stop-map-marker--nearby) {
  width: 16px;
  height: 16px;
  background: v-bind('palette.casing');
  border: 3px solid rgb(var(--v-theme-primary));
  box-shadow: none;
}

:deep(.stop-map-marker--nearby.stop-map-marker--checked) {
  background: rgb(var(--v-theme-primary));
  border-color: v-bind('palette.casing');
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
}

:deep(.stop-map-marker--position) {
  width: 16px;
  height: 16px;
  background: rgb(var(--v-theme-info));
  border: 3px solid v-bind('palette.casing');
  box-shadow: 0 0 0 6px rgba(var(--v-theme-info), 0.35);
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
