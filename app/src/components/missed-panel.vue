<template>
  <section ref="root" :aria-labelledby="headingId" class="missed-panel">
    <component
      :is="headingTag"
      :id="headingId"
      ref="heading"
      tabindex="-1"
      class="missed-panel__heading text-title-large"
    >
      {{ t('missed.title') }}
    </component>

    <p v-if="outcome.kind === 'searching'">{{ t('missed.searching') }}</p>
    <v-alert v-else-if="outcome.kind === 'failed'" type="warning" variant="tonal" density="compact">
      {{ t('missed.unavailable') }}
    </v-alert>
    <p v-else-if="outcome.kind === 'none'">{{ outcome.text }}</p>
    <template v-else-if="outcome.kind === 'choices'">
      <p :id="choicesId">{{ outcome.intro }}</p>
      <ul :aria-labelledby="choicesId" class="missed-panel__choices">
        <li v-for="departure in outcome.departures" :key="departureKey(departure)">
          <v-btn variant="outlined" class="missed-panel__choice" @click="emit('choose', departure)">
            {{ choiceLabel(departure) }}
          </v-btn>
        </li>
      </ul>
    </template>
    <template v-else-if="ride && facts">
      <p class="missed-panel__state text-title-large">{{ stateText }}</p>
      <p>{{ rideLabel }}</p>
      <p class="text-body-medium">{{ rideFactsText }}</p>
      <p v-if="facts.arrived && facts.lastStop" class="text-body-medium">
        {{ t('missed.arrived', { stop: facts.lastStop }) }}
      </p>
      <p v-if="statusFailed && !status" class="text-body-medium text-medium-emphasis">
        {{ t('missed.statusUnavailable') }}
      </p>
      <stale-notice :updated-at="updatedAt" :now="scheduler.now.value" />
      <template v-if="gone">
        <div v-if="markOffered" class="missed-panel__mark">
          <template v-if="missedMark === 'marked'">
            <p>{{ t('activeJourney.status.markedMissed') }}</p>
            <v-btn ref="undoButton" variant="outlined" :disabled="markDisabled" @click="mark(false)">
              {{ t('activeJourney.missed.undo') }}
            </v-btn>
          </template>
          <v-btn
            v-else
            ref="markButton"
            variant="outlined"
            prepend-icon="mdi-close-circle-outline"
            :disabled="markDisabled"
            @click="mark(true)"
          >
            {{ t('activeJourney.missed.markMissed') }}
          </v-btn>
        </div>
        <slot name="reachable" :departure="ride" />
      </template>
    </template>

    <div class="missed-panel__actions">
      <v-btn v-if="ride" variant="outlined" prepend-icon="mdi-information-outline" @click="openDetails">
        {{ t('missed.details') }}
      </v-btn>
      <v-btn v-if="searchAnother" ref="searchAnotherButton" variant="outlined" @click="emit('searchAnother')">
        {{ t('activeJourney.missed.searchAnother') }}
      </v-btn>
      <v-btn variant="text" @click="emit('close')">{{ t('missed.close') }}</v-btn>
    </div>

    <div role="status" class="visually-hidden">{{ announcement }}</div>
  </section>
</template>

