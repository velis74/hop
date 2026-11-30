<template>
  <div ref="root" class="place-search">
    <df-select
      :model-value="null"
      :label="label ?? t('places.addStay')"
      :hint="!enabled && disabledHint ? disabledHint : t('places.hint')"
      :enabled="enabled"
      variant="filled"
      :fetch-choices="fetchChoices"
      :fetch-debounce="SEARCH_DEBOUNCE_MS"
      :min-query-length="MIN_QUERY_LENGTH"
      :min-query-text="t('places.hint')"
      :no-data-text="t('places.noPlacesFound')"
      :passthrough-attrs="{ 'no-filter': true, 'prepend-inner-icon': 'mdi-map-search-outline' }"
      @update:model-value="choose"
    />
  </div>
</template>

<script setup lang="ts">
import { lookupChoices, type LookupChoicesParams } from '@dynamicforms/fastapi-viewsets';
import { DfSelect, type RenderContentNonCallable } from '@dynamicforms/vuetify-inputs';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { parseCoordinates, type Place, searchPlaces } from '../api/places';
import { draftAtPoint, draftFromPlace } from '../composables/journey-places';
import type { StayDraft } from '../journeys/model';

/** An option of the field: a place found by name, or the point of typed coordinates. */
type PlaceOption = { kind: 'found'; place: Place } | { kind: 'point'; lat: number; lon: number };

const props = withDefaults(
  defineProps<{
    /** The field's label; "Add a stay" when absent. */
    label?: string;
    /** Places near this position are offered first (the centre of the journey's stays). */
    bias?: { lat: number; lon: number } | null;
    /** False disables the field; `disabledHint` then replaces the hint. */
    enabled?: boolean;
    disabledHint?: string;
    autofocus?: boolean;
  }>(),
  { label: undefined, bias: null, enabled: true, disabledHint: undefined },
);
const emit = defineEmits<{
  /** The stay of the chosen option, with its nearest stop (D items 31, 35, 36). */
  choose: [draft: StayDraft];
}>();

/** The field's text input; the field also holds a hidden input with the chosen value. */
const TEXT_INPUT = 'input:not([type="hidden"])';
const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

const { t } = useI18n();

const root = ref<HTMLElement | null>(null);
/** The options offered so far, by choice id: the select's value is the id. */
const known = new Map<string, PlaceOption>();

function pointName(lat: string, lon: string): string {
  return t('places.pointName', { lat, lon });
}

function optionId(option: PlaceOption): string {
  if (option.kind === 'point') return `point:${option.lat},${option.lon}`;
  const { place } = option;
  return place.id ? `${place.kind}:${place.id}` : `${place.kind}:${place.name}|${place.lat},${place.lon}`;
}

/** The typed point, else the places named like `q`. A failed search finds nothing. */
async function findOptions({ q, ids }: LookupChoicesParams): Promise<PlaceOption[]> {
  if (ids) return [];
  const text = (q ?? '').trim();
  const point = parseCoordinates(text);
  if (point) return [{ kind: 'point', ...point }];
  if (text.length < MIN_QUERY_LENGTH) return [];
  try {
    const places = await searchPlaces(text, props.bias ?? undefined);
    return places.map((place) => ({ kind: 'found', place }));
  } catch {
    return [];
  }
}

/**
 * The name on the first line; the area (when it is not the name) and the kind on the second. The option is named by
 * its text, "<name>, <area>, <kind>": the hidden comma and a space separate the lines, so the visible text is part of
 * the name.
 */
function optionText(option: PlaceOption): RenderContentNonCallable {
  const name = option.kind === 'point' ? pointName(option.lat.toFixed(4), option.lon.toFixed(4)) : option.place.name;
  const kind = t(`places.kinds.${option.kind === 'point' ? 'point' : option.place.kind}`);
  const area = option.kind === 'found' && option.place.area !== option.place.name ? option.place.area : null;
  return {
    componentName: 'div',
    children: [
      {
        componentName: 'div',
        children: [name, { componentName: 'span', componentProps: { class: 'd-sr-only' }, children: ',' }, ' '],
      },
      {
        componentName: 'div',
        componentProps: { class: 'place-search-details text-body-medium text-medium-emphasis' },
        children: area ? `${area}, ${kind}` : kind,
      },
    ],
  };
}

const fetchChoices = lookupChoices(findOptions, (option) => {
  const id = optionId(option);
  known.set(id, option);
  return { id, text: () => optionText(option) };
});

async function choose(id: string | null) {
  const option = id == null ? undefined : known.get(id);
  if (!option) return;
  root.value?.querySelector<HTMLInputElement>(TEXT_INPUT)?.focus();
  const draft =
    option.kind === 'point'
      ? await draftAtPoint(option.lat, option.lon, pointName)
      : await draftFromPlace(option.place);
  emit('choose', draft);
}

onMounted(() => {
  if (props.autofocus) root.value?.querySelector<HTMLInputElement>(TEXT_INPUT)?.focus();
});
</script>
