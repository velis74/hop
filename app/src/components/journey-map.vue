<template>
  <div class="journey-map">
    <section
      ref="region"
      :aria-label="t('journeyEditor.map.title')"
      :aria-describedby="descriptionId"
      tabindex="-1"
      class="journey-map-region"
    >
      <p :id="descriptionId" class="visually-hidden">
        {{ t('journeyEditor.map.textEquivalent', { name: editor.journey.value.name }) }}
        <template v-if="popup?.kind === 'add'">{{ t('journeyEditor.map.addDescription') }}</template>
      </p>
      <div ref="container" class="journey-map-canvas" />
      <div
        v-if="popup"
        ref="popupElement"
        role="dialog"
        :aria-labelledby="popupTitleId"
        class="journey-map-popup"
        :style="popupStyle"
        @keydown.esc.prevent.stop="closePopup()"
      >
        <h2 :id="popupTitleId" class="journey-map-popup-title">{{ popupTitle }}</h2>

        <template v-if="popup.kind === 'add'">
          <p v-if="staysFull" class="text-body-medium">{{ t('journeyEditor.addStay.full', { max: MAX_STAYS }) }}</p>
          <p v-else-if="!popup.draft" class="text-body-medium">{{ t('journeyEditor.map.finding') }}</p>
          <p v-else class="text-body-medium">{{ popup.draft.name }}</p>
          <div class="journey-map-popup-actions">
            <template v-if="!staysFull">
              <v-btn
                size="small"
                color="primary"
                :disabled="!popup.draft || editor.readOnly.value"
                @click="addFromPopup('stay')"
              >
                {{ t('journeyEditor.map.addAsStay') }}
              </v-btn>
              <v-btn
                size="small"
                variant="outlined"
                :disabled="!popup.draft || editor.readOnly.value"
                @click="addFromPopup('alternative')"
              >
                {{ t('journeyEditor.map.addAsAlternative') }}
              </v-btn>
            </template>
            <v-btn size="small" variant="text" @click="closePopup()">{{ t('journeyEditor.dialog.cancel') }}</v-btn>
          </div>
        </template>

        <div v-else-if="popup.kind === 'stay'" class="journey-map-popup-actions">
          <v-btn
            size="small"
            variant="outlined"
            :disabled="editor.readOnly.value"
            :aria-label="t('journeyEditor.stay.editLabel', { name: popupTitle })"
            @click="act((id) => editor.editStay(id))"
          >
            {{ t('journeyEditor.stay.edit') }}
          </v-btn>
          <template v-if="popupStayIndex !== null">
            <v-btn
              size="small"
              variant="outlined"
              :disabled="editor.readOnly.value || popupStayIndex === 0"
              :aria-label="t('journeyEditor.stay.moveUpLabel', { name: popupTitle })"
              @click="act((id) => editor.moveStay(id, 'up'))"
            >
              {{ t('journeyEditor.stay.moveUp') }}
            </v-btn>
            <v-btn
              size="small"
              variant="outlined"
              :disabled="editor.readOnly.value || popupStayIndex === lastStayIndex"
              :aria-label="t('journeyEditor.stay.moveDownLabel', { name: popupTitle })"
              @click="act((id) => editor.moveStay(id, 'down'))"
            >
              {{ t('journeyEditor.stay.moveDown') }}
            </v-btn>
          </template>
          <v-btn
            size="small"
            variant="outlined"
            :disabled="editor.readOnly.value"
            :aria-label="t('journeyEditor.stay.removeLabel', { name: popupTitle })"
            @click="act((id) => editor.removeStay(id))"
          >
            {{ t('journeyEditor.stay.remove') }}
          </v-btn>
          <v-btn
            v-if="popupStayIndex !== null"
            size="small"
            variant="outlined"
            :disabled="editor.readOnly.value || popupStayIndex === 0 || popupStayIndex === lastStayIndex"
            :aria-label="t('journeyEditor.stay.skipLabel', { name: popupTitle })"
            @click="act((id) => editor.skipStay(id))"
          >
            {{ t('journeyEditor.stay.skip') }}
          </v-btn>
          <v-btn size="small" variant="outlined" @click="showInList((id) => editor.showStay(id))">
            {{ t('journeyEditor.map.showInList') }}
          </v-btn>
          <v-btn size="small" variant="text" @click="closePopup()">{{ t('modal.Close') }}</v-btn>
        </div>

        <div v-else class="journey-map-popup-actions">
          <v-btn
            size="small"
            variant="outlined"
            :disabled="editor.readOnly.value"
            :aria-label="t('journeyEditor.alternatives.applyLabel', { name: popupTitle })"
            @click="act((id) => editor.applyAlternative(id))"
          >
            {{ t('journeyEditor.alternatives.apply') }}
          </v-btn>
          <v-btn
            size="small"
            variant="outlined"
            :disabled="editor.readOnly.value"
            :aria-label="t('journeyEditor.alternatives.removeLabel', { name: popupTitle })"
            @click="act((id) => editor.removeAlternative(id))"
          >
            {{ t('journeyEditor.alternatives.remove') }}
          </v-btn>
          <v-btn size="small" variant="outlined" @click="showInList((id) => editor.showAlternative(id))">
            {{ t('journeyEditor.map.showInList') }}
          </v-btn>
          <v-btn size="small" variant="text" @click="closePopup()">{{ t('modal.Close') }}</v-btn>
        </div>
      </div>
    </section>

    <ul role="list" class="journey-map-legend text-body-medium" :aria-label="t('journeyEditor.map.legend')">
      <li v-for="item in legend" :key="item.key" class="journey-map-legend-item">
        <span
          v-if="item.marker"
          class="journey-map-legend-marker"
          :class="`journey-map-legend-marker--${item.marker}`"
          aria-hidden="true"
        />
        <svg v-else width="36" height="10" viewBox="0 0 36 10" aria-hidden="true" class="journey-map-legend-line">
          <line x1="2" y1="5" x2="34" y2="5" :stroke="palette.casing" stroke-width="8" stroke-linecap="round" />
          <line
            x1="2"
            y1="5"
            x2="34"
            y2="5"
            :stroke="item.colour"
            stroke-width="4"
            :stroke-dasharray="item.dash ?? undefined"
            :stroke-linecap="item.style === 'missing' ? 'round' : 'butt'"
          />
        </svg>
        <span>{{ t(`journeyEditor.map.legendItems.${item.key}`) }}</span>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent, Marker } from 'maplibre-gl';
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import {
  journeyMapLines,
  journeyMapPoints,
  type JourneyLineStyle,
  LINE_DASHES,
} from '../composables/journey-map-style';
import { draftAtPoint } from '../composables/journey-places';
import { DEFAULT_MAP_CENTER, type LonLat, type MapLibrary, useMapBase } from '../composables/use-map-base';
import type { StayDraft } from '../journeys/model';
import { MAX_STAYS } from '../journeys/types';

