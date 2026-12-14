<template>
  <section class="current-ride" :aria-labelledby="regionId">
    <span :id="regionId" class="visually-hidden">{{ t('activeJourney.currentRide.region') }}</span>
    <h3 data-current-ride-heading tabindex="-1" class="text-title-large mb-1">{{ heading }}</h3>

    <p v-if="state.arrived" class="current-ride__arrived">
      {{ t('activeJourney.currentRide.arrived', { stop: state.arrived.ride.to.name }) }}
    </p>

    <template v-if="current?.kind === 'ride'">
      <template v-if="!rideFactsOnMap">
        <p>
          {{
            t('journey.legFromTo', {
              departure: text.time(current.departure, legStopZone(current.ride.from)),
              from: current.ride.from.name,
              arrival: text.time(current.arrival, legStopZone(current.ride.to)),
              to: current.ride.to.name,
            })
          }}
        </p>
      </template>
      <p class="current-ride__state text-title-large">{{ stateText }}</p>
      <template v-if="!rideFactsOnMap">
        <p v-if="delay !== null" :class="{ 'text-error font-weight-bold': delay > 0 }">{{ delayText(delay) }}</p>
        <p v-if="platform && ride">{{ platformText(ride.mode, platform) }}</p>
      </template>
      <p v-if="status?.exit.cancelled" role="alert" class="text-error font-weight-bold">
        {{ t('activeJourney.currentRide.stopCancelled') }}
      </p>
      <template v-if="!rideFactsOnMap">
        <p v-if="lastUpdated !== null" class="text-body-medium text-medium-emphasis">
          {{ t('activeJourney.currentRide.lastUpdated', { time: text.time(lastUpdated, undefined) }) }}
        </p>
        <stale-notice :updated-at="updatedAt" :now="live.now" :live="false" />
      </template>
    </template>

    <template v-else-if="current?.kind === 'transport'">
      <p>
        {{
          t('journey.times', {
            departure: text.time(current.departure, fromZone),
            arrival: text.time(current.arrival, toZone),
          })
        }}
      </p>
      <p class="current-ride__state text-title-large">{{ transportState }}</p>
    </template>

    <p v-else-if="state.done || !current">{{ t('activeJourney.currentRide.done') }}</p>

    <missed-it
      v-if="current?.kind === 'ride' || missedOpen"
      :stops="aheadStops"
      :ride="departure"
      :heading-level="4"
      :missed-mark-for="missedMarkFor"
      :mark-disabled="journeys.readOnly"
      class="mt-2 mb-2"
      @mark-missed="markMissed"
    >
      <template #reachable="{ departure: answered, close }">
        <journey-still-reachable :journey="journey" :departure="answered" @switched="close" />
      </template>
    </missed-it>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import type { Departure } from '../api/hop-api';
import { rideDeparture, useActiveJourneyLive, useActiveJourneyText } from '../composables/active-journey';
import { countdown, departureKey } from '../composables/missed-search';
import { legStopZone } from '../composables/use-journey-text';
import { useRideText } from '../composables/use-ride-text';
import { type CurrentState, mainRides, stayZone } from '../journeys/model';
import type { Journey } from '../journeys/types';
import { messagesText, useJourneysStore } from '../stores/journeys';

import JourneyStillReachable from './journey-still-reachable.vue';
import MissedIt from './missed-it.vue';
import StaleNotice from './stale-notice.vue';

/**
 * The region "Current ride" of journey mode (F items 70–72, I items 95–98). `rideFactsOnMap`: the current ride map
 * shows the ride's times, delay, platform and freshness, so a ride shows only its countdown, a cancelled exit stop and
 * "Did I miss it?".
 */
const props = withDefaults(defineProps<{ journey: Journey; state: CurrentState; rideFactsOnMap?: boolean }>(), {
  rideFactsOnMap: false,
});

const { t } = useI18n();
const live = useActiveJourneyLive();
const journeys = useJourneysStore();
const text = useActiveJourneyText();
const { delayText, platformText } = useRideText();
const regionId = `${useId()}-region`;
/** The answer panel stays while its ride is no longer current (after "I missed it"). */
const missedOpen = ref(false);

const current = computed(() => props.state.current);
const ride = computed(() => (current.value?.kind === 'ride' ? current.value.ride : null));
const status = computed(() => (ride.value ? live.statuses[ride.value.id] : undefined));

function stayName(id: string): string {
  return props.journey.stays.find((stay) => stay.id === id)?.name ?? '';
}

function sectionStays(sectionId: string) {
  const section = props.journey.sections.find((entry) => entry.id === sectionId);
  return section
    ? {
        from: props.journey.stays.find((stay) => stay.id === section.fromStayId),
        to: props.journey.stays.find((stay) => stay.id === section.toStayId),
      }
    : { from: undefined, to: undefined };
}

