<template>
  <section :aria-labelledby="headingId" class="ride-page">
    <v-btn variant="text" prepend-icon="mdi-arrow-left" class="mb-2 back-to-list" @click="emit('back')">
      {{ t('details.backToList') }}
    </v-btn>
    <h2
      :id="headingId"
      tabindex="-1"
      class="details-heading text-headline-small mb-2"
      :class="{ 'transit-heading': trip }"
    >
      <span>
        <v-icon v-if="trip" :icon="MODE_ICONS[trip.mode]" size="small" aria-hidden="true" class="mr-1" />
        {{ title }}
      </span>
      <transit-scene v-if="trip" :train="trip.mode === 'rail'" :late="(trip.stops[entry]?.delay_minutes ?? 0) > 0" />
    </h2>

    <stale-notice :updated-at="updatedAt" :now="scheduler.now.value" />

    <v-alert v-if="notFound" type="warning" variant="tonal" class="mb-4">{{ t('ride.notFound') }}</v-alert>
    <v-alert v-else-if="error && !trip" type="warning" variant="tonal" class="mb-4">
      {{ t('ride.unavailable') }}
    </v-alert>
    <p v-else-if="!trip" class="mb-4">{{ t('ride.loading') }}</p>

    <template v-if="trip">
      <div v-if="parts" class="ride-take mb-4">
        <p v-if="exitElsewhere" class="ride-exit-elsewhere">
          {{ t('myRides.exitElsewhere', { stop: exitElsewhere.stop, time: exitElsewhere.time }) }}
        </p>
        <df-select
          v-else
          :model-value="String(exit)"
          :choices="exitChoices"
          :label="t('myRides.getOffAt')"
          :allow-null="false"
          class="ride-exit"
          @update:model-value="chooseExit"
        />
        <take-ride-button
          :parts="exitElsewhere ? [exitElsewhere.part] : parts"
          :expected-arrival="exitElsewhere ? null : expectedArrival"
        />
      </div>
      <ride-section :trip="trip" :entry="entry" :exit="exit" />
      <p v-if="updatedAt" class="text-body-medium text-medium-emphasis mt-2">
        {{ t('departures.updatedAt', { time: formatTime(new Date(updatedAt)) }) }}
      </p>
    </template>

    <div aria-live="polite" aria-atomic="true" class="visually-hidden">{{ announcement }}</div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import type { Trip } from '../api/hop-api';
