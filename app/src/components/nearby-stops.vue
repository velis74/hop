<template>
  <fieldset ref="root" class="nearby-stops">
    <legend class="text-body-large">{{ t('nearby.legend') }}</legend>
    <p v-if="stops && !others.length" class="text-body-medium text-medium-emphasis">
      {{ t('nearby.none', { radius: RADIUS_M }) }}
    </p>
    <div class="nearby-chips">
      <span
        v-for="chip in chips"
        :key="chip.stop.id"
        class="nearby-chip"
        :class="{
          'nearby-chip--checked': isChecked(chip.stop.id),
          'nearby-chip--disabled': isDisabled(chip.stop.id),
        }"
      >
        <span
          role="checkbox"
          tabindex="0"
          class="nearby-chip__toggle"
          :aria-checked="isChecked(chip.stop.id)"
          :aria-disabled="isDisabled(chip.stop.id) || undefined"
          :aria-describedby="hintId(chip.stop.id)"
          :aria-label="chipLabel(chip)"
          @click="toggle(chip.stop.id)"
          @keydown="onKeydown($event, chip.stop.id)"
        >
          <v-icon v-if="isChecked(chip.stop.id)" icon="mdi-check" size="small" aria-hidden="true" />
          <v-icon v-for="icon in modeIcons(chip.stop.modes)" :key="icon" :icon="icon" size="small" aria-hidden="true" />
          <span>{{ chip.stop.name }}</span>
          <span v-if="chip.direction" class="nearby-chip__direction" :title="chip.direction">
            → {{ chip.direction }}
          </span>
        </span>
        <button
          v-if="chip.added"
          type="button"
          class="nearby-chip__remove"
          :aria-label="t('nearby.remove', { name: chip.stop.name })"
          @click="remove(chip.stop.id)"
        >
          <v-icon icon="mdi-close" size="small" aria-hidden="true" />
        </button>
      </span>
    </div>
    <p v-if="lastChecked" :id="lastHintId" class="text-body-medium text-medium-emphasis mt-2">
      {{ t('nearby.lastChecked') }}
    </p>
    <p v-if="atLimit" :id="limitHintId" class="text-body-medium text-medium-emphasis mt-2">
      {{ t('nearby.limit', { max: MAX_BOARD_STOPS }) }}
    </p>
    <df-select
      :model-value="null"
      class="nearby-add mt-3"
      :label="t('nearby.add')"
      :hint="t('departures.findStopHint')"
      :fetch-choices="fetchAddChoices"
      :fetch-debounce="SEARCH_DEBOUNCE_MS"
      :min-query-length="MIN_QUERY_LENGTH"
      :min-query-text="t('departures.findStopHint')"
      :no-data-text="t('departures.noStopsFound')"
      :passthrough-attrs="{ 'no-filter': true, 'prepend-inner-icon': 'mdi-plus' }"
      @update:model-value="add"
    />
    <p class="d-sr-only" role="status">{{ announcement }}</p>
  </fieldset>
</template>

<script setup lang="ts">
import { lookupChoices } from '@dynamicforms/fastapi-viewsets';
import { DfSelect, type RenderContentNonCallable } from '@dynamicforms/vuetify-inputs';
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { nearbyStops, type NearbyStop, searchStops, type Stop, type TransportMode } from '../api/hop-api';
import { useModeNames } from '../composables/use-mode-names';
import { usePreferencesStore } from '../stores/preferences';

/** A chip as the map shows it. */
export interface NearbyChip {
  stop: Stop;
  checked: boolean;
  direction: string | null;
}

const props = defineProps<{ stop: Stop }>();
/** Ids of the checked stops, From included when it is checked. */
const model = defineModel<string[]>({ required: true });
/** Id of the From stop the checked ids belong to; another From starts with its default checks. */
const owner = defineModel<string | null>('owner', { default: null });
/** `checkedStops`: the checked stops, in the order of their ids in the model; `chips`: every chip, From first. */
const emit = defineEmits<{ checkedStops: [stops: Stop[]]; chips: [chips: NearbyChip[]] }>();

const RADIUS_M = 300;
/** The departures board takes at most this many stops: the checked ones. */
const MAX_BOARD_STOPS = 10;
const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;
const TEXT_INPUT = 'input:not([type="hidden"])';

const MODE_ICONS: Record<TransportMode, string> = {
  rail: 'mdi-train',
  bus: 'mdi-bus',
  tram: 'mdi-tram',
  other: 'mdi-transit-connection-variant',
};

interface Chip {
  stop: Stop;
  direction: string | null;
  added: boolean;
}

