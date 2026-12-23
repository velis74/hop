<template>
  <section ref="root" :aria-labelledby="headingId" class="journey-list">
    <h2 :id="headingId" tabindex="-1" class="text-headline-small mb-2">{{ t('journey.title') }}</h2>

    <div class="journey-list-controls">
      <df-filter-input
        v-model:text="filterText"
        :model-value="filter"
        :fields="filterFields"
        :locale="localeTag"
        :zone="filterZone"
        :label="t('journeyFilter.label')"
        :hint="t('journeyFilter.hint')"
        class="journey-filter"
        @update:model-value="applyFilter"
      />
      <df-select
        :model-value="preferences.journeySort"
        :choices="sortChoices"
        :label="t('journeyFilter.sort.label')"
        :allow-null="false"
        class="journey-sort"
        @update:model-value="sortChanged"
      />
    </div>

    <v-alert v-if="error && !journeys" type="warning" variant="tonal" class="mb-4">
      {{ t('journey.unavailable') }}
    </v-alert>
    <p v-else-if="!journeys" class="mb-4">{{ t('journey.loading') }}</p>

    <template v-else>
      <v-btn variant="text" prepend-icon="mdi-chevron-up" :disabled="!journeys.earlier_cursor" @click="emit('earlier')">
        {{ t('journey.earlier') }}
      </v-btn>
      <df-grid
        v-if="records.length"
        :columns="columns"
        :records="records"
        key-field="id"
        selection-mode="non-select"
        :recently-added="recentlyAdded"
        :row-class="rowClass"
        :estimated-row-height="lively ? 150 : 96"
        :aria-labelledby="headingId"
        class="journey-grid"
      />
      <p v-else-if="journeys.itineraries.length" class="my-2 journey-none-match">{{ t('journeyFilter.noneMatch') }}</p>
      <p v-else class="my-2">{{ t('journey.empty') }}</p>
      <v-btn variant="text" prepend-icon="mdi-chevron-down" :disabled="!journeys.later_cursor" @click="emit('later')">
        {{ t('journey.later') }}
      </v-btn>
    </template>
    <p role="status" aria-live="polite" class="journey-shown text-body-medium text-medium-emphasis">{{ shownText }}</p>
  </section>
</template>

<script setup lang="ts">
import type { FilterRecord } from '@dynamicforms/filtering';
import { DfFilterInput } from '@dynamicforms/filtering/vuetify';
import {
  type CellRendererTransformer,
  createColumn,
  type ResponsiveColumnDefinitions,
  type RowValue,
  useRecentlyAdded,
} from '@dynamicforms/vue-grid';
import {
  RenderableValue,
  type RenderContentNonCallable,
  type SelectChoice,
  type SimpleComponentDef,
} from '@dynamicforms/vuetify-inputs';
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import type { Itinerary, Journeys, Leg } from '../api/hop-api';
import { useRideText } from '../composables/use-ride-text';
import { arrivalZone, departureZone, useTimeFormat } from '../composables/use-time-format';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import {
  arrivalDelay,
  filterJourneys,
  JOURNEY_SORTS,
  journeyFilterFields,
  type JourneySort,
  maxTransfersOf,
  modeMinutes,
  sortJourneys,
} from '../journeys/journey-filter';
import { usePreferencesStore } from '../stores/preferences';

const props = defineProps<{ journeys: Journeys | null; error?: boolean; selectedId: string | null }>();
/** `select` carries the id of the journey to show on the map, null to show none. */
const emit = defineEmits<{ select: [id: string | null]; details: [id: string]; earlier: []; later: [] }>();
/** The most transfers the applied filter lets through, for the journeys query; undefined for no limit. */
const maxTransfers = defineModel<number | undefined>('maxTransfers');

const LEG_ICONS: Record<Leg['mode'], string> = {
  rail: 'mdi-train',
  bus: 'mdi-bus',
  tram: 'mdi-tram',
  other: 'mdi-transit-connection-variant',
  walk: 'mdi-walk',
};