import RideSection from '../components/ride-section.vue';
import StaleNotice from '../components/stale-notice.vue';
import TakeRideButton from '../components/take-ride-button.vue';
import TransitScene from '../components/transit-scene.vue';
import { rideRoute, stopIndex } from '../composables/map-route';
import { MODE_ICONS, useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';
import { useTrip } from '../composables/use-trip';
import { type MyRidePart, partsOfTrip, sameDeparture, useMyRidesStore } from '../stores/my-rides';
import { useTripDetailsStore } from '../stores/trip-details';

const emit = defineEmits<{ back: [] }>();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const myRides = useMyRidesStore();
const formatTime = useTimeFormat();
const { delayText, rideName } = useRideText();
const details = useTripDetailsStore();
const headingId = `${useId()}-heading`;
const announcement = ref('');

const tripId = computed(() => (typeof route.params.tripId === 'string' ? route.params.tripId : null));
const queryValue = (name: 'from' | 'to' | 'at') => (typeof route.query[name] === 'string' ? route.query[name] : null);

/** The stop chosen on this page, as an index of the ride's stops; a ride can call at a stop twice. */
const chosenExit = ref<number | null>(null);

/** The boarding stop: `from`, at the departure time `at` when the ride calls there more than once. */
function entryOf(value: Trip): number {
  return stopIndex(value, queryValue('from'), null, 0, { time: queryValue('at') });
}

/** The taken ride of this departure to any exit stop, on its own or as a part of a connection. */
function takenOf(value: Trip, start: number): MyRidePart | null {
  const ride = partsOfTrip(value, start, value.stops.length - 1);
  if (!ride) return null;
  const taken = myRides.find(ride) ?? myRides.connectionWith(ride[0]);
  return taken?.parts.find((part) => sameDeparture(part, ride[0])) ?? null;
}

function exitOf(value: Trip, start: number): number {
  if (chosenExit.value !== null && chosenExit.value > start) return chosenExit.value;
  const last = value.stops.length - 1;
  const own = takenOf(value, start);
  const to = queryValue('to') ?? own?.to.id;
  // The arrival of a taken ride tells its call apart when the ride calls at the stop twice.
  const time = own?.to.id === to ? own?.scheduledArrival : null;
  const index = stopIndex(value, to, null, last, { after: start, time, which: 'arrival' });
  return index > start ? index : value.stops.length - 1;
}

/** Announces a changed delay at the entry stop. */
function announce(previous: Trip | null, next: Trip): void {
  if (!previous || previous.trip_id !== next.trip_id) return;
  const before = previous.stops[entryOf(previous)];
  const after = next.stops[entryOf(next)];
  if (!after || after.delay_minutes === null || after.delay_minutes === before?.delay_minutes) return;
  announcement.value = t('ride.announceDelay', {
    ride: rideName(next.mode, next.line, next.headsign),
    stop: after.name,
    delay: delayText(after.delay_minutes),
  });
}

const { trip, error, notFound, updatedAt, scheduler } = useTrip(tripId, announce);

const entry = computed(() => (trip.value ? entryOf(trip.value) : 0));
const exit = computed(() => (trip.value ? exitOf(trip.value, entry.value) : 0));
const taken = computed(() => (trip.value ? takenOf(trip.value, entry.value) : null));
/** The ride taken last on this page, so that the button takes it to the same exit again after it is left. */
const lastTaken = ref<MyRidePart | null>(null);
watch(taken, (part) => (lastTaken.value = part ?? lastTaken.value), { immediate: true });
/**
 * The exit of a taken ride that its trip does not call at (through coaches: the trip can lead to another destination
 * than the journey). The ride keeps that exit, as the trip's stops offer no choice for it.
 */
const exitElsewhere = computed(() => {
  const own = taken.value ?? lastTaken.value;
  if (!own || !trip.value || (queryValue('to') ?? own.to.id) !== own.to.id) return null;
  if (trip.value.stops.some((stop, index) => index > entry.value && stop.id === own.to.id)) return null;
  return { part: own, stop: own.to.name, time: formatTime(own.scheduledArrival, own.to.timeZone ?? undefined) };
});
const parts = computed(() => (trip.value ? partsOfTrip(trip.value, entry.value, exit.value) : null));
const expectedArrival = computed(() => trip.value?.stops[exit.value]?.expected_arrival ?? null);
const exitChoices = computed(() =>
  (trip.value?.stops ?? []).map((stop, index) => ({ id: String(index), text: stop.name })).slice(entry.value + 1),
);

/** Shows the ride to the chosen stop, also when the page is opened again; a taken ride then ends there. */
function chooseExit(id: string | null): void {
  if (id === null || !trip.value) return;
  chosenExit.value = Number(id);
  if (parts.value && myRides.find(parts.value)) myRides.take(parts.value, expectedArrival.value);
  void router.replace({ query: { ...route.query, to: trip.value.stops[exit.value].id } });
}

watch(tripId, () => {
  chosenExit.value = null;
  lastTaken.value = null;
});

const title = computed(() =>
  trip.value ? rideName(trip.value.mode, trip.value.line, trip.value.headsign) : t('ride.title'),
);

watch(
  [trip, entry, exit],
  () => details.setMapRoute(trip.value ? rideRoute(trip.value, entry.value, exit.value) : null),
  {
    immediate: true,
  },
);

onBeforeUnmount(() => details.setMapRoute(null));
</script>

<style scoped>
.ride-take {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.ride-exit {
  flex: 1 1 14rem;
  max-width: 24rem;
}
</style>