import { type AddPlaceAs, useJourneyEditor } from './journey-editor-context';

import 'maplibre-gl/dist/maplibre-gl.css';

const LINES_SOURCE = 'journey-lines';
const ALTERNATIVE_HIT_LAYER = 'journey-alternative-hit';
/** The view zooms in no further than this on a single stay. */
const FIT_MAX_ZOOM = 14;

type Popup =
  | { kind: 'stay'; id: string; lngLat: LonLat }
  | { kind: 'alternative'; id: string; lngLat: LonLat }
  | { kind: 'add'; lngLat: LonLat; draft: StayDraft | null };

const { t } = useI18n();
const editor = useJourneyEditor();
const region = ref<HTMLElement | null>(null);
const container = ref<HTMLElement | null>(null);
const popupElement = ref<HTMLElement | null>(null);
const descriptionId = `${useId()}-map-description`;
const popupTitleId = `${useId()}-map-popup`;
const { createMap, fitPoints, palette, onStyleChange } = useMapBase(container);

let maplibre: MapLibrary | null = null;
let map: MapLibreMap | null = null;
let layersAdded = false;
let markers: Marker[] = [];
/** Marker buttons by stay id. */
const markerButtons = new Map<string, HTMLButtonElement>();
/** Stay ids the view was last fitted to; a new stay fits the view again. */
let fittedStayIds = new Set<string>();