/** How long a new or changed journey keeps its highlight, in ms. */
const HIGHLIGHT_MS = 1500;

const { t, locale } = useI18n();
const { delaySourceText, platformText } = useRideText();
const formatTime = useTimeFormat();
const preferences = usePreferencesStore();
const lively = computed(() => preferences.effectiveExperience === 'lively');
const headingId = `${useId()}-heading`;
const root = ref<HTMLElement | null>(null);

const localeTag = computed(() => LOCALE_TAGS[locale.value as SupportedLocale]);
const filterFields = computed(() => journeyFilterFields((name) => t(`journeyFilter.fields.${name}`)));
/** Times of day are read in the zone of the journeys' start, in which the list shows the departures. */
const filterZone = computed(() => {
  const first = props.journeys?.itineraries[0];
  return first ? departureZone(first) : undefined;
});
const filterText = ref('');
const filter = ref<FilterRecord | null>(null);
/** The moment the filter was last applied; relative times (`arrival:<+30min`) count from it. */
const appliedAt = ref(Date.now());

function applyFilter(record: FilterRecord | null): void {
  filter.value = record;
  appliedAt.value = Date.now();
  maxTransfers.value = maxTransfersOf(record);
}

const sortChoices = computed<SelectChoice[]>(() =>
  JOURNEY_SORTS.map((sort) => ({ id: sort, text: t(`journeyFilter.sort.${sort}`) })),
);

function sortChanged(sort: JourneySort | null): void {
  if (sort) preferences.setJourneySort(sort);
}

/** The journeys of the page that the filter selects, in the chosen order. */
const visible = computed(() => {
  const itineraries = props.journeys?.itineraries ?? [];
  return sortJourneys(
    filterJourneys(filter.value, filterFields.value, itineraries, appliedAt.value),
    preferences.journeySort,
  );
});

// A selected journey that the filter hides is unselected, so that the map does not show it.
watch([visible, () => props.selectedId], ([itineraries, selectedId]) => {
  if (props.journeys && selectedId !== null && !itineraries.some((itinerary) => itinerary.id === selectedId)) {
    emit('select', null);
  }
});

/** "3 of 6" while a filter is applied to a loaded page; empty otherwise. */
const shownText = computed(() =>
  filter.value && props.journeys
    ? t('journeyFilter.shown', { shown: visible.value.length, total: props.journeys.itineraries.length })
    : '',
);

type Child = RenderContentNonCallable | null | false | undefined;

/** An element or a globally registered component with its props and the children that are given. */
function el(
  componentName: string,
  componentProps: Record<string, unknown> = {},
  ...children: Child[]
): SimpleComponentDef {
  return {
    componentName,
    componentProps,
    children: children.filter((child): child is RenderContentNonCallable => !!child),
  };
}

/** A cell computed from the whole itinerary; the cell element is the returned element. */
function cell(content: (itinerary: Itinerary) => SimpleComponentDef): CellRendererTransformer {
  return (_value, row) => new RenderableValue(content(row as Itinerary), 'journey-cell');
}

/** One record per itinerary: the card, and below it the legs of the selected journey (see the styles). */
const columns: ResponsiveColumnDefinitions = [
  {
    name: 'stacked',
    cssClass: 'journey-grid-stacked',
    rows: 2,
    columns: [
      createColumn('journey', () => t('journey.columns.journey'), cell(summaryCell), {
        sortable: false,
        rendererOptions: {},
      }),
      createColumn('route', () => t('journey.legsLabel'), cell(routeCell), { sortable: false, rendererOptions: {} }),
    ],
  },
];

const records = ref<RowValue[]>([]);
const recentlyAdded = useRecentlyAdded(records, 'id');

watch(
  visible,
  (itineraries) => {
    records.value = itineraries;
  },
  { immediate: true },
);

