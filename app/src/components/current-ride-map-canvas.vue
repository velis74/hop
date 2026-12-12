<template>
  <div ref="container" class="current-ride-map-canvas" />
</template>

<script setup lang="ts">
import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { h, onBeforeUnmount, onMounted, ref, render, watch } from 'vue';
import { CachedIcon } from 'vue-cached-icon';

import type { CurrentRideRoute } from '../composables/current-ride-map';
import type { MapPalette } from '../composables/journey-map-style';
import type { Coordinates } from '../composables/use-geolocation';
import { type LonLat, type MapLibrary, useMapBase } from '../composables/use-map-base';

import 'maplibre-gl/dist/maplibre-gl.css';

/**
 * The map of the current ride: the path from the start to the exit, the stops between them (cancelled ones faint),
 * the start and the exit as markers and the device position as a dot. The stop list beside it is its text version.
 */
const props = defineProps<{ route: CurrentRideRoute; position: Coordinates | null }>();

const LINE_SOURCE = 'current-ride-line';
const STOPS_SOURCE = 'current-ride-stops';
/** The view zooms in no further than this on a short stretch. */
const FIT_MAX_ZOOM = 15;

const container = ref<HTMLElement | null>(null);
const { createMap, fitPoints, palette, onStyleChange } = useMapBase(container);

let maplibre: MapLibrary | null = null;
let map: MapLibreMap | null = null;
/** The layers exist; `isStyleLoaded()` turns false again while tiles load, so it cannot tell. */
let layersAdded = false;
let startMarker: Marker | null = null;
let endMarker: Marker | null = null;
let endMarkerElement: HTMLElement | null = null;
let positionMarker: Marker | null = null;
/** The route the view was last fitted to; a refresh with the same start keeps the user's view. */
let fittedId: string | null = null;

function markerElement(kind: 'start' | 'end' | 'position'): HTMLElement {
  const element = document.createElement('div');
  element.className = `current-ride-map-marker current-ride-map-marker--${kind}`;
  element.setAttribute('aria-hidden', 'true');
  if (kind === 'end') render(h(CachedIcon, { name: 'mdi-flag-checkered' }), element);
  return element;
}

function lineFeatures(route: CurrentRideRoute): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: route.lines.map((line) => ({
      type: 'Feature',
      properties: { mode: line.mode },
      geometry: { type: 'LineString', coordinates: line.points.map(([lat, lon]) => [lon, lat]) },
    })),
  };
}

function stopFeatures(route: CurrentRideRoute): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: route.intermediate.map((stop) => ({
      type: 'Feature',
      properties: { cancelled: stop.cancelled },
      geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
    })),
  };
}

function lineColour(colours: MapPalette): string {
  const mode = props.route.lines[0]?.mode;
  return mode === 'rail' || mode === 'bus' || mode === 'tram' ? colours[mode] : colours.other;
}

/** Colours the layers with the palette of the current tiles. */
function colourLayers(target: MapLibreMap): void {
  const colours = palette.value;
  target.setPaintProperty('current-ride-casing', 'line-color', colours.casing);
  target.setPaintProperty('current-ride-line', 'line-color', lineColour(colours));
  target.setPaintProperty('current-ride-stops', 'circle-color', colours.casing);
  target.setPaintProperty('current-ride-stops', 'circle-stroke-color', colours.walk);
}

function addLayers(target: MapLibreMap): void {
  const colours = palette.value;
  target.addSource(LINE_SOURCE, { type: 'geojson', data: lineFeatures(props.route) });
  target.addSource(STOPS_SOURCE, { type: 'geojson', data: stopFeatures(props.route) });
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  target.addLayer({
    id: 'current-ride-casing',
    type: 'line',
    source: LINE_SOURCE,
    layout,
    paint: { 'line-color': colours.casing, 'line-width': 9 },
  });
  target.addLayer({
    id: 'current-ride-line',
    type: 'line',
    source: LINE_SOURCE,
    layout,
    paint: { 'line-color': lineColour(colours), 'line-width': 5 },
  });
  target.addLayer({
    id: 'current-ride-stops',
    type: 'circle',
    source: STOPS_SOURCE,
    paint: {
      'circle-radius': 5,
      'circle-color': colours.casing,
      'circle-stroke-color': colours.walk,
      'circle-stroke-width': 2,
      // The vehicle does not call at a cancelled stop.
      'circle-opacity': ['case', ['get', 'cancelled'], 0.3, 1],
      'circle-stroke-opacity': ['case', ['get', 'cancelled'], 0.4, 1],
    },
  });
}