<script setup lang="ts">
import { type ComponentPublicInstance, computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { type Departure, type RideStatus, tripStatus } from '../api/hop-api';
import { rideLocation } from '../composables/detail-locations';
import {
  announcedKey,
  countdown,
  departureKey,
  type LiveTimes,
  type MissedOutcome,
  rideFacts,
} from '../composables/missed-search';
import { REFRESH_INTERVAL_MS, useRefreshScheduler } from '../composables/use-refresh-scheduler';
import { useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';

import StaleNotice from './stale-notice.vue';

/**
 * `showStop` names the stop of each departure, for a search over several stops. With an active journey,
 * `searchAnother` offers "Search another train"; `markDepartureKey` is the key ({@link departureKey}) of the journey's
 * current ride, for which a "Departed …" or "Cancelled" answer offers "I missed it" (`missedMark` `available`) or
 * "Undo" (`marked`), both disabled with `markDisabled`. The slot `reachable` follows a "Departed …" or "Cancelled"
 * answer.
 */
const props = withDefaults(
  defineProps<{
    outcome: MissedOutcome;
    headingLevel: 3 | 4;
    showStop: boolean;
    searchAnother?: boolean;
    markDepartureKey?: string | null;
    missedMark?: 'available' | 'marked' | null;
    markDisabled?: boolean;
  }>(),
  { searchAnother: false, markDepartureKey: null, missedMark: null, markDisabled: false },
);
const emit = defineEmits<{
  choose: [departure: Departure];
  close: [];
  searchAnother: [];
  markMissed: [missed: boolean];
}>();

const { t } = useI18n();
const formatTime = useTimeFormat();
const { platformText, rideName } = useRideText();
const router = useRouter();

const headingId = `${useId()}-heading`;
const choicesId = `${useId()}-choices`;
const headingTag = computed(() => `h${props.headingLevel}`);
const heading = ref<HTMLElement | null>(null);
const root = ref<HTMLElement | null>(null);

const status = ref<RideStatus | null>(null);
const statusFailed = ref(false);
const updatedAt = ref<number | null>(null);
/** The expected departure, delay and platform last known, kept once the ride has arrived. */
const known = ref<LiveTimes | null>(null);
/** Whether the panel is displayed in the viewport; without IntersectionObserver it counts as always in view. */
const inView = ref(typeof IntersectionObserver === 'undefined');
/** When the last status request was sent, in ms since the epoch. */
let requestedAt: number | null = null;
const announcement = ref('');
let announcedState = '';
let sequence = 0;

const ride = computed(() => (props.outcome.kind === 'ride' ? props.outcome.departure : null));
const facts = computed(() => (ride.value ? rideFacts(ride.value, status.value, known.value) : null));

function choiceLabel(departure: Departure): string {
  const params = {
    ride: rideName(departure.mode, departure.line, departure.headsign),
    stop: departure.stop_name,
    time: formatTime(departure.scheduled_departure, departure.time_zone),
  };
  const label = props.showStop ? t('missed.choiceAtStop', params) : t('missed.choice', params);
  return departure.cancelled ? t('missed.choiceCancelled', { choice: label }) : label;
}

const rideLabel = computed(() => (ride.value ? rideName(ride.value.mode, ride.value.line, ride.value.headsign) : ''));

const rideFactsText = computed(() => {
  if (!ride.value || !facts.value) return '';
  const parts = [
    t('departures.atStop', { stop: ride.value.stop_name }),
    t('departures.scheduled', { time: formatTime(facts.value.scheduled, ride.value.time_zone) }),
  ];
  if (facts.value.platform) parts.push(platformText(ride.value.mode, facts.value.platform));
  return parts.join(' · ');
});

const stateText = computed(() => {
  const current = facts.value;
  if (!current) return '';
  if (current.cancelled) return t('missed.cancelled');
  const left = countdown(new Date(current.departs).getTime(), scheduler.now.value);
  if (left.kind === 'now') return t('missed.departsNow');
  if (left.kind === 'ago') {
    return current.delayMinutes === null
      ? t('missed.departedTimetable', { minutes: left.minutes })
      : t('missed.departed', { minutes: left.minutes });
  }
  const delay = current.delayMinutes ?? 0;
  if (delay > 0) return t('missed.departsInLate', { minutes: left.minutes, delay });
  if (delay < 0) return t('missed.departsInEarly', { minutes: left.minutes, delay: -delay });
  return t('missed.departsIn', { minutes: left.minutes });
});

/** The answer is "Departed …" or "Cancelled". */
const gone = computed(() => {
  const current = facts.value;
  if (!current) return false;
  return current.cancelled || countdown(new Date(current.departs).getTime(), scheduler.now.value).kind === 'ago';
});

const markOffered = computed(
  () => !!ride.value && props.missedMark !== null && departureKey(ride.value) === props.markDepartureKey,
);

const markButton = ref<ComponentPublicInstance | null>(null);
const undoButton = ref<ComponentPublicInstance | null>(null);
const searchAnotherButton = ref<ComponentPublicInstance | null>(null);

/** "I missed it" and "Undo"; focus moves to the button that takes the pressed one's place. */
function mark(missed: boolean): void {
  emit('markMissed', missed);
  if (missed) announcement.value = t('activeJourney.status.markedMissed');
  void nextTick(async () => {
    await nextTick();
    ((missed ? undoButton : markButton).value?.$el as HTMLElement | undefined)?.focus();
  });
}

/** Sets the live region when the ride's state, delay, platform or cancellation differs from the last announcement. */
function announceRide(): void {
  const departure = ride.value;
  const current = facts.value;
  if (!departure || !current) return;
  const key = announcedKey(current, scheduler.now.value);
  if (key === announcedState) return;
  announcedState = key;
  announcement.value = t('missed.announceRide', {
    title: t('missed.title'),
    ride: rideLabel.value,
    stop: departure.stop_name,
    state: stateText.value,
  });
}

async function loadStatus(): Promise<void> {
  const departure = ride.value;
  if (!departure || !inView.value) return;
  const current = ++sequence;
  requestedAt = Date.now();
  try {
    const result = await tripStatus(departure.trip_id, {
      fromStopId: departure.stop_id,
      at: departure.scheduled_departure,
    });
    if (current !== sequence) return;
    const before = facts.value;
    if (result.state !== 'arrived' || result.real_time) known.value = null;
    else if (!known.value && before) {
      known.value = { departs: before.departs, delayMinutes: before.delayMinutes, platform: before.platform };
    }
    status.value = result;
    statusFailed.value = false;
    updatedAt.value = scheduler.now.value;
  } catch {
    if (current !== sequence) return;
    statusFailed.value = true;
  }
  announceRide();
}

const scheduler = useRefreshScheduler(loadStatus);

watch(
  () => (ride.value ? departureKey(ride.value) : null),
  (key) => {
    sequence += 1;
    status.value = null;
    statusFailed.value = false;
    updatedAt.value = null;
    known.value = null;
    requestedAt = null;
    announcedState = '';
    announcement.value = '';
    if (key) scheduler.loadNow();
  },
  { immediate: true },
);

watch(
  () => props.outcome,
  (outcome) => {
    const title = t('missed.title');
    if (outcome.kind === 'searching') {
      // A new search starts the live region again, so that an answer with the same text is announced too.
      announcement.value = '';
      announcedState = '';
    } else if (outcome.kind === 'none') announcement.value = t('missed.announce', { title, text: outcome.text });
    else if (outcome.kind === 'failed')
      announcement.value = t('missed.announce', { title, text: t('missed.unavailable') });
    else if (outcome.kind === 'choices') announcement.value = t('missed.announce', { title, text: outcome.intro });
  },
  { immediate: true },
);

let observer: IntersectionObserver | null = null;

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined' || !root.value) return;
  observer = new IntersectionObserver((entries) => {
    const visible = entries.some((entry) => entry.isIntersecting);
    inView.value = visible;
    if (visible && (requestedAt === null || Date.now() - requestedAt >= REFRESH_INTERVAL_MS)) scheduler.loadNow();
  });
  observer.observe(root.value);
});

