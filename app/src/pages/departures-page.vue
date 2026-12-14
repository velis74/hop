<template>
  <v-container class="departures-page" :class="{ 'departures-page--wide': wide }">
    <h1 ref="pageHeading" tabindex="-1" class="text-headline-large mb-4" :class="{ 'visually-hidden': !showSearch }">
      {{ t('pages.departures.title') }}
    </h1>

    <div v-show="showSearch">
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

      <stop-search
        :model-value="from"
        :label="t('pages.departures.stop')"
        class="departures-stop-search mb-4"
        @update:model-value="chooseStop"
      />
    </div>

    <div class="departures-columns">
      <div ref="listColumn" class="departures-list-column">
        <div v-show="step === 'list'">
          <template v-if="from">
            <missed-it :stops="[from, ...nearbyChecked]" class="mb-4" />
            <nearby-stops v-model="nearbySelected" :stop="from" class="mb-4" @checked-stops="nearbyChecked = $event" />
            <departures-board :stop="from" :stop-ids="boardStopIds" />
          </template>
        </div>
        <div ref="detailsContainer">
          <router-view v-slot="{ Component }">
            <component :is="Component" @back="backToList" />
          </router-view>
        </div>
      </div>

      <div v-if="from || details.mapRoute" class="departures-map-column">
        <stop-map :stop="from" :route="details.mapRoute" class="departures-map" />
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

import { nearbyStops as fetchNearbyStops, stop as fetchStop, type Stop } from '../api/hop-api';
import DeparturesBoard from '../components/departures-board.vue';
import MissedIt from '../components/missed-it.vue';
import NearbyStops from '../components/nearby-stops.vue';
import StopMap from '../components/stop-map.vue';
import StopSearch from '../components/stop-search.vue';
import { RETURN_TO_OVERVIEW } from '../composables/detail-locations';
import { currentPosition } from '../composables/use-geolocation';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { useTripDetailsStore } from '../stores/trip-details';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const display = useDisplay();
const details = useTripDetailsStore();

/** Wide screens show the stop search, the board (or the details) and the map at once. */
const wide = computed(() => display.mdAndUp.value);

/** The board, or the details of a ride in its place. */
const step = computed<'list' | 'details'>(() => (route.name === 'ride' ? 'details' : 'list'));
/** Narrow screens show the details alone. */
const showSearch = computed(() => wide.value || step.value === 'list');

const pageHeading = ref<HTMLElement | null>(null);
const listColumn = ref<HTMLElement | null>(null);
const detailsContainer = ref<HTMLElement | null>(null);
const viewAnnouncement = ref('');

const locating = ref(false);
const locationMessage = ref('');
const locationRetry = ref(false);

const LAST_FROM_KEY = 'hop.lastFrom';

const from = ref<Stop | null>(null);
const nearbySelected = ref<string[]>([]);
const nearbyChecked = ref<Stop[]>([]);
const boardStopIds = computed(() => (from.value ? [from.value.id, ...nearbySelected.value] : []));

/** The stop last chosen on this device. */
function lastFrom(): Stop | null {
  try {
    const stop = JSON.parse(readDeviceValue(LAST_FROM_KEY) ?? 'null');
    if (!stop || typeof stop.id !== 'string' || typeof stop.name !== 'string') return null;
    return { ...stop, modes: Array.isArray(stop.modes) ? stop.modes : [] };
  } catch {
    return null;
  }
}

// The location message stays while the stop is the one restored from the last visit.
let restoredFromId: string | null = null;

function useLastFrom(): void {
  if (from.value) return;
  from.value = lastFrom();
  restoredFromId = from.value?.id ?? null;
}

/** The stop of `?stop=`; the list keeps it when the details close. */
const queryStopId = computed(() =>
  typeof route.query.stop === 'string' && route.query.stop ? route.query.stop : null,
);
let listStopId: string | null = queryStopId.value;

/** Opens the board of the stop `id` (`?stop=`); an unknown or unavailable stop is said in the location message. */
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

/** The nearest stop by the device location, else the stop chosen last on this device. */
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

/** A stop chosen in the search: its board in the list view, kept in the address. */
function chooseStop(stop: Stop | null): void {
  if (!stop) return;
  from.value = stop;
  listStopId = stop.id;
  if (step.value === 'list' && queryStopId.value === stop.id) return;
  void router.replace(listLocation());
}

watch(
  () => from.value?.id,
  () => {
    nearbySelected.value = [];
    if (!from.value) return;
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

function listLocation(): RouteLocationRaw {
  return { name: 'departures', query: listStopId ? { stop: listStopId } : {} };
}

/** The location the current one was opened from, when it is in this tab's history. */
function previousLocation(): string | null {
  const back = router.options.history.state.back;
  return typeof back === 'string' ? back : null;
}

/** Goes back in the history when the details were opened from `location`'s page, else replaces them with it. */
function returnTo(location: RouteLocationRaw, pageName: string): void {
  const previous = previousLocation();
  if (previous !== null && router.resolve(previous).name === pageName) router.back();
  else void router.replace(location);
}

function backToList(): void {
  // Details opened from the Overview return to it.
  if (route.query.return === RETURN_TO_OVERVIEW) returnTo({ name: 'home' }, 'home');
  else returnTo(listLocation(), 'departures');
}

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
  } else {
    heading = listColumn.value?.querySelector<HTMLElement>('h2');
  }
  heading ??= pageHeading.value;
  if (!heading) return;
  heading.focus();
  headingObserver?.disconnect();
  headingObserver = null;
  if (step.value === 'details') {
    const detailsHeading = heading;
    announce(headingText(detailsHeading));
    // The heading names the ride once it has loaded; the new name is announced.
    headingObserver = new MutationObserver(() => announce(headingText(detailsHeading)));
    headingObserver.observe(detailsHeading, { characterData: true, childList: true, subtree: true });
  } else {
    announce(t('home.views.list', { heading: headingText(heading) }));
  }
}

watch(step, () => void focusView());
onBeforeUnmount(() => headingObserver?.disconnect());

onMounted(() => {
  if (queryStopId.value) void openStop(queryStopId.value);
  else void locate();
  // Details opened directly (a link, a reload) get focus like details opened from the board.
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

.departures-columns {
  display: grid;
  gap: 24px;
}

.departures-map :deep(.stop-map-canvas) {
  height: 260px;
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
