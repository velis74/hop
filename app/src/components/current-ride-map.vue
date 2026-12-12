<template>
  <section v-if="ride" class="current-ride-map" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-title-large mb-1">{{ t('currentRideMap.heading') }}</h2>
    <p class="text-body-medium mb-2">{{ rideTitle }}</p>

    <div aria-live="polite" aria-atomic="true">
      <p v-if="headline" class="current-ride-map__next text-headline-small" data-next-stop>{{ headline }}</p>
    </div>
    <!-- A trailing space in each span separates the words in the text content; flex lays out the spans. -->
    <p v-if="headlineDetails.length" class="current-ride-map__details text-body-large">
      <span v-for="detail in headlineDetails" :key="detail.key" :class="detail.class">{{ `${detail.text} ` }}</span>
    </p>
    <p v-if="exitDetails.length" class="current-ride-map__exit text-title-medium mt-2" data-exit-stop>
      <span v-for="detail in exitDetails" :key="detail.key" :class="detail.class">{{ `${detail.text} ` }}</span>
    </p>

    <p v-if="lastUpdated !== null" class="text-body-medium text-medium-emphasis mt-1">
      {{ t('activeJourney.currentRide.lastUpdated', { time: formatTime(new Date(lastUpdated)) }) }}
    </p>
    <p v-if="error && !trip" class="text-body-medium mt-1">{{ t('ride.stopsUnavailable') }}</p>
    <stale-notice :updated-at="factsUpdatedAt" :now="live.now" :live="false" />

    <current-ride-map-canvas v-if="route" :route="route" :position="shownPosition" class="mt-2" />

    <template v-if="trip && stops">
      <h3 :id="listHeadingId" class="text-title-small mt-3 mb-1">
        {{ t('currentRideMap.stopsTo', { stop: exitStop?.name ?? '' }) }}
      </h3>
      <ol role="list" class="current-ride-map__stops" :aria-labelledby="listHeadingId">
        <li
          v-for="{ index, stop } in remaining"
          :key="`${stop.id}:${index}`"
          class="current-ride-map__stop"
          :class="{
            'current-ride-map__stop--next': index === next?.index,
            'current-ride-map__stop--exit': index === stops.exit,
            'current-ride-map__stop--cancelled': stop.cancelled,
          }"
        >
          <span class="current-ride-map__stop-dot" aria-hidden="true" />
          <span class="current-ride-map__stop-name">{{ `${stop.name} ` }}</span>
          <span class="current-ride-map__stop-details text-body-medium">
            <span v-if="stopTime(index, stop)">{{ `${stopTime(index, stop)} ` }}</span>
            <span v-if="stop.delay_minutes" :class="delayClass(stop.delay_minutes)">
              {{ `${delayText(stop.delay_minutes)} ` }}
            </span>
            <span v-if="stop.platform">{{ `${t('departures.platform', { platform: stop.platform })} ` }}</span>
            <span v-if="stop.cancelled" class="text-error font-weight-bold">{{ `${t('ride.stopCancelled')} ` }}</span>
            <span v-if="index === stops.entry" class="current-ride-map__tag">{{ `${t('ride.boardHere')} ` }}</span>
            <span v-else-if="index === stops.exit" class="current-ride-map__tag">{{ `${t('ride.getOffHere')} ` }}</span>
          </span>
        </li>
      </ol>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import type { TripStop } from '../api/hop-api';
