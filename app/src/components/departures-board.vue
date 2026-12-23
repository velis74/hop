<template>
  <slot v-if="$slots.preview" name="preview" :departures="previewDepartures" :now="scheduler.now.value" />
  <section v-else :aria-labelledby="headingId" class="departures-board">
    <h2 :id="headingId" tabindex="-1" class="text-headline-small mb-2">{{ stop.name }}</h2>

    <v-alert v-if="loadError && !departureList" type="warning" variant="tonal" class="mb-4">
      {{ t('departures.unavailable') }}
    </v-alert>
    <p v-else-if="!departureList" class="mb-4">{{ t('departures.loading') }}</p>

    <stale-notice :updated-at="updatedAt" :now="scheduler.now.value" />

    <template v-if="departureList">
      <next-departure
        :departures="departureList"
        :now="scheduler.now.value"
        :show-stop="showStop ?? stopIds.length > 1"
      />
      <departures-list :departures="departureList" :label="listLabel" :show-stop="showStop ?? stopIds.length > 1" />
      <p v-if="!departureList.length" class="mt-2">{{ t('departures.empty', { minutes: WINDOW_MINUTES }) }}</p>
      <p v-if="updatedAt" class="text-body-medium text-medium-emphasis mt-2">
        {{ t('departures.updatedAt', { time: formatTime(new Date(updatedAt)) }) }}
      </p>
    </template>

    <div aria-live="polite" aria-atomic="true" class="visually-hidden">{{ announcement }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { type Departure, departures as fetchDepartures, type Stop } from '../api/hop-api';
import { STALE_MS, useRefreshScheduler } from '../composables/use-refresh-scheduler';
import { useTimeFormat } from '../composables/use-time-format';

import DeparturesList from './departures-list.vue';
import NextDeparture from './next-departure.vue';
import StaleNotice from './stale-notice.vue';

/**
 * `stop` names the board, `stopIds` are the stops whose departures the board merges; `showStop` names the stop of each
 * departure, by default when the board merges more than one stop.
 */
const props = withDefaults(defineProps<{ stop: Stop; stopIds: string[]; showStop?: boolean }>(), {
  showStop: undefined,
});

const WINDOW_MINUTES = 60;

const { t } = useI18n();
const formatTime = useTimeFormat();
const headingId = `${useId()}-heading`;

const departureList = ref<Departure[] | null>(null);
const loadError = ref(false);
const updatedAt = ref<number | null>(null);
const announcement = ref('');
let shownKey = '';
let sequence = 0;

const stopKey = computed(() => props.stopIds.join(','));
const listLabel = computed(() =>
  props.stopIds.length > 1
    ? t('departures.listLabelNearby', { stop: props.stop.name })
    : t('departures.listLabel', { stop: props.stop.name }),
);

const departureKey = (departure: Departure) =>
  `${departure.stop_id}:${departure.trip_id}:${departure.scheduled_departure}`;

function delayLabel(minutes: number): string {
  if (minutes > 0) return t('departures.delay', { minutes });
  if (minutes < 0) return t('departures.early', { minutes: -minutes });
  return t('departures.onTime');
}

/** Texts for the live region: one for each departure whose delay differs from the previous load. */
function delayChanges(previous: Departure[], next: Departure[]): string[] {
  const before = new Map(previous.map((departure) => [departureKey(departure), departure.delay_minutes]));
  return next
    .filter((departure) => {
      const key = departureKey(departure);
      return before.has(key) && before.get(key) !== departure.delay_minutes && departure.delay_minutes !== null;
    })
    .map((departure) => {
      const params = {
        mode: t(`departures.modes.${departure.mode}`),
        line: departure.line,
        headsign: departure.headsign,
        delay: delayLabel(departure.delay_minutes as number),
      };
      return departure.delay_minutes === 0
        ? t('departures.announceOnTime', params)
        : t('departures.announceDelay', params);
    });
}

async function load(): Promise<void> {
  const key = stopKey.value;
  const current = ++sequence;
  try {
    const result = await fetchDepartures(props.stopIds, WINDOW_MINUTES);
    if (current !== sequence) return;
    if (key === shownKey && departureList.value) {
      const changes = delayChanges(departureList.value, result);
      if (changes.length) announcement.value = changes.join(' ');
    }
    departureList.value = result;
    shownKey = key;
    loadError.value = false;
    updatedAt.value = scheduler.now.value;
  } catch {
    if (current === sequence) loadError.value = true;
  }
}

const scheduler = useRefreshScheduler(load);

/** The preview has no stale notice, so after failed refreshes it gets departures only until they are stale. */
const previewDepartures = computed(() => {
  const stale = updatedAt.value === null || scheduler.now.value - updatedAt.value > STALE_MS;
  return loadError.value && stale ? [] : (departureList.value ?? []);
});

// Another stop starts over with an empty board.
watch(
  [() => props.stop.id, stopKey],
  ([stopId], previous) => {
    if (previous && stopId !== previous[0]) {
      departureList.value = null;
      updatedAt.value = null;
      announcement.value = '';
    }
    scheduler.loadNow();
  },
  { immediate: true },
);
</script>

<style scoped>
.departures-board h2 {
  overflow-wrap: anywhere;
}

html.experience-lively .departures-board h2 {
  display: flex;
  align-items: center;
  gap: 0.5em;
  font-weight: 800;
  letter-spacing: -0.025em;
}

/* Station roundel with a short stretch of route on either side. */
html.experience-lively .departures-board h2::before {
  content: '';
  flex: none;
  width: 1.55em;
  height: 1em;
  border-radius: 1em;
  background:
    radial-gradient(circle, #ffdb57 26%, #211844 28% 42%, transparent 44%),
    linear-gradient(#9981ff, #9981ff) center / 100% 24% no-repeat;
}

@media (prefers-reduced-motion: no-preference) {
  html.experience-lively .departures-board h2::before {
    animation: station-arrival 480ms cubic-bezier(0.3, 1.6, 0.5, 1);
  }
}

@keyframes station-arrival {
  from {
    transform: translateX(-30%) scale(0.5);
  }
}
</style>
