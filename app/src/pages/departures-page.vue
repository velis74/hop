<template>
  <v-container class="departures-page" :class="{ 'departures-page--wide': wide }">
    <h1
      ref="pageHeading"
      tabindex="-1"
      class="text-headline-large mb-4"
      :class="{ 'visually-hidden': !showForm, 'transit-heading': !from }"
    >
      <span>{{ t('pages.departures.title') }}</span>
      <transit-scene v-if="!from" />
    </h1>

    <!-- Finding transport for a journey section (D item 46). -->
    <finding-transport-banner class="mb-4" />

    <template v-if="showForm">
      <p v-if="locating" class="mb-4">
        <v-progress-circular indeterminate size="20" width="2" class="mr-2" aria-hidden="true" />
        {{ t('departures.locating') }}
      </p>
      <div v-else-if="locationMessage" class="d-flex flex-wrap align-center ga-2 mb-4">
        <p>{{ locationMessage }}</p>
        <v-btn v-if="locationRetry" variant="outlined" prepend-icon="mdi-crosshairs-gps" @click="locate">
          {{ t('departures.locateAgain') }}
        </v-btn>
      </div>
    </template>

    <journey-form
      v-show="showForm"
      v-model:to="to"
      v-model:time-mode="timeMode"
      v-model:time="time"
      :from="from"
      :submit-label="!wide && to ? t('home.showJourneys') : undefined"
      class="mb-4"
      @update:from="chooseFrom"
      @submit="showList"
    />

    <div v-if="step === 'list' && !wide" class="search-summary mb-4">
      <p class="search-summary-text">{{ summary }}</p>
      <v-btn variant="outlined" prepend-icon="mdi-pencil" @click="showFormStep">{{ t('home.change') }}</v-btn>
    </div>

    <div class="departures-columns">
      <div ref="listColumn" class="departures-list-column">
        <div v-show="step !== 'details'">
          <journey-results
            v-if="from && to"
            v-model:itinerary="itinerary"
            :from="from"
            :to="to"
            :time-mode="timeMode"
            :time="time"
          />
          <p v-else-if="to" class="mb-4">{{ t('journey.chooseFrom') }}</p>
          <template v-else-if="from">
            <missed-it :stops="nearbyChecked.length ? nearbyChecked : [from]" class="mb-4" />
            <nearby-stops
              v-model="nearbySelected"
              v-model:owner="nearbyOwner"
              :stop="from"
              class="mb-4"
              @checked-stops="nearbyChecked = $event"
              @chips="nearbyChips = $event"
            />
            <departures-board :stop="boardStop ?? from" :stop-ids="boardStopIds" :show-stop="boardShowsStop" />
          </template>
        </div>
        <div ref="detailsContainer">
          <router-view v-slot="{ Component }">
            <component :is="Component" @back="backToList" />
          </router-view>
        </div>
      </div>

      <div v-if="from || details.mapRoute" class="departures-map-column">
        <stop-map
          :stop="from"
          :itinerary="to ? itinerary : null"
          :route="details.mapRoute"
          v-bind="departuresView ? { nearby: nearbyChips, position } : {}"
          class="departures-map"
        />
      </div>
    </div>

    <div aria-live="polite" aria-atomic="true" class="visually-hidden">
      {{ viewAnnouncement }}
    </div>

    <p class="data-attribution text-body-medium mt-6">
      <router-link to="/about">{{ t('about.sourcesHeading') }}</router-link>
    </p>
  </v-container>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { type RouteLocationRaw, useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';

import { type Itinerary, nearbyStops as fetchNearbyStops, stop as fetchStop, type Stop } from '../api/hop-api';
import DeparturesBoard from '../components/departures-board.vue';
import FindingTransportBanner from '../components/finding-transport-banner.vue';
import JourneyForm, { type TimeMode } from '../components/journey-form.vue';
import JourneyResults from '../components/journey-results.vue';
import MissedIt from '../components/missed-it.vue';
import NearbyStops, { type NearbyChip } from '../components/nearby-stops.vue';
import StopMap from '../components/stop-map.vue';
import TransitScene from '../components/transit-scene.vue';
import { RETURN_TO_OVERVIEW } from '../composables/detail-locations';
import {
  plannerPrefill,
  planningQuery,
  useFindingTransport,
  withPlanningQuery,
} from '../composables/finding-transport';
import { timeZoneStop } from '../composables/time-zone';
import { type Coordinates, currentPosition, watchGrantedPosition } from '../composables/use-geolocation';
import { formatTime } from '../composables/use-time-format';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { useTripDetailsStore } from '../stores/trip-details';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const display = useDisplay();
const details = useTripDetailsStore();

/** Wide screens show the form, the list (or the details) and the map at once. */
const wide = computed(() => display.mdAndUp.value);

const locating = ref(false);
const locationMessage = ref('');
const locationRetry = ref(false);

const LAST_FROM_KEY = 'hop.lastFrom';

const from = ref<Stop | null>(null);
const to = ref<Stop | null>(null);
const timeMode = ref<TimeMode>('now');
const time = ref('');
const itinerary = ref<Itinerary | null>(null);

/**
 * Ids of the checked chips of the nearby stops (From among them) and the From stop they belong to; the board shows
 * From until they are known for the current From.
 */
const nearbySelected = ref<string[]>([]);
const nearbyOwner = ref<string | null>(null);
const nearbyChecked = ref<Stop[]>([]);
const nearbyChips = ref<NearbyChip[]>([]);
const boardStopIds = computed(() => {
  if (!from.value) return [];
  return nearbyOwner.value === from.value.id && nearbySelected.value.length ? nearbySelected.value : [from.value.id];
});
/** The board is named after its first stop in chip order. */
const boardStop = computed(
  () => nearbyChips.value.find((chip) => chip.checked && boardStopIds.value.includes(chip.stop.id))?.stop ?? from.value,
);
/** The board names the stop of each departure unless it lists From alone. */
const boardShowsStop = computed(() => boardStopIds.value.length > 1 || boardStopIds.value[0] !== from.value?.id);

/** The map shows the departures board's stops: neither journeys nor a ride. */
const departuresView = computed(() => Boolean(from.value) && !to.value && !details.mapRoute);

/* ---- Device position on the map, only while the location permission is granted ------------------------------ */
const position = ref<Coordinates | null>(null);
let stopFollowing: (() => void) | null = null;

onMounted(() => (stopFollowing = watchGrantedPosition((coords) => (position.value = coords))));
onBeforeUnmount(() => stopFollowing?.());
/* ---- End of device position ------------------------------------------------------------------------------------ */

/**
 * The view on narrow screens: the form (with the departures board of From when To is empty), the journeys with the
 * form collapsed to a summary, or the details. Wide screens show the form in every view and the details in place of
 * the list.
 */
const step = computed<'form' | 'list' | 'details'>(() => {
  if (route.name === 'ride' || route.name === 'journey') return 'details';
  return !wide.value && route.query.view === 'list' && from.value && to.value ? 'list' : 'form';
});
const showForm = computed(() => wide.value || step.value === 'form');

const pageHeading = ref<HTMLElement | null>(null);
const listColumn = ref<HTMLElement | null>(null);
const detailsContainer = ref<HTMLElement | null>(null);
const viewAnnouncement = ref('');

/** The stop last chosen as From on this device. */
function lastFrom(): Stop | null {
  try {
    const stop = JSON.parse(readDeviceValue(LAST_FROM_KEY) ?? 'null');
    if (!stop || typeof stop.id !== 'string' || typeof stop.name !== 'string') return null;
    return { ...stop, modes: Array.isArray(stop.modes) ? stop.modes : [] };
  } catch {
    return null;
  }
}

// The location message stays while From is the stop restored from the last visit.
let restoredFromId: string | null = null;

function useLastFrom(): void {
  if (from.value) return;
  from.value = lastFrom();
  restoredFromId = from.value?.id ?? null;
}

/* ---- Finding transport for a journey section (D item 46) ------------------------------------------------------ */
// `?journey=<id>&section=<sectionId>` (optional `&ride=<rideId>`) fills From, To and the time and lists the results.
// The fields are filled before the watchers below exist, so that opening or reloading the page keeps its view.
const findingTransport = useFindingTransport();

function prefillPlanner(): void {
  const context = findingTransport.value;
  if (!context) return;
  const prefill = plannerPrefill(context);
  from.value = prefill.from;
  to.value = prefill.to;
  timeMode.value = prefill.timeMode;
  time.value = prefill.time;
}

prefillPlanner();
watch(
  () => JSON.stringify(planningQuery(route.query)),
  () => prefillPlanner(),
);
/* ---- End of finding transport ---------------------------------------------------------------------------------- */

/** The stop of `?stop=`; the list keeps it when the details close. */
const queryStopId = computed(() =>
  typeof route.query.stop === 'string' && route.query.stop ? route.query.stop : null,
);
let listStopId: string | null = queryStopId.value;

/** Opens the stop `id` (`?stop=`) as From; an unknown or unavailable stop is said in the location message. */
async function openStop(id: string): Promise<void> {
  locationRetry.value = false;
  try {
    const found = await fetchStop(id);
    if (queryStopId.value !== id) return;
    from.value = found;
    locationMessage.value = '';
  } catch (failure) {
    if (queryStopId.value !== id) return;
    const notFound = (failure as { response?: { status?: number } }).response?.status === 404;
    locationMessage.value = t(notFound ? 'pages.departures.unknownStop' : 'pages.departures.stopUnavailable');
  }
}

watch(queryStopId, (id) => {
  if (id) listStopId = id;
  if (id && id !== from.value?.id) void openStop(id);
});

/** Fills an empty From with the stop nearest to the device, else with the From stop chosen last on this device. */
async function locate(): Promise<void> {
  locating.value = true;
  locationMessage.value = '';
  const result = await currentPosition();
  if ('failure' in result) {
    locating.value = false;
    locationMessage.value = t(`departures.locationFailure.${result.failure}`);
    locationRetry.value = result.failure === 'unavailable' || result.failure === 'timeout';
    useLastFrom();
    return;
  }
  locationRetry.value = false;
  const { lat, lon } = result.coords;
  try {
    let stops = await fetchNearbyStops(lat, lon, 1000);
    if (!stops.length) stops = await fetchNearbyStops(lat, lon, 5000);
    if (!stops.length) {
      locationMessage.value = t('departures.noNearbyStop');
      useLastFrom();
    } else if (!from.value) from.value = stops[0];
  } catch {
    locationMessage.value = t('departures.locationFailure.stops');
    locationRetry.value = true;
    useLastFrom();
  } finally {
    locating.value = false;
  }
}

/** The view without details: the journeys on their own (narrow screens) or the form. */
function viewLocation(list: boolean): RouteLocationRaw {
  return {
    name: 'departures',
    query: { ...(listStopId ? { stop: listStopId } : {}), ...(list ? { view: 'list' } : {}) },
  };
}

/** A From chosen in the form, kept in the address (`?stop=`) unless the page finds transport for a journey. */
function chooseFrom(stop: Stop | null): void {
  from.value = stop;
  if (findingTransport.value) return;
  listStopId = stop?.id ?? null;
  // Details close on a changed search (below).
  if (step.value === 'details') return;
  const location = viewLocation(step.value === 'list');
  if (router.resolve(location).fullPath !== route.fullPath) void router.replace(location);
}

watch(
  () => from.value?.id,
  () => {
    // A From filled for a journey section is not kept as the last From.
    if (!from.value || findingTransport.value) return;
    writeDeviceValue(
      LAST_FROM_KEY,
      JSON.stringify({
        id: from.value.id,
        name: from.value.name,
        lat: from.value.lat,
        lon: from.value.lon,
        modes: from.value.modes,
        time_zone: from.value.time_zone,
      }),
    );
    if (from.value.id !== restoredFromId) locationMessage.value = '';
    restoredFromId = null;
  },
);

watch(to, (value) => {
  if (!value) itinerary.value = null;
});

/** Route names of this page's views. */
const PAGE_VIEWS = new Set(['departures', 'ride', 'journey']);

/** The location each location this page pushed was pushed from, for histories that do not keep it. */
const pushedFrom = new Map<string, string>();

function push(raw: RouteLocationRaw): void {
  const location = withPlanningQuery(raw, route.query);
  const target = router.resolve(location).fullPath;
  if (target === route.fullPath) return;
  pushedFrom.set(target, route.fullPath);
  void router.push(location);
}

/** The location the current one was opened from, when it is in this tab's history. */
function previousLocation(): string | null {
  const back = router.options.history.state.back;
  return typeof back === 'string' ? back : (pushedFrom.get(route.fullPath) ?? null);
}

/**
 * Goes back in the history when the current view was opened from `raw` (or, with `anyPageView`, from any view of this
 * page), else replaces the view with `raw`.
 */
function returnTo(raw: RouteLocationRaw, anyPageView = false): void {
  const location = withPlanningQuery(raw, route.query);
  const target = router.resolve(location).fullPath;
  const previous = previousLocation();
  const isPageView = previous !== null && anyPageView && PAGE_VIEWS.has(String(router.resolve(previous).name));
  if (previous === target || isPageView) router.back();
  else void router.replace(location);
}

function showList(): void {
  if (!from.value || !to.value) return;
  push(viewLocation(true));
}

function showFormStep(): void {
  returnTo(viewLocation(false));
}

function backToList(): void {
  // Details opened from the Overview return to it.
  if (route.query.return === RETURN_TO_OVERVIEW) {
    const previous = previousLocation();
    if (previous !== null && router.resolve(previous).name === 'home') router.back();
    else void router.replace({ name: 'home' });
    return;
  }
  returnTo(viewLocation(!wide.value && Boolean(from.value && to.value)), true);
}

const whenText = computed(() => {
  if (timeMode.value === 'now' || !time.value) return t('home.whenNow');
  const zone = timeZoneStop(timeMode.value, from.value, to.value)?.time_zone;
  const formatted = formatTime(LOCALE_TAGS[locale.value as SupportedLocale], new Date(time.value), zone, {
    weekday: true,
  });
  return t(timeMode.value === 'arrive' ? 'home.whenArrive' : 'home.whenDepart', { time: formatted });
});

const summary = computed(() => {
  if (!from.value || !to.value) return '';
  return t('home.summaryJourney', { from: from.value.name, to: to.value.name, when: whenText.value });
});

/** Pushed into an announcement so that the same text is read again. */
function announce(text: string): void {
  viewAnnouncement.value = '';
  void nextTick(() => {
    viewAnnouncement.value = text;
  });
}

let headingObserver: MutationObserver | null = null;

function headingText(heading: HTMLElement): string {
  return heading.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
}

/** The heading of the list shown under or beside the form: the departures board or the journeys. */
function listHeading(): HTMLElement | null {
  return listColumn.value?.querySelector<HTMLElement>('h2') ?? null;
}

/** Moves focus to the heading of the view that is now shown and announces the view. */
async function focusView(): Promise<void> {
  await nextTick();
  let heading: HTMLElement | null | undefined;
  if (step.value === 'details') {
    // The details page loads lazily; it is there after the router has rendered it.
    for (let attempt = 0; attempt < 20 && !heading; attempt += 1) {
      heading = detailsContainer.value?.querySelector<HTMLElement>('h2');
      if (!heading) await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } else if (step.value === 'list' || wide.value || !to.value) {
    // The departures board shows under the form on every screen; the journeys beside it on wide screens.
    heading = listHeading();
  }
  const inList = Boolean(heading);
  heading ??= pageHeading.value;
  if (!heading) return;
  heading.focus();
  headingObserver?.disconnect();
  headingObserver = null;
  if (step.value === 'details') {
    const detailsHeading = heading;
    let announced = headingText(detailsHeading);
    announce(announced);
    // The heading names the ride or journey once it has loaded; the new name is announced, a changed picture is not.
    headingObserver = new MutationObserver(() => {
      const text = headingText(detailsHeading);
      if (text === announced) return;
      announced = text;
      announce(text);
    });
    headingObserver.observe(detailsHeading, { characterData: true, childList: true, subtree: true });
  } else {
    announce(t(inList ? 'home.views.list' : 'home.views.filter', { heading: headingText(heading) }));
  }
}

watch(step, () => void focusView());

// Wide screens have no journeys view of their own; a narrow screen turned wide drops it from the address.
watch(wide, (isWide) => {
  if (isWide && route.query.view === 'list') void router.replace(withPlanningQuery(viewLocation(false), route.query));
});
onBeforeUnmount(() => headingObserver?.disconnect());

// The list changes between the departures board and the journeys while the user edits the form; focus stays in the
// form and the new list is announced.
watch(
  () => Boolean(from.value && to.value),
  async () => {
    if (step.value !== 'form') return;
    await nextTick();
    const heading = listHeading();
    if (heading) announce(t('home.views.list', { heading: headingText(heading) }));
  },
);

// A changed search closes the details shown beside it, and an empty To closes the journeys; From filled in
// automatically (location, last visit) does neither.
watch([() => from.value?.id, () => to.value?.id, timeMode, time], (next, previous) => {
  const filledFrom = previous[0] === undefined && next.slice(1).every((value, index) => value === previous[index + 1]);
  if (filledFrom) return;
  if (step.value === 'details' || (route.query.view === 'list' && !to.value)) {
    void router.replace(withPlanningQuery(viewLocation(false), route.query));
  }
});

onMounted(() => {
  if (queryStopId.value) void openStop(queryStopId.value);
  else if (!from.value) void locate();
  // Narrow screens list the journeys for a journey section in their own view.
  if (findingTransport.value && from.value && to.value && !wide.value && step.value === 'form') {
    void router.replace(withPlanningQuery(viewLocation(true), route.query));
  }
  // A reload keeps `view=list` but not To; the address follows the form that is shown.
  else if (route.query.view === 'list' && step.value === 'form') {
    void router.replace(withPlanningQuery(viewLocation(false), route.query));
  }
  // Details opened directly (a link, a reload) get focus like details opened from the list.
  if (step.value === 'details') void focusView();
});
</script>

<style scoped>
.departures-page {
  max-width: 760px;
}

.departures-page--wide {
  max-width: 1400px;
}

/* A link alone on its line is a touch target of at least 24px (WCAG 2.5.8). */
.data-attribution a {
  display: inline-block;
  padding-block: 4px;
}

.search-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.search-summary-text {
  font-size: 1.125rem;
  font-weight: 500;
}

.departures-columns {
  display: grid;
  gap: 24px;
}

.departures-map :deep(.stop-map-canvas) {
  height: 260px;
}

/* The journeys fill the viewport between the app bar and the footer; their rows scroll inside the table. */
.departures-list-column > :first-child > .journey-results {
  height: calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
}

/* Wide: the departures table fills the list column between the app bar and the footer; its rows scroll inside it. */
.departures-page--wide .departures-list-column > :first-child:has(> .departures-board > .departures-list) {
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
  overflow-y: auto;
}

.departures-page--wide .departures-list-column > :first-child:has(> .departures-board > .departures-list) > * {
  flex: none;
}

.departures-page--wide .departures-list-column > :first-child > .departures-board:has(> .departures-list) {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  container: departures / size;
}

/* The first departure is also in the table. Reserve room for its scrollable rows. */
@container departures (height < 32em) {
  .departures-page--wide :deep(.next-departure) {
    display: none;
  }
}

.departures-page--wide .departures-list-column > :first-child > .departures-board:has(> .departures-list) > :deep(*) {
  flex: none;
}

.departures-page--wide .departures-list-column > :first-child > .departures-board > :deep(.departures-list) {
  flex: 1 1 0;
  min-height: 15em;
}

/* Narrow: the departures table is as high as its rows, at most the viewport between the app bar and the footer. */
.departures-page:not(.departures-page--wide)
  .departures-list-column
  > :first-child
  > .departures-board
  > :deep(.departures-list) {
  height: min(
    var(--departures-list-content-height),
    calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px))
  );
  min-height: 15em;
}

.departures-page--wide .departures-columns {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
}

/* The map stays in view beside the list, as high as the viewport between the app bar and the footer. */
.departures-page--wide .departures-map-column {
  position: sticky;
  top: var(--v-layout-top, 64px);
  height: calc(100dvh - var(--v-layout-top, 64px) - var(--v-layout-bottom, 0px));
}

.departures-page--wide .departures-map {
  height: 100%;
}

.departures-page--wide .departures-map :deep(.stop-map-canvas) {
  height: auto;
}
</style>