onBeforeUnmount(() => observer?.disconnect());

function openDetails(): void {
  const departure = ride.value;
  if (!departure) return;
  void router.push(
    rideLocation(router.currentRoute.value, departure.trip_id, {
      from: departure.stop_id,
      at: departure.scheduled_departure,
    }),
  );
}

/** Moves focus to the panel's heading. */
function focusHeading(): void {
  heading.value?.focus();
}

/** Moves focus to "Search another train". */
function focusSearchAnother(): void {
  (searchAnotherButton.value?.$el as HTMLElement | undefined)?.focus();
}

defineExpose({ focusHeading, focusSearchAnother });
</script>

<style scoped>
.missed-panel {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  padding: 12px 16px;
  margin-block: 12px 16px;
}

.missed-panel__heading {
  margin-bottom: 4px;
}

.missed-panel__choices {
  list-style: none;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-top: 8px;
  padding: 0;
}

/* A choice names the ride, its headsign and its time; the text wraps on narrow screens. */
.missed-panel__choice {
  height: auto;
  min-height: 36px;
  max-width: 100%;
  padding-block: 6px;
  white-space: normal;
  text-align: start;
}

.missed-panel__choice :deep(.v-btn__content) {
  white-space: normal;
  justify-content: flex-start;
}

.missed-panel__mark {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.missed-panel__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
</style>
