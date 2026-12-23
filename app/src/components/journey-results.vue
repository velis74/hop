<template>
  <div class="journey-results">
    <stale-notice :updated-at="updatedAt" :now="scheduler.now.value" />
    <journey-list
      ref="list"
      v-model:max-transfers="maxTransfers"
      :journeys="result"
      :error="loadError"
      :arrive-by="timeMode === 'arrive' ? time : undefined"
      :selected-id="itinerary?.id ?? null"
      @select="select"
      @details="openDetails"
      @earlier="turnPage(result?.earlier_cursor)"
      @later="turnPage(result?.later_cursor)"
    />
    <p v-if="result && updatedAt" class="text-body-medium text-medium-emphasis mt-2">
      {{ t('departures.updatedAt', { time: formatTime(new Date(updatedAt)) }) }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { type Itinerary, type Journeys, journeys as fetchJourneys, type Stop } from '../api/hop-api';
import { withPlanningQuery } from '../composables/finding-transport';
import { useRefreshScheduler } from '../composables/use-refresh-scheduler';
import { useTimeFormat } from '../composables/use-time-format';
import { isPositionStop } from '../journeys/position-stop';
import { useTripDetailsStore } from '../stores/trip-details';

import type { TimeMode } from './journey-form.vue';
import JourneyList from './journey-list.vue';
import StaleNotice from './stale-notice.vue';

const props = defineProps<{ from: Stop; to: Stop; timeMode: TimeMode; time: string }>();
/** The itinerary shown on the map: the one the user selected, null until one is selected or once it is gone. */
const itinerary = defineModel<Itinerary | null>('itinerary', { required: true });

const { t } = useI18n();
const formatTime = useTimeFormat();
const router = useRouter();
const details = useTripDetailsStore();
const list = ref<InstanceType<typeof JourneyList> | null>(null);

const result = ref<Journeys | null>(null);
const loadError = ref(false);
const updatedAt = ref<number | null>(null);
const selectedId = ref<string | null>(null);
/** The transfer limit of the applied journey filter; a page then holds only journeys within it. */
const maxTransfers = ref<number | undefined>(undefined);
/** The page cursor, valid only for the query it was given for. */
const page = ref<{ query: string; cursor: string } | null>(null);
let sequence = 0;

const query = computed(() => {
  const time = props.timeMode === 'now' ? undefined : props.time || undefined;
  // A position as From (a stay without a stop) is planned from its coordinates.
  const start = isPositionStop(props.from)
    ? { fromLat: props.from.lat, fromLon: props.from.lon }
    : { fromStopId: props.from.id };
  return {
    ...start,
    toStopId: props.to.id,
    time,
    arriveBy: props.timeMode === 'arrive',
    maxTransfers: maxTransfers.value,
  };
});
const queryKey = computed(() => JSON.stringify(query.value));
const pageCursor = computed(() => (page.value?.query === queryKey.value ? page.value.cursor : undefined));
const requestKey = computed(() => `${queryKey.value}|${pageCursor.value ?? ''}`);

function pick(journeys: Journeys | null): Itinerary | null {
  const chosen = journeys?.itineraries.find((candidate) => candidate.id === selectedId.value) ?? null;
  if (!chosen) selectedId.value = null;
  return chosen;
}

let focusAfterLoad = false;

async function load(): Promise<void> {
  const current = ++sequence;
  const focus = focusAfterLoad;
  focusAfterLoad = false;
  try {
    const answer = await fetchJourneys({ ...query.value, pageCursor: pageCursor.value });
    if (current !== sequence) return;
    result.value = answer;
    loadError.value = false;
    updatedAt.value = scheduler.now.value;
    itinerary.value = pick(answer);
    details.refreshItinerary(answer.itineraries);
    if (focus) await list.value?.focusFirst();
  } catch {
    if (current === sequence) loadError.value = true;
  }
}

const scheduler = useRefreshScheduler(load);

function select(id: string | null): void {
  selectedId.value = id;
  itinerary.value = pick(result.value);
}

function openDetails(id: string): void {
  const chosen = result.value?.itineraries.find((candidate) => candidate.id === id);
  if (!chosen) return;
  details.openItinerary(chosen);
  void router.push(withPlanningQuery({ name: 'journey', query: { id } }, router.currentRoute.value.query));
}

function turnPage(cursor: string | null | undefined): void {
  if (!cursor) return;
  focusAfterLoad = true;
  page.value = { query: queryKey.value, cursor };
}

// A new transfer limit starts from the first page; clearing it again does not return to a page turned before.
watch(maxTransfers, () => {
  page.value = null;
});

watch(queryKey, () => {
  result.value = null;
  updatedAt.value = null;
  selectedId.value = null;
  itinerary.value = null;
});

watch(requestKey, () => scheduler.loadNow(), { immediate: true });
</script>

<style scoped>
/* The list fills the height the results get; its grid scrolls inside it. */
.journey-results {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.journey-results > * {
  flex: none;
}

.journey-results > .journey-list {
  flex: 1 1 0;
  min-height: 0;
}
</style>