const popup = ref<Popup | null>(null);
/** The element focus returns to when the popup closes. */
let popupOrigin: HTMLElement | null = null;
/** The stay whose marker opened the popup; its redrawn marker takes the focus when `popupOrigin` is gone. */
let popupOriginStayId: string | null = null;
/** Changes on every map move and resize, so the open popup follows its position. */
const viewTick = ref(0);
/** Counts map clicks, so a slow place search does not fill a newer popup. */
let lookup = 0;

const staysFull = computed(() => editor.staysFull.value);
/** The stay or alternative of the open popup; empty for the "Add a stay here" popup. */
const popupId = computed(() => (popup.value && popup.value.kind !== 'add' ? popup.value.id : ''));
const lastStayIndex = computed(() => editor.journey.value.stays.length - 1);
const popupStayIndex = computed(() => {
  const current = popup.value;
  if (current?.kind !== 'stay') return null;
  const index = editor.journey.value.stays.findIndex((stay) => stay.id === current.id);
  return index === -1 ? null : index;
});

function findStay(id: string) {
  const journey = editor.journey.value;
  return (
    journey.stays.find((stay) => stay.id === id) ??
    journey.alternatives.flatMap((alternative) => alternative.stays).find((stay) => stay.id === id) ??
    null
  );
}

const popupTitle = computed(() => {
  const current = popup.value;
  if (!current) return '';
  if (current.kind === 'add') return t('journeyEditor.map.addTitle');
  if (current.kind === 'stay') return findStay(current.id)?.name ?? '';
  return editor.alternativeName(current.id);
});

const popupStyle = computed(() => {
  void viewTick.value;
  const current = popup.value;
  const target = map as (MapLibreMap & { project?: MapLibreMap['project'] }) | null;
  if (!current || !target || typeof target.project !== 'function' || !container.value) return {};
  const { x, y } = target.project(current.lngLat);
  const width = container.value.clientWidth;
  const height = container.value.clientHeight;
  return {
    left: `${Math.max(8, Math.min(x + 12, width - 248))}px`,
    top: `${Math.max(8, Math.min(y + 12, height - 160))}px`,
  };
});

/** Legend items in the order of D item 30. */
const legend = computed<
  {
    key: string;
    marker?: 'stay' | 'alternative';
    style?: JourneyLineStyle;
    colour?: string;
    dash?: string | null;
  }[]
>(() => [
  { key: 'stay', marker: 'stay' },
  { key: 'alternativeStay', marker: 'alternative' },
  ...(
    [
      ['rail', 'ride', palette.value.rail],
      ['bus', 'ride', palette.value.bus],
      ['tram', 'ride', palette.value.tram],
      ['otherRide', 'ride', palette.value.other],
      ['walk', 'walk', palette.value.walk],
      ['otherTransport', 'otherTransport', palette.value.walk],
      ['missing', 'missing', palette.value.missing],
      ['alternativeRoute', 'alternative', palette.value.alternative],
    ] as const
  ).map(([key, style, colour]) => ({
    key,
    style,
    colour,
    dash: LINE_DASHES[style]?.map((part) => part * 4).join(' ') ?? null,
  })),
]);

function markerButton(label: string, text: string, alternative: boolean): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `journey-map-marker${alternative ? ' journey-map-marker--alternative' : ''}`;
  button.setAttribute('aria-label', label);
  button.textContent = text;
  return button;
}

function openPopup(next: Popup, origin: HTMLElement | null): void {
  popupOrigin = origin;
  popupOriginStayId = origin?.dataset.stayMarker ?? null;
  popup.value = next;
  void nextTick(() => popupElement.value?.querySelector<HTMLElement>('button:not([disabled])')?.focus());
}

/** Closes the popup and returns focus to the marker or the map it opened from. */
function closePopup(): void {
  popup.value = null;
  lookup += 1;
  const redrawn = popupOriginStayId ? markerButtons.get(popupOriginStayId) : undefined;
  const origin = popupOrigin?.isConnected ? popupOrigin : (redrawn ?? region.value);
  origin?.focus();
}

/** Closes the popup, then runs an editor action on its stay or alternative; a dialog it opens returns focus. */
function act(run: (id: string) => Promise<void>): void {
  const id = popupId.value;
  closePopup();
  void run(id);
}