import { useActiveJourneyLive } from '../composables/active-journey';
import {
  arrivalTime,
  type CurrentRideRoute,
  currentRideRoute,
  departureTime,
  nextStop,
  remainingStops,
  rideStops,
  useCurrentRideTrip,
} from '../composables/current-ride-map';
import { type Coordinates, watchPosition } from '../composables/use-geolocation';
import { legStopZone } from '../composables/use-journey-text';
import { useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';
import type { CurrentState } from '../journeys/model';
import type { Journey } from '../journeys/types';

import CurrentRideMapCanvas from './current-ride-map-canvas.vue';
import StaleNotice from './stale-notice.vue';

/**
 * The current ride of the active journey on a map, from where the vehicle is to the rider's exit stop. `position` is
 * the device position until the map's own watch of the device position reports one.
 */
const props = defineProps<{ journey: Journey; state: CurrentState; position: Coordinates | null }>();

const { t } = useI18n();
const live = useActiveJourneyLive();
const formatTime = useTimeFormat();
const { delayText, rideName } = useRideText();
const headingId = `${useId()}-heading`;
const listHeadingId = `${useId()}-stops`;

const ride = computed(() => (props.state.current?.kind === 'ride' ? props.state.current.ride : null));
const tripId = computed(() => ride.value?.tripId ?? null);
const { trip, error, updatedAt } = useCurrentRideTrip(tripId);

/** The device position, followed while a ride is shown; a failed reading keeps the last one. */
const followed = ref<Coordinates | null>(null);
const shownPosition = computed(() => followed.value ?? props.position);
let stopFollowing: (() => void) | null = null;
watch(
  () => ride.value !== null,
  (shown) => {
    stopFollowing?.();
    stopFollowing = shown
      ? watchPosition(
          (coords) => (followed.value = coords),
          () => undefined,
        )
      : null;
  },
  { immediate: true },
);
onBeforeUnmount(() => stopFollowing?.());
/** The ride's live status; its facts stand in for the trip's until the trip has loaded. */
const status = computed(() => (ride.value ? live.statuses[ride.value.id] : undefined));

const stops = computed(() => (trip.value && ride.value ? rideStops(trip.value, ride.value) : null));
const next = computed(() => (trip.value && stops.value ? nextStop(trip.value, stops.value) : null));
const remaining = computed(() => (trip.value && stops.value ? remainingStops(trip.value, stops.value) : []));
const route = computed<CurrentRideRoute | null>(() =>
  trip.value && stops.value ? currentRideRoute(trip.value, stops.value) : null,
);
const exitStop = computed<TripStop | null>(() =>
  trip.value && stops.value ? trip.value.stops[stops.value.exit] : null,
);
/** The exit stop of the trip, else of the live status. */
const exitFacts = computed<TripStop | null>(() => (trip.value ? exitStop.value : (status.value?.exit ?? null)));

/** When the facts shown were loaded: the trip's load, else the live status's answer. */
const factsUpdatedAt = computed<number | null>(() => {
  if (trip.value) return updatedAt.value;
  return ride.value ? (live.updatedAt[ride.value.id] ?? null) : null;
});
/** The time of the facts shown while their latest load failed. */
const lastUpdated = computed<number | null>(() => {
  const failed = trip.value ? error.value : ride.value !== null && live.failed.has(ride.value.id);
  return failed ? factsUpdatedAt.value : null;
});

const rideTitle = computed(() => (ride.value ? rideName(ride.value.mode, ride.value.line, ride.value.headsign) : ''));

/** "Board at" / "Next stop"; from the journey's ride until the trip has loaded. */
const headline = computed(() => {
  const current = ride.value;
  if (!current) return '';
  const stop = next.value && trip.value ? trip.value.stops[next.value.index] : null;
  if (next.value?.kind === 'board' && stop) return t('currentRideMap.boardAt', { stop: stop.name });
  if (next.value?.kind === 'next' && stop) return t('currentRideMap.nextStop', { stop: stop.name });
  if (!trip.value && !props.state.current?.underWay) return t('currentRideMap.boardAt', { stop: current.from.name });
  return '';
});

function delayClass(minutes: number): string {
  return minutes > 0 ? 'text-error font-weight-bold' : '';
}

interface Detail {
  key: string;
  text: string;
  class?: string;
}

function delayDetail(minutes: number, source: TripStop['delay_source']): Detail {
  return { key: 'delay', text: delayText(minutes, source), class: delayClass(minutes) };
}

/** The headline stop's expected time, delay and platform. */
const headlineDetails = computed(() => {
  const current = ride.value;
  if (!current) return [];
  const details: Detail[] = [];
  if (!trip.value || !next.value) {
    if (!trip.value && !props.state.current?.underWay) {
      const boarding = status.value?.boarding;
      const time = (boarding && departureTime(boarding)) ?? current.scheduledDeparture;
      details.push({ key: 'time', text: formatTime(time, boarding?.time_zone ?? legStopZone(current.from)) });
      if (boarding && boarding.delay_minutes !== null)
        details.push(delayDetail(boarding.delay_minutes, boarding.delay_source));
      const platform = boarding?.platform ?? current.from.platform;
      if (platform) details.push({ key: 'platform', text: t('departures.platform', { platform }) });
    }
    return details;
  }
  const stop = trip.value.stops[next.value.index];
  const time = next.value.kind === 'board' ? departureTime(stop) : arrivalTime(stop);
  if (time) details.push({ key: 'time', text: formatTime(time, stop.time_zone) });
  if (stop.delay_minutes !== null) details.push(delayDetail(stop.delay_minutes, stop.delay_source));
  if (stop.platform) details.push({ key: 'platform', text: t('departures.platform', { platform: stop.platform }) });
  if (stop.cancelled)
    details.push({ key: 'cancelled', text: t('ride.stopCancelled'), class: 'text-error font-weight-bold' });
  return details;
});

/** "Get off at", the exit's expected time and its delay; from the journey's ride without trip and status. */
const exitDetails = computed(() => {
  const details: Detail[] = [];
  const stop = exitFacts.value;
  const name = exitStop.value?.name ?? ride.value?.to.name;
  if (!name) return details;
  details.push({ key: 'stop', text: t('currentRideMap.getOffAt', { stop: name }) });
  if (stop) {
    const time = arrivalTime(stop);
    if (time) details.push({ key: 'time', text: formatTime(time, stop.time_zone) });
    if (stop.delay_minutes !== null) details.push(delayDetail(stop.delay_minutes, stop.delay_source));
  } else if (ride.value) {
    details.push({ key: 'time', text: formatTime(ride.value.scheduledArrival, legStopZone(ride.value.to)) });
  }
  return details;
});

/** The boarding stop's departure, the arrival elsewhere; expected when known. */
function stopTime(index: number, stop: TripStop): string {
  const time = index === stops.value?.entry ? departureTime(stop) : arrivalTime(stop);
  return time ? formatTime(time, stop.time_zone) : '';
}
</script>

<style scoped>
.current-ride-map {
  padding: 12px 16px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
}

.current-ride-map__next {
  font-weight: 700;
  margin: 0;
}

.current-ride-map__details,
.current-ride-map__exit {
  display: flex;
  flex-wrap: wrap;
  gap: 0 12px;
  margin: 0;
}

.current-ride-map__exit {
  font-weight: 600;
}

.current-ride-map__stops {
  list-style: none;
  padding: 0;
  margin: 0;
}

.current-ride-map__stop {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 12px;
  padding: 4px 0 4px 24px;
}

.current-ride-map__stop-dot {
  position: absolute;
  top: 0.75em;
  left: 4px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
}

.current-ride-map__stop--next .current-ride-map__stop-name,
.current-ride-map__stop--exit .current-ride-map__stop-name {
  font-weight: 700;
}

.current-ride-map__stop--exit .current-ride-map__stop-dot {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
}

.current-ride-map__stop--cancelled .current-ride-map__stop-name {
  text-decoration: line-through;
}

.current-ride-map__stop-details {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0 8px;
}

.current-ride-map__tag {
  font-weight: 600;
}
</style>