const fromZone = computed(() => {
  const stay = current.value ? sectionStays(current.value.sectionId).from : undefined;
  return stay ? stayZone(stay) : undefined;
});
const toZone = computed(() => {
  const stay = current.value ? sectionStays(current.value.sectionId).to : undefined;
  return stay ? stayZone(stay) : undefined;
});

const heading = computed(() => {
  const item = current.value;
  if (!item) return t('activeJourney.currentRide.region');
  if (item.kind === 'ride') return text.rideTitle(item.ride);
  const section = props.journey.sections.find((entry) => entry.id === item.sectionId);
  const params = { from: stayName(section?.fromStayId ?? ''), to: stayName(section?.toStayId ?? '') };
  if (item.transport.kind === 'other')
    return t('activeJourney.currentRide.other', { ...params, description: item.transport.description });
  return t(`activeJourney.currentRide.${item.transport.kind}`, params);
});

/** The delay shown: the arrival delay once under way, else the departure delay; null without real-time data. */
const delay = computed<number | null>(() => {
  const answer = status.value;
  if (!answer?.real_time || answer.state === 'cancelled') return null;
  const stop = current.value?.underWay ? answer.exit : answer.boarding;
  return stop.delay_minutes;
});

const platform = computed(() => status.value?.boarding.platform ?? ride.value?.from.platform ?? null);

const stateText = computed(() => {
  const item = current.value;
  if (item?.kind !== 'ride') return '';
  if (status.value?.state === 'cancelled') return t('missed.cancelled');
  if (item.underWay) {
    const left = countdown(item.arrival, live.now);
    const minutes = left.kind === 'in' ? left.minutes : 0;
    return t('activeJourney.currentRide.onBoard', { stop: item.ride.to.name, minutes });
  }
  const left = countdown(item.departure, live.now);
  if (left.kind === 'now') return t('missed.departsNow');
  if (left.kind === 'ago') {
    return delay.value === null
      ? t('missed.departedTimetable', { minutes: left.minutes })
      : t('missed.departed', { minutes: left.minutes });
  }
  const late = delay.value ?? 0;
  if (late > 0) return t('missed.departsInLate', { minutes: left.minutes, delay: late });
  if (late < 0) return t('missed.departsInEarly', { minutes: left.minutes, delay: -late });
  return t('missed.departsIn', { minutes: left.minutes });
});

const transportState = computed(() => {
  const item = current.value;
  if (item?.kind !== 'transport') return '';
  if (item.underWay) {
    const left = countdown(item.arrival, live.now);
    return t('activeJourney.currentRide.endsIn', { minutes: left.kind === 'in' ? left.minutes : 0 });
  }
  const left = countdown(item.departure, live.now);
  return left.kind === 'in'
    ? t('activeJourney.currentRide.startsIn', { minutes: left.minutes })
    : t('activeJourney.currentRide.startsNow');
});

const updatedAt = computed(() => (ride.value ? (live.updatedAt[ride.value.id] ?? null) : null));
/** "Last updated <time>" while the latest request for the ride got no answer. */
const lastUpdated = computed(() =>
  ride.value && live.failed.has(ride.value.id) && updatedAt.value !== null ? updatedAt.value : null,
);

const departure = computed<Departure | null>(() =>
  ride.value?.from.id ? rideDeparture(ride.value, status.value) : null,
);

/** Boarding stops of the main rides from the current one on, once each. */
const aheadStops = computed(() => {
  const rides = mainRides(props.journey);
  const index = ride.value ? rides.findIndex((entry) => entry.ride.id === ride.value?.id) : -1;
  const ahead =
    index >= 0
      ? rides.slice(index)
      : rides.filter(({ ride: r }) => new Date(r.scheduledDeparture).getTime() > live.now);
  const seen = new Set<string>();
  const stops: { id: string; name: string; time_zone?: string }[] = [];
  for (const { ride: r } of ahead) {
    if (!r.from.id || seen.has(r.from.id)) continue;
    seen.add(r.from.id);
    stops.push({ id: r.from.id, name: r.from.name, time_zone: legStopZone(r.from) });
  }
  return stops;
});

function journeyRide(answered: Departure) {
  return (
    mainRides(props.journey).find(
      ({ ride: r }) =>
        departureKey({ stop_id: r.from.id ?? '', trip_id: r.tripId, scheduled_departure: r.scheduledDeparture }) ===
        departureKey(answered),
    )?.ride ?? null
  );
}

function missedMarkFor(answered: Departure): 'available' | 'marked' | null {
  const found = journeyRide(answered);
  if (!found) return null;
  return found.realisation.missed ? 'marked' : 'available';
}

async function markMissed(answered: Departure, missed: boolean): Promise<void> {
  const found = journeyRide(answered);
  if (!found) return;
  missedOpen.value = missed;
  const result = await journeys.markRideMissed(props.journey.id, found.id, missed);
  if (!result.ok) live.setStatus(messagesText(result.messages));
}
</script>

<style scoped>
.current-ride {
  padding: 12px 16px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
}

.current-ride__state {
  margin-block: 4px;
}
</style>