function showInList(run: (id: string) => void): void {
  const id = popupId.value;
  popup.value = null;
  lookup += 1;
  run(id);
}

async function addFromPopup(as: AddPlaceAs): Promise<void> {
  const current = popup.value;
  if (current?.kind !== 'add' || !current.draft) return;
  closePopup();
  await editor.addPlace(current.draft, as);
}

function renderMarkers(): void {
  if (!map || !maplibre) return;
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.stayMarker : undefined;
  for (const marker of markers) marker.remove();
  markers = [];
  markerButtons.clear();
  const journey = editor.journey.value;
  const add = (stayId: string, lngLat: LonLat, button: HTMLButtonElement) => {
    button.dataset.stayMarker = stayId;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      openPopup({ kind: 'stay', id: stayId, lngLat }, button);
    });
    markerButtons.set(stayId, button);
    markers.push(new maplibre!.Marker({ element: button }).setLngLat(lngLat).addTo(map!));
  };
  journey.stays.forEach((stay, index) => {
    const label = t('journeyEditor.stay.group', { n: index + 1, name: stay.name });
    add(stay.id, [stay.lon, stay.lat], markerButton(label, String(index + 1), false));
  });
  for (const alternative of journey.alternatives) {
    const name = editor.alternativeName(alternative.id);
    for (const stay of alternative.stays) {
      const label = t('journeyEditor.stay.alternativeGroup', { alternative: name, name: stay.name });
      add(stay.id, [stay.lon, stay.lat], markerButton(label, '', true));
    }
  }
  // A marker drawn anew keeps the focus of the one it replaces.
  if (focused) markerButtons.get(focused)?.focus();
}

function addLayers(target: MapLibreMap): void {
  target.addSource(LINES_SOURCE, { type: 'geojson', data: journeyMapLines(editor.journey.value, palette.value) });
  const layout = { 'line-join': 'round' } as const;
  target.addLayer({
    id: 'journey-casing',
    type: 'line',
    source: LINES_SOURCE,
    layout: { ...layout, 'line-cap': 'round' },
    paint: { 'line-color': palette.value.casing, 'line-width': 8 },
  });
  for (const style of ['ride', 'otherTransport', 'walk', 'missing', 'alternative'] as const) {
    const dash = LINE_DASHES[style];
    target.addLayer({
      id: `journey-${style}`,
      type: 'line',
      source: LINES_SOURCE,
      filter: ['==', ['get', 'style'], style],
      layout: { ...layout, 'line-cap': style === 'missing' ? 'round' : 'butt' },
      paint: {
        'line-color': ['get', 'colour'],
        'line-width': 4,
        ...(dash ? { 'line-dasharray': dash } : {}),
      },
    });
  }
  // A wide invisible line over each alternative takes its clicks.
  target.addLayer({
    id: ALTERNATIVE_HIT_LAYER,
    type: 'line',
    source: LINES_SOURCE,
    filter: ['==', ['get', 'style'], 'alternative'],
    paint: { 'line-color': palette.value.casing, 'line-width': 16, 'line-opacity': 0 },
  });
}

function fit(): void {
  if (!map) return;
  const journey = editor.journey.value;
  fittedStayIds = new Set([...journey.stays, ...journey.alternatives.flatMap((entry) => entry.stays)].map((s) => s.id));
  fitPoints(map, journeyMapPoints(journey), 40, FIT_MAX_ZOOM);
}

function refresh(): void {
  if (!map) return;
  if (layersAdded)
    (map.getSource(LINES_SOURCE) as GeoJSONSource | undefined)?.setData(
      journeyMapLines(editor.journey.value, palette.value),
    );
  renderMarkers();
  const journey = editor.journey.value;
  const ids = [...journey.stays, ...journey.alternatives.flatMap((entry) => entry.stays)].map((stay) => stay.id);
  if (ids.some((id) => !fittedStayIds.has(id))) fit();
  else fittedStayIds = new Set(ids);
  // A popup of a stay or an alternative that is gone closes.
  const current = popup.value;
  if (current?.kind === 'stay' && !findStay(current.id)) closePopup();
  if (current?.kind === 'alternative' && !journey.alternatives.some((entry) => entry.id === current.id)) closePopup();
}