const { t } = useI18n();
const modeNames = useModeNames();
const preferences = usePreferencesStore();
const baseId = useId();
const limitHintId = `${baseId}-limit`;
const lastHintId = `${baseId}-last`;
const root = ref<HTMLElement | null>(null);
/** The stops around From, From included; null while loading or when not available. */
const stops = ref<NearbyStop[] | null>(null);
const announcement = ref('');
let sequence = 0;

const addedStops = computed(() => preferences.addedStops[props.stop.id] ?? []);

/** The stops around From by distance, without From. */
const others = computed(() =>
  (stops.value ?? []).filter((stop) => stop.id !== props.stop.id).sort((a, b) => a.distance_m - b.distance_m),
);

/** From, the nearby stops by distance, then the added ones. */
const chips = computed<Chip[]>(() => {
  const direction = stops.value?.find((stop) => stop.id === props.stop.id)?.direction ?? null;
  const ids = new Set([props.stop.id, ...others.value.map((stop) => stop.id)]);
  return [
    { stop: props.stop, direction, added: false },
    ...others.value.map((stop) => ({ stop, direction: stop.direction ?? null, added: false })),
    ...addedStops.value.filter((stop) => !ids.has(stop.id)).map((stop) => ({ stop, direction: null, added: true })),
  ];
});

const atLimit = computed(() => model.value.length >= MAX_BOARD_STOPS);
/** One chip is checked: it stays checked, so that the board is never empty. */
const lastChecked = computed(() => chips.value.filter((chip) => isChecked(chip.stop.id)).length === 1);

function isChecked(id: string): boolean {
  return model.value.includes(id);
}

function isDisabled(id: string): boolean {
  return isChecked(id) ? lastChecked.value : atLimit.value;
}

function hintId(id: string): string | undefined {
  if (!isDisabled(id)) return undefined;
  return isChecked(id) ? lastHintId : limitHintId;
}

function modeIcons(modes: readonly TransportMode[]): string[] {
  return modes.length ? modes.map((mode) => MODE_ICONS[mode]) : [MODE_ICONS.other];
}

function chipLabel({ stop, direction }: Chip): string {
  const name = direction ? t('nearby.towards', { name: stop.name, direction }) : stop.name;
  return stop.modes.length ? t('nearby.option', { name, modes: modeNames(stop.modes) }) : name;
}

/** Checks or unchecks the stop `id`; a checked From comes first. */
function setChecked(id: string, checked: boolean): void {
  const rest = model.value.filter((other) => other !== id);
  if (!checked) model.value = rest;
  else model.value = id === props.stop.id ? [id, ...rest] : [...rest, id];
}

function toggle(id: string): void {
  if (isDisabled(id)) return;
  setChecked(id, !isChecked(id));
}

function onKeydown(event: KeyboardEvent, id: string): void {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat) toggle(id);
}

const searchResults = new Map<string, Stop>();

/** Stops named like `q`, without the stops shown. */
async function findStops({ q }: { q?: string }): Promise<Stop[]> {
  const text = (q ?? '').trim();
  if (text.length < MIN_QUERY_LENGTH) return [];
  const shown = new Set(chips.value.map((chip) => chip.stop.id));
  return (await searchStops(text)).filter((stop) => !shown.has(stop.id));
}

/** The stop name, and its modes on a second line; the hidden comma separates them in the option's name. */
function stopChoiceText(stop: Stop): RenderContentNonCallable {
  const modes = modeNames(stop.modes);
  if (!modes) return stop.name;
  return {
    componentName: 'div',
    componentProps: { class: 'nearby-add-choice' },
    children: [
      {
        componentName: 'div',
        children: [stop.name, { componentName: 'span', componentProps: { class: 'd-sr-only' }, children: ', ' }],
      },
      { componentName: 'div', componentProps: { class: 'text-body-small text-medium-emphasis' }, children: modes },
    ],
  };
}

const fetchAddChoices = lookupChoices(findStops, (stop) => {
  searchResults.set(stop.id, stop);
  return { id: stop.id, text: () => stopChoiceText(stop) };
});

/** Adds the chosen stop for this From stop and checks it while the board has room. */
function add(id: string | null): void {
  const stop = id ? searchResults.get(id) : undefined;
  if (!stop) return;
  preferences.addStop(props.stop.id, stop);
  const checked = !atLimit.value;
  if (checked) setChecked(stop.id, true);
  announcement.value = t(checked ? 'nearby.addedChecked' : 'nearby.added', { name: stop.name });
}