/** Highlights the journeys a refresh of the same page added or changed; a new page or query highlights nothing. */
watch(
  () => props.journeys,
  (current, previous) => {
    const itineraries = current?.itineraries ?? [];
    if (!previous) return;
    const before = new Map(previous.itineraries.map((entry) => [entry.id, JSON.stringify(entry)]));
    if (!itineraries.some((entry) => before.has(entry.id))) return;
    const added = itineraries.filter((entry) => !before.has(entry.id)).map((entry) => entry.id);
    const changed = itineraries
      .filter((entry) => before.has(entry.id) && before.get(entry.id) !== JSON.stringify(entry))
      .map((entry) => entry.id);
    if (added.length) recentlyAdded.addRecentlyAdded(added, HIGHLIGHT_MS);
    if (changed.length) recentlyAdded.addRecentlyUpdated(changed, HIGHLIGHT_MS);
  },
  { immediate: true },
);

function rowClass(item: RowValue): Record<string, boolean> {
  return { 'journey-card': true, 'journey-card--selected': item.id === props.selectedId };
}

function summaryId(itinerary: Itinerary): string {
  return `${headingId}-${itinerary.id}`;
}

/** Named services in boarding order, including repeated line numbers after a transfer. */
function lineBadges(legs: Leg[]): SimpleComponentDef | null {
  const rides = legs.filter((leg) => leg.mode !== 'walk' && leg.line?.trim());
  if (!rides.length) return null;
  return el(
    'span',
    { class: 'journey-lines' },
    ...rides.flatMap((leg, index) => [
      index > 0 && el('span', { 'aria-hidden': 'true' }, ' → '),
      el(
        'span',
        { class: ['journey-line-badge', `mode-${leg.mode}`], title: modeName(leg.mode) },
        el('VIcon', { icon: LEG_ICONS[leg.mode], size: 'x-small', 'aria-hidden': 'true' }),
        leg.line,
      ),
    ]),
  );
}

/** The summary selects the journey. The separate arrow opens its details. */
function summaryCell(itinerary: Itinerary): SimpleComponentDef {
  const selected = itinerary.id === props.selectedId;
  const mode = itinerary.legs.find((leg) => leg.mode !== 'walk')?.mode;
  const illustrated = lively.value && (mode === 'rail' || mode === 'bus');
  const times = t('journey.times', {
    departure: formatTime(itinerary.scheduled_departure, departureZone(itinerary)),
    arrival: formatTime(itinerary.scheduled_arrival, arrivalZone(itinerary)),
  });
  const [boarding, alighting] = endStops(itinerary);
  const delay = arrivalDelay(itinerary);
  const transfersText = t('journey.transfers', { count: itinerary.transfers }, itinerary.transfers);
  return el(
    'div',
    { class: { 'journey-card-content': true, 'has-scene': illustrated, 'by-rail': mode === 'rail' } },
    el(
      'button',
      {
        type: 'button',
        id: summaryId(itinerary),
        class: 'journey-card-select',
        'aria-pressed': selected ? 'true' : 'false',
        onClick: () => emit('select', selected ? null : itinerary.id),
      },
      lively.value && lineBadges(itinerary.legs),
      el(
        'span',
        { class: 'journey-card-line journey-summary' },
        el('strong', { class: 'journey-times' }, times),
        ' ',
        el(
          'span',
          { class: 'journey-stops' },
          el('span', { class: 'journey-stop' }, boarding),
          ' → ',
          el('span', { class: 'journey-stop' }, alighting),
        ),
      ),
      ' ',
      el(
        'span',
        { class: 'journey-card-line journey-facts text-body-medium' },
        ...modeMinutes(itinerary).flatMap(([mode, minutes]) => [
          el(
            'span',
            { class: 'journey-mode-total' },
            el('VIcon', { icon: LEG_ICONS[mode], size: 'small', 'aria-hidden': 'true' }),
            el('span', { class: 'visually-hidden' }, modeName(mode)),
            ` ${duration(minutes)}`,
          ),
          ' ',
        ]),
        el(
          'span',
          { class: 'journey-transfers', title: transfersText },
          el('VIcon', { icon: 'mdi-swap-horizontal', size: 'small', 'aria-hidden': 'true' }),
          el('span', { class: 'visually-hidden' }, transfersText),
          el('span', { 'aria-hidden': 'true' }, ` ${itinerary.transfers}`),
        ),
        ' ',
        delay !== null &&
          el(
            'span',
            { class: { 'journey-delay': true, 'text-error font-weight-bold': delay > 0 } },
            el('span', { class: 'visually-hidden' }, `${t('journey.arrivalDelay')} `),
            delayText(delay),
          ),
      ),
      illustrated &&
        el('TransitScene', {
          train: mode === 'rail',
          late: (delay ?? 0) > 0,
          happy: selected,
          cityOnly: itinerary.id !== (props.selectedId ?? visible.value[0]?.id),
        }),
    ),
    el('VBtn', {
      icon: 'mdi-chevron-right',
      size: 'x-small',
      variant: 'text',
      'aria-label': t('journey.details'),
      'aria-describedby': summaryId(itinerary),
      class: 'journey-details-button',
      onClick: () => emit('details', itinerary.id),
    }),
  );
}