async function onMapClick(event: MapMouseEvent): Promise<void> {
  const target = event.originalEvent?.target as Element | null | undefined;
  if (target?.closest?.('.journey-map-marker, .journey-map-popup')) return;
  // While a new style loads it has no line layers: a click could not tell an alternative's line from the map.
  if (layersAdded && map?.getLayer && !map.getLayer(ALTERNATIVE_HIT_LAYER)) return;
  const lngLat: LonLat = [event.lngLat.lng, event.lngLat.lat];
  const hit =
    layersAdded && map && typeof map.queryRenderedFeatures === 'function'
      ? map.queryRenderedFeatures(event.point, { layers: [ALTERNATIVE_HIT_LAYER] })[0]
      : undefined;
  const alternativeId = hit?.properties?.alternativeId as string | undefined;
  if (alternativeId) {
    openPopup({ kind: 'alternative', id: alternativeId, lngLat }, region.value);
    return;
  }
  const number = ++lookup;
  openPopup({ kind: 'add', lngLat, draft: null }, region.value);
  if (staysFull.value) return;
  const draft = await draftAtPoint(event.lngLat.lat, event.lngLat.lng, (lat, lon) =>
    t('places.pointName', { lat, lon }),
  );
  if (number !== lookup || popup.value?.kind !== 'add') return;
  popup.value = { ...popup.value, draft };
  await nextTick();
  if (!popupElement.value?.contains(document.activeElement)) return;
  popupElement.value.querySelector<HTMLElement>('button:not([disabled])')?.focus();
}

onMounted(async () => {
  const points = journeyMapPoints(editor.journey.value);
  const created = await createMap(points[0] ?? DEFAULT_MAP_CENTER, 12);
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
    (changed.getSource(LINES_SOURCE) as GeoJSONSource | undefined)?.setData(
      journeyMapLines(editor.journey.value, palette.value),
    );
    for (const layer of ['journey-casing', ALTERNATIVE_HIT_LAYER]) {
      changed.setPaintProperty(layer, 'line-color', palette.value.casing);
    }
  });
  target.on('click', (event: MapMouseEvent) => void onMapClick(event));
  const follow = () => {
    if (popup.value) viewTick.value += 1;
  };
  target.on('move', follow);
  target.on('resize', follow);
  renderMarkers();
  fit();
});

watch(() => editor.journey.value, refresh);

/** Moves focus to the marker of `stayId`; false when the map shows none. */
function focusMarker(stayId: string): boolean {
  const button = markerButtons.get(stayId);
  button?.focus();
  return !!button && document.activeElement === button;
}

defineExpose({ focusMarker });
</script>

<style scoped>
.journey-map {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.journey-map-region {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.journey-map-canvas {
  flex: 1 1 auto;
  min-height: 260px;
  border-radius: 8px;
  overflow: hidden;
}

.journey-map-popup {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  max-width: min(240px, calc(100% - 16px));
  padding: 12px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}

.journey-map-popup-title {
  font-size: 1rem;
  font-weight: 500;
  margin-bottom: 4px;
}

.journey-map-popup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

:deep(.journey-map-marker) {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 28px;
  padding: 0 4px;
  border-radius: 14px;
  border: 2px solid v-bind('palette.casing');
  background: v-bind('palette.stay');
  color: v-bind('palette.stayText');
  font-weight: 700;
  font-size: 14px;
  cursor: pointer;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4);
}

:deep(.journey-map-marker--alternative) {
  width: 24px;
  min-width: 24px;
  height: 24px;
  border: 4px solid v-bind('palette.alternative');
  background: v-bind('palette.casing');
  box-shadow: 0 0 0 2px v-bind('palette.casing');
}

:deep(.journey-map-marker:focus-visible) {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.journey-map-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  list-style: none;
  padding: 0;
  margin: 0;
}

.journey-map-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.journey-map-legend-marker {
  display: inline-block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
}

.journey-map-legend-marker--stay {
  background: v-bind('palette.stay');
  border: 2px solid v-bind('palette.casing');
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4);
}

.journey-map-legend-marker--alternative {
  background: v-bind('palette.casing');
  border: 3px solid v-bind('palette.alternative');
}
</style>