async function remove(id: string): Promise<void> {
  const stop = addedStops.value.find((added) => added.id === id);
  preferences.removeStop(props.stop.id, id);
  // The board is never empty: without another checked stop, From is checked.
  if (isChecked(id)) {
    const rest = model.value.filter((other) => other !== id);
    model.value = rest.length ? rest : [props.stop.id];
  }
  if (stop) announcement.value = t('nearby.removed', { name: stop.name });
  await nextTick();
  root.value?.querySelector<HTMLElement>(`.nearby-add ${TEXT_INPUT}`)?.focus();
}

/**
 * Loads the stops around `stop`. The checks of the same From stay, without the ids that have no chip; another From is
 * checked with the added stops and those served by a mode the user includes by default.
 */
async function load(stop: Stop): Promise<void> {
  const current = ++sequence;
  stops.value = null;
  announcement.value = '';
  const kept = owner.value === stop.id && model.value.length > 0;
  owner.value = stop.id;
  if (!kept) model.value = [stop.id];
  try {
    const found = await nearbyStops(stop.lat, stop.lon, RADIUS_M);
    if (current !== sequence) return;
    stops.value = found;
    if (kept) {
      const shown = new Set(chips.value.map((chip) => chip.stop.id));
      const checked = model.value.filter((id) => shown.has(id));
      if (checked.length < model.value.length) model.value = checked.length ? checked : [stop.id];
      return;
    }
    const included = chips.value.filter(
      (chip) =>
        chip.added ||
        (chip.stop.id !== stop.id && chip.stop.modes.some((mode) => preferences.nearbyModes.includes(mode))),
    );
    if (included.length) {
      model.value = [stop.id, ...included.map((chip) => chip.stop.id)].slice(0, MAX_BOARD_STOPS);
    }
  } catch {
    // Without nearby stops the chips are From and the added stops.
  }
}

watch(
  () => props.stop.id,
  () => load(props.stop),
  { immediate: true },
);

watch(
  [model, chips],
  () => {
    const byId = new Map(chips.value.map((chip) => [chip.stop.id, chip.stop]));
    emit(
      'checkedStops',
      model.value.flatMap((id) => byId.get(id) ?? []),
    );
    emit(
      'chips',
      chips.value.map(({ stop, direction }) => ({ stop, checked: isChecked(stop.id), direction })),
    );
  },
  { immediate: true },
);
</script>

<style scoped>
.nearby-stops {
  border: none;
  padding: 0;
}

.nearby-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nearby-chip {
  display: inline-flex;
  align-items: stretch;
  border: 1px solid rgb(var(--v-theme-primary));
  border-radius: 16px;
  color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
}

/* A tinted fill keeps on-surface text readable in both themes; white on the dark theme's primary is too faint. */
.nearby-chip--checked {
  border-width: 2px;
  color: rgb(var(--v-theme-on-surface));
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 20%, transparent);
}

/* Dashed as well as greyed: the state does not rest on colour. */
.nearby-chip--disabled {
  border-style: dashed;
  border-color: color-mix(
    in srgb,
    rgb(var(--v-theme-on-surface)) calc(var(--v-medium-emphasis-opacity) * 100%),
    transparent
  );
  color: color-mix(in srgb, rgb(var(--v-theme-on-surface)) calc(var(--v-medium-emphasis-opacity) * 100%), transparent);
}

.nearby-chip__toggle {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 4px;
  padding: 0 12px;
  border-radius: 16px;
  cursor: pointer;
  user-select: none;
}

.nearby-chip--disabled .nearby-chip__toggle {
  cursor: not-allowed;
}

.nearby-chip__remove {
  display: inline-flex;
  min-width: 32px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-left: 1px solid currentColor;
  border-radius: 0 16px 16px 0;
  background: transparent;
  color: inherit;
}

.nearby-chip:has(.nearby-chip__remove) .nearby-chip__toggle {
  padding-right: 8px;
}

.nearby-chip__direction {
  overflow: hidden;
  max-width: 12em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nearby-chip__toggle:focus-visible,
.nearby-chip__remove:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

html.experience-lively .nearby-chip {
  max-width: 100%;
  border-radius: 20px;
}

html.experience-lively .nearby-chip__toggle {
  min-width: 0;
  overflow-wrap: anywhere;
  min-height: 38px;
}

html.experience-lively .nearby-chip--checked:not(.nearby-chip--disabled) {
  background: #67ebca;
  color: #211844;
  border-color: #211844;
  box-shadow: 0 2px #211844;
  font-weight: 700;
}

@media (prefers-reduced-motion: no-preference) {
  html.experience-lively .nearby-chip--checked .mdi-check {
    animation: check-stop 360ms cubic-bezier(0.3, 1.8, 0.6, 1);
  }
}

@keyframes check-stop {
  from {
    transform: scale(0.4) rotate(-35deg);
  }
}
</style>