function showPosition(): void {
  if (!map || !maplibre) return;
  const position = props.position;
  if (!position) {
    positionMarker?.remove();
    positionMarker = null;
    return;
  }
  positionMarker ??= new maplibre.Marker({ element: markerElement('position') });
  positionMarker.setLngLat([position.lon, position.lat]).addTo(map);
}

function show(): void {
  if (!map || !maplibre) return;
  const target = map;
  const route = props.route;
  if (layersAdded) {
    (target.getSource(LINE_SOURCE) as GeoJSONSource | undefined)?.setData(lineFeatures(route));
    (target.getSource(STOPS_SOURCE) as GeoJSONSource | undefined)?.setData(stopFeatures(route));
    // Another ride can have another mode; while a new style loads the layer is out of reach.
    if (target.getLayer('current-ride-line'))
      target.setPaintProperty('current-ride-line', 'line-color', lineColour(palette.value));
  }
  startMarker ??= new maplibre.Marker({ element: markerElement('start') });
  startMarker.setLngLat([route.start.lon, route.start.lat]).addTo(target);
  endMarkerElement ??= markerElement('end');
  endMarker ??= new maplibre.Marker({ element: endMarkerElement });
  endMarker.setLngLat([route.end.lon, route.end.lat]).addTo(target);
  showPosition();
  if (route.id === fittedId) return;
  fittedId = route.id;
  const points: LonLat[] = [
    [route.start.lon, route.start.lat],
    ...route.lines.flatMap((line) => line.points.map(([lat, lon]): LonLat => [lon, lat])),
    [route.end.lon, route.end.lat],
  ];
  fitPoints(target, points, 40, FIT_MAX_ZOOM);
}

onMounted(async () => {
  const created = await createMap([props.route.start.lon, props.route.start.lat], 13);
  if (!created) return;
  maplibre = created.library;
  map = created.map;
  const target = map;
  const ready = () => {
    addLayers(target);
    layersAdded = true;
  };
  if (target.isStyleLoaded()) ready();
  else target.once('load', ready);
  onStyleChange((changed) => {
    if (!layersAdded) return;
    // `setData` while the new style loads has no source to reach.
    (changed.getSource(LINE_SOURCE) as GeoJSONSource | undefined)?.setData(lineFeatures(props.route));
    (changed.getSource(STOPS_SOURCE) as GeoJSONSource | undefined)?.setData(stopFeatures(props.route));
    colourLayers(changed);
  });
  show();
});

watch(() => props.route, show);
watch(() => props.position, showPosition);

onBeforeUnmount(() => {
  if (endMarkerElement) render(null, endMarkerElement);
  endMarker?.remove();
  startMarker?.remove();
  positionMarker?.remove();
  endMarker = startMarker = positionMarker = null;
  endMarkerElement = null;
});
</script>

<style scoped>
.current-ride-map-canvas {
  height: clamp(220px, 40vh, 420px);
  border-radius: 8px;
  overflow: hidden;
}

:deep(.current-ride-map-marker) {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
  border: 3px solid v-bind('palette.casing');
  box-shadow: 0 0 0 2px rgb(var(--v-theme-primary));
}

:deep(.current-ride-map-marker--end) {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: rgb(var(--v-theme-on-primary));
  font-size: 16px;
}

:deep(.current-ride-map-marker--position) {
  width: 18px;
  height: 18px;
  background: v-bind('palette.rail');
  border: 3px solid v-bind('palette.casing');
  box-shadow: 0 0 0 6px color-mix(in srgb, v-bind('palette.rail') 35%, transparent);
}
</style>