/** The legs of the selected journey with the expected times and the save buttons; nothing for another journey. */
function routeCell(itinerary: Itinerary): SimpleComponentDef {
  if (itinerary.id !== props.selectedId) return el('div', { class: 'journey-route-closed' });
  const expected = expectedText(itinerary);
  const describedBy = summaryId(itinerary);
  return el(
    'div',
    {},
    expected && el('p', { class: 'journey-expected text-body-medium' }, expected),
    el(
      'ul',
      { class: 'journey-legs', role: 'list', 'aria-label': t('journey.legsLabel') },
      ...itinerary.legs.map(legItem),
    ),
    el(
      'div',
      { class: 'journey-actions' },
      el('SaveRouteButton', {
        from: itinerary.legs[0]?.from ?? null,
        to: itinerary.legs.at(-1)?.to ?? null,
        size: 'small',
        describedBy,
        class: 'journey-save-route',
      }),
      // Journeys (E item 59, D item 46).
      el('SaveJourneyButtons', { itinerary, size: 'small', describedBy, class: 'journey-save-journey' }),
    ),
  );
}

/** The boarding stop of the first ride and the alighting stop of the last; start and end of a walk-only journey. */
function endStops(itinerary: Itinerary): [string, string] {
  const rides = itinerary.legs.filter((leg) => leg.mode !== 'walk');
  const first = rides[0] ?? itinerary.legs[0];
  const last = rides.at(-1) ?? itinerary.legs.at(-1);
  return [first?.from.name ?? '', last?.to.name ?? ''];
}

function modeName(mode: Leg['mode']): string {
  return mode === 'walk' ? t('journey.walk') : t(`departures.modes.${mode}`);
}

function legItem(leg: Leg): SimpleComponentDef {
  const times = t('journey.legFromTo', {
    departure: formatTime(leg.from.scheduled, leg.from.time_zone),
    from: leg.from.name,
    arrival: formatTime(leg.to.scheduled, leg.to.time_zone),
    to: leg.to.name,
  });
  const source = leg.delay_source && delaySourceText(leg.delay_source, leg.delay_minutes ?? 0);
  // An estimate is the usual source: its label is for screen readers only.
  const estimate = leg.delay_source === 'estimate';
  const delay =
    leg.delay_minutes === null ? null : [delayText(leg.delay_minutes), !estimate && source].filter(Boolean).join(' ');
  return el(
    'li',
    { class: 'journey-leg text-body-medium' },
    el('VIcon', { icon: LEG_ICONS[leg.mode], size: 'small', 'aria-hidden': 'true', class: 'mr-1' }),
    el('span', { class: 'journey-leg-name' }, legName(leg)),
    leg.operator && el('OperatorName', { operator: leg.operator, class: 'journey-leg-operator' }),
    el('span', { class: 'journey-leg-times text-medium-emphasis' }, times),
    leg.from.platform && el('span', {}, platformText(leg.mode, leg.from.platform)),
    delay !== null &&
      el(
        'span',
        { class: { 'text-error font-weight-bold': (leg.delay_minutes ?? 0) > 0 } },
        delay,
        estimate && el('span', { class: 'd-sr-only' }, ` ${source}`),
      ),
    leg.ticket_url && el('a', { href: leg.ticket_url, target: '_blank', rel: 'noopener' }, t('journey.tickets')),
  );
}

