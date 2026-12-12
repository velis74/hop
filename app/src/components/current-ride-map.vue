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
    <p v-if="exitText" class="current-ride-map__exit text-title-medium mt-2" data-exit-stop>
      <!-- The space separates the name from the time in the text content; flex lays out the spans. -->
      <span>{{ exitTime ? `${exitText} ` : exitText }}</span>
      <span v-if="exitTime">{{ exitTime }}</span>
    </p>

    <stale-notice :updated-at="updatedAt" :now="live.now" :live="false" />

    <current-ride-map-canvas v-if="route" :route="route" :position="position" class="mt-2" />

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
import { computed, useId } from 'vue';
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
import type { Coordinates } from '../composables/use-geolocation';
import { legStopZone } from '../composables/use-journey-text';
import { useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';
import type { CurrentState } from '../journeys/model';
import type { Journey } from '../journeys/types';

import CurrentRideMapCanvas from './current-ride-map-canvas.vue';
import StaleNotice from './stale-notice.vue';

/** The current ride of the active journey on a map, from where the vehicle is to the rider's exit stop. */
const props = defineProps<{ journey: Journey; state: CurrentState; position: Coordinates | null }>();

const { t } = useI18n();
const live = useActiveJourneyLive();
const formatTime = useTimeFormat();
const { delayText, rideName } = useRideText();
const headingId = `${useId()}-heading`;
const listHeadingId = `${useId()}-stops`;

const ride = computed(() => (props.state.current?.kind === 'ride' ? props.state.current.ride : null));
const tripId = computed(() => ride.value?.tripId ?? null);
const { trip, updatedAt } = useCurrentRideTrip(tripId);

const stops = computed(() => (trip.value && ride.value ? rideStops(trip.value, ride.value) : null));
const next = computed(() => (trip.value && stops.value ? nextStop(trip.value, stops.value) : null));
const remaining = computed(() => (trip.value && stops.value ? remainingStops(trip.value, stops.value) : []));
const route = computed<CurrentRideRoute | null>(() =>
  trip.value && stops.value ? currentRideRoute(trip.value, stops.value) : null,
);
const exitStop = computed<TripStop | null>(() =>
  trip.value && stops.value ? trip.value.stops[stops.value.exit] : null,
);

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

/** The headline stop's expected time, delay and platform. */
const headlineDetails = computed(() => {
  const current = ride.value;
  if (!current) return [];
  const details: { key: string; text: string; class?: string }[] = [];
  if (!trip.value || !next.value) {
    if (!trip.value && !props.state.current?.underWay) {
      details.push({ key: 'time', text: formatTime(current.scheduledDeparture, legStopZone(current.from)) });
      if (current.from.platform)
        details.push({ key: 'platform', text: t('departures.platform', { platform: current.from.platform }) });
    }
    return details;
  }
  const stop = trip.value.stops[next.value.index];
  const time = next.value.kind === 'board' ? departureTime(stop) : arrivalTime(stop);
  if (time) details.push({ key: 'time', text: formatTime(time, stop.time_zone) });
  if (stop.delay_minutes !== null)
    details.push({
      key: 'delay',
      text: delayText(stop.delay_minutes, stop.delay_source),
      class: delayClass(stop.delay_minutes),
    });
  if (stop.platform) details.push({ key: 'platform', text: t('departures.platform', { platform: stop.platform }) });
  if (stop.cancelled)
    details.push({ key: 'cancelled', text: t('ride.stopCancelled'), class: 'text-error font-weight-bold' });
  return details;
});

const exitText = computed(() => {
  const name = exitStop.value?.name ?? ride.value?.to.name;
  return name ? t('currentRideMap.getOffAt', { stop: name }) : '';
});

const exitTime = computed(() => {
  if (exitStop.value) {
    const time = arrivalTime(exitStop.value);
    return time ? formatTime(time, exitStop.value.time_zone) : '';
  }
  return ride.value ? formatTime(ride.value.scheduledArrival, legStopZone(ride.value.to)) : '';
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