function duration(minutes: number): string {
  if (minutes < 60) return t('journey.minutes', { minutes });
  return t('journey.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

function delayText(minutes: number): string {
  if (minutes > 0) return t('departures.delay', { minutes });
  if (minutes < 0) return t('departures.early', { minutes: -minutes });
  return t('departures.onTime');
}

function legName(leg: Leg): string {
  if (leg.mode === 'walk') {
    return leg.distance_m === null
      ? t('journey.walk')
      : t('journey.walkDistance', { distance: Math.round(leg.distance_m) });
  }
  const params = { mode: t(`departures.modes.${leg.mode}`), line: leg.line ?? '', headsign: leg.headsign };
  return (leg.headsign ? t('journey.ride', params) : t('journey.rideNoHeadsign', params)).trim();
}

/** The expected departure and arrival where they differ from the timetable. */
function expectedText(itinerary: Itinerary): string {
  const parts: string[] = [];
  const { expected_departure: departure, expected_arrival: arrival } = itinerary;
  const [fromZone, toZone] = [departureZone(itinerary), arrivalZone(itinerary)];
  if (departure && formatTime(departure, fromZone) !== formatTime(itinerary.scheduled_departure, fromZone)) {
    parts.push(t('journey.expectedDeparture', { time: formatTime(departure, fromZone) }));
  }
  if (arrival && formatTime(arrival, toZone) !== formatTime(itinerary.scheduled_arrival, toZone)) {
    parts.push(t('journey.expectedArrival', { time: formatTime(arrival, toZone) }));
  }
  return parts.join('. ');
}

/** Moves the focus to the first journey's card, e.g. after a new page has loaded. */
async function focusFirst(): Promise<void> {
  await nextTick();
  root.value?.querySelector<HTMLElement>('.journey-card-select')?.focus();
}

defineExpose({ focusFirst });
</script>

<style scoped>
.journey-list {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.journey-list > * {
  flex: none;
}

.journey-list-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0 12px;
}

.journey-list-controls > .journey-filter {
  flex: 3 1 16em;
}

.journey-list-controls > .journey-sort {
  flex: 1 1 10em;
}

.journey-list > .journey-grid {
  flex: 1 1 auto;
  height: 100%;
  min-height: 15em;
}

/* The column headers name the cells for assistive technology; the list shows no header row. */
.journey-grid :deep(.df-grid.header-container) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.journey-grid :deep(.df-record-grid) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.journey-grid :deep(.df-grid.cell.route) {
  grid-row: calc(var(--row-base) + 2);
}

.journey-grid :deep(.journey-cell) {
  padding: 0 4px;
}

.journey-grid :deep(.journey-card) {
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.journey-grid :deep(.journey-card--selected) {
  border-left: 4px solid rgb(var(--v-theme-primary));
}

.journey-grid :deep(.journey-card-content) {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* The whole card selects the journey; its two lines are the button's text. */
.journey-grid :deep(.journey-card-select) {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 4px;
  border-radius: 4px;
  color: inherit;
  font: inherit;
  text-align: start;
  background: none;
  border: 0;
  cursor: pointer;
}

.journey-grid :deep(.journey-card-select:hover) {
  background-color: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
}

.journey-grid :deep(.journey-card-select:focus-visible) {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.journey-grid :deep(.journey-card-line) {
  display: flex;
  align-items: center;
  gap: 2px 10px;
  min-width: 0;
}

.journey-grid :deep(.journey-summary) {
  font-size: 1rem;
}

/*
 * The stops move to a line of their own when less than 8em is left beside the times (large text on a narrow screen);
 * the two stop names share the space equally, a shorter one leaving the rest to the other, each cut on its own.
 */
.journey-grid :deep(.journey-summary) {
  flex-wrap: wrap;
}

.journey-grid :deep(.journey-stops) {
  flex: 1 1 8em;
  display: flex;
  min-width: 0;
  white-space: pre;
}

.journey-grid :deep(.journey-stop) {
  flex: 1 1 0;
  max-width: max-content;
  min-width: 2.5em;
  overflow: hidden;
  text-overflow: ellipsis;
}

.journey-grid :deep(.journey-times),
.journey-grid :deep(.journey-delay),
.journey-grid :deep(.journey-transfers),
.journey-grid :deep(.journey-mode-total) {
  flex: none;
  white-space: nowrap;
}

.journey-grid :deep(.journey-facts) {
  flex-wrap: wrap;
  column-gap: 8px;
}

.journey-grid :deep(.journey-card-content) .v-icon {
  margin-inline-end: 1px;
}

.journey-grid :deep(.journey-cell.route:has(> .journey-route-closed)) {
  display: none;
}

.journey-grid :deep(.journey-cell.route) {
  padding: 0 8px 12px;
}

.journey-grid :deep(.journey-actions) {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@keyframes journey-card-flash {
  0%,
  100% {
    background-color: transparent;
  }

  30% {
    background-color: color-mix(in srgb, rgb(var(--v-theme-primary)) 16%, transparent);
  }
}

.journey-grid :deep(.journey-card.state-adding),
.journey-grid :deep(.journey-card.state-updated) {
  animation: journey-card-flash 1.5s ease-in-out;
}

@media (prefers-reduced-motion: reduce) {
  .journey-grid :deep(.journey-card.state-adding),
  .journey-grid :deep(.journey-card.state-updated) {
    animation: none;
    background-color: color-mix(in srgb, rgb(var(--v-theme-primary)) 8%, transparent);
  }
}

.journey-grid :deep(.journey-legs) {
  list-style: none;
  padding: 0;
  margin: 4px 0;
}

.journey-grid :deep(.journey-leg) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
}

.journey-grid :deep(.journey-times),
.journey-grid :deep(.journey-leg-times) {
  font-variant-numeric: tabular-nums;
}

.experience-lively .journey-grid :deep(.journey-card-select:focus-visible) {
  outline-offset: 2px;
}
.experience-lively .journey-grid :deep(.journey-cell) {
  padding-inline: 5px;
}
.experience-lively .journey-grid :deep(.journey-card) {
  border: none;
}
.experience-lively .journey-grid :deep(.journey-card-content) {
  position: relative;
  margin-block: 4px;
  border-radius: 1.15rem;
  background: linear-gradient(112deg, #fff4e3, #ffd1ab);
  color: #211933;
  box-shadow: inset 0 -3px #24193714;
}
.experience-lively .journey-grid :deep(.by-rail) {
  background: linear-gradient(112deg, #f8f2ff, #d2c2ff);
}
.experience-lively .journey-grid :deep(.journey-card-content:has([aria-pressed='true'])) {
  background: linear-gradient(112deg, #e8ffd9, #9ceac9);
  box-shadow: inset 0 0 0 2px #237957;
}
.experience-lively .v-theme--dark .journey-grid :deep(.journey-card-content) {
  background: linear-gradient(112deg, #392741, #744152);
  color: #fff;
}
.experience-lively .v-theme--dark .journey-grid :deep(.by-rail) {
  background: linear-gradient(112deg, #302a52, #55418e);
}
.experience-lively .v-theme--dark .journey-grid :deep(.journey-card-content:has([aria-pressed='true'])) {
  background: linear-gradient(112deg, #16363a, #285954);
  box-shadow: inset 0 0 0 2px #98edcc;
}
.experience-lively .journey-grid :deep(.journey-card-content:has([aria-pressed='true']) .dragon) {
  width: 51%;
  right: 2%;
}
.experience-lively .journey-grid :deep(.journey-card-select) {
  padding: 0.8rem 3rem 0.8rem 0.85rem;
  border-radius: inherit;
  gap: 0.35rem;
  width: 100%;
}
.experience-lively .journey-grid :deep(.journey-details-button) {
  position: absolute;
  right: 0.45rem;
  top: 0.55rem;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  width: 2rem;
  height: 2rem;
}
.experience-lively .journey-grid :deep(.journey-summary) {
  flex-direction: column;
  align-items: start;
}
.experience-lively .journey-grid :deep(.journey-stops) {
  flex: auto;
  width: 100%;
  font-weight: 620;
}
.experience-lively .journey-grid :deep(.journey-times) {
  font-size: clamp(1.25rem, 5vw, 1.65rem);
  font-weight: 830;
  letter-spacing: -0.025em;
  line-height: 1.15;
  white-space: normal;
}
.experience-lively .journey-grid :deep(.has-scene .journey-card-select) {
  padding-right: min(32%, 9rem);
}
.experience-lively .journey-grid :deep(.transit-scene) {
  position: absolute;
  right: 2px;
  bottom: 3px;
  width: min(30%, 8.5rem);
  max-height: calc(100% - 3rem);
  border-bottom-right-radius: 1rem;
  overflow: hidden;
  pointer-events: none;
}
.journey-grid :deep(.journey-lines) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.2rem;
}
.journey-grid :deep(.journey-line-badge) {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  padding: 0.15rem 0.45rem;
  max-width: 100%;
  overflow-wrap: anywhere;
  border-radius: 0.55rem;
  color: #211933;
  background: #ffbe7c;
  font-size: 0.875rem;
  font-weight: 780;
}
.journey-grid :deep(.mode-rail) {
  background: #c3afff;
}
.experience-lively .journey-grid :deep(.journey-delay.text-error) {
  background: rgb(var(--v-theme-surface));
  padding-inline: 0.35rem;
  border-radius: 0.45rem;
}

.experience-lively .journey-grid :deep(.journey-mode-total),
.experience-lively .journey-grid :deep(.journey-transfers) {
  padding-inline: 6px;
  border-radius: 8px;
  background: rgba(var(--v-theme-secondary), 0.12);
  font-weight: 600;
}

.experience-lively .journey-grid :deep(.journey-transfers) {
  background: rgba(255, 195, 32, 0.2);
}

.experience-lively .journey-grid :deep(.journey-legs) {
  border-inline-start: 3px solid rgb(var(--v-theme-secondary));
  margin-inline-start: 6px;
  padding-inline-start: 14px;
}

.experience-lively .journey-grid :deep(.journey-leg) {
  position: relative;
  padding-block: 3px;
}

.experience-lively .journey-grid :deep(.journey-leg::before) {
  content: '';
  position: absolute;
  inset-inline-start: -21px;
  top: 0.6em;
  width: 11px;
  height: 11px;
  box-sizing: border-box;
  background: rgb(var(--v-theme-surface));
  border: 3px solid rgb(var(--v-theme-secondary));
  border-radius: 50%;
}

@media (prefers-reduced-motion: no-preference) {
  .experience-lively .journey-grid :deep(.journey-legs) {
    animation: unfold-legs 250ms ease-out;
  }

  @keyframes unfold-legs {
    from {
      transform: translateY(-5px);
      opacity: 0.6;
    }
  }
}
</style>
