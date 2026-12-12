<template>
  <section v-if="impact" class="delay-impact" :aria-labelledby="headingId">
    <h3 :id="headingId" class="text-title-large mb-1">{{ t('activeJourney.delay.heading') }}</h3>

    <template v-if="impact.off">
      <p>{{ t('activeJourney.delay.off') }}</p>
      <router-link :to="`/journeys/${encodeURIComponent(journey.id)}`" class="delay-impact__link">
        {{ t('activeJourney.delay.openJourney') }}
      </router-link>
    </template>

    <template v-else>
      <ul class="delay-impact__list">
        <li v-for="(line, index) in lines" :key="index" :class="{ 'text-error font-weight-bold': line.missed }">
          <v-icon v-if="line.missed" icon="mdi-alert-circle-outline" size="small" class="mr-1" aria-hidden="true" />
          {{ line.text }}
        </li>
      </ul>

      <div v-if="paid" class="delay-impact__paid mt-3">
        <p>{{ paid.text }}</p>
        <div v-if="paid.offer" class="delay-impact__actions">
          <v-btn v-if="paid.offer.itinerary" variant="outlined" @click="openDetails(paid.offer.itinerary)">
            {{ t('journey.details') }}
          </v-btn>
          <v-btn variant="outlined" :disabled="journeys.readOnly" @click="add(false)">
            {{ t('activeJourney.delay.add') }}
          </v-btn>
          <v-btn variant="outlined" :disabled="journeys.readOnly" @click="add(true)">
            {{ t('activeJourney.delay.addAndSwitch') }}
          </v-btn>
        </div>
      </div>

      <div v-for="entry in catching" :key="entry.id" class="delay-impact__actions mt-2">
        <span>{{ t('activeJourney.delay.orSkip', { name: entry.name }) }}</span>
        <v-btn variant="outlined" :disabled="journeys.readOnly" @click="switchAlternative(journey, entry.id)">
          {{ t('activeJourney.switchTo', { name: entry.name }) }}
        </v-btn>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import type { Itinerary, Leg, TransportMode } from '../api/hop-api';
import {
  focusCurrentRideHeading,
  planPages,
  positionWithin,
  type SearchStart,
  useActiveJourneyLive,
  useActiveJourneyText,
  useSwitchAlternative,
} from '../composables/active-journey';
import { journeyLocation } from '../composables/detail-locations';
import { legStopZone } from '../composables/use-journey-text';
import {
  type AlternativeDraft,
  alternativesCatchingPaidRide,
  bypassedStays,
  catchUpAlternative,
  connectionFromItinerary,
  type CurrentState,
  delayImpact,
  type LatLon,
  type PaidRideSearch,
  paidRideSearch,
  pickCatchUpItinerary,
  type Transfer,
  transferAtOneStop,
  usableZone,
} from '../journeys/model';
import type { ConnectionLeg, Journey } from '../journeys/types';
import {
  alternativeDisplayName,
  JOURNEY_MESSAGES,
  messagesText,
  newJourneyId,
  useJourneysStore,
} from '../stores/journeys';
import { useTripDetailsStore } from '../stores/trip-details';

/** "Delay impact" of journey mode (G items 77–86); shown only when the delay model gives an impact. */
const props = defineProps<{ journey: Journey; state: CurrentState }>();

const SEARCH_AGAIN_MS = 5 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const { t } = useI18n();
const router = useRouter();
const live = useActiveJourneyLive();
const journeys = useJourneysStore();
const details = useTripDetailsStore();
const text = useActiveJourneyText();
const switchAlternative = useSwitchAlternative();
const headingId = `${useId()}-heading`;

const impact = computed(() => delayImpact(props.journey, live.now, live.statuses));

function stopText(transfer: Transfer): string {
  const { exitStop, boardingStop } = transfer;
  return transferAtOneStop(transfer)
    ? exitStop.name
    : t('activeJourney.stopToStop', { exit: exitStop.name, boarding: boardingStop.name });
}

const lines = computed(() => {
  const value = impact.value;
  if (!value) return [];
  const result: { text: string; missed: boolean }[] = [];
  if (value.currentMissed) {
    const { ride } = value.currentMissed;
    result.push({
      text: t('activeJourney.delay.currentMissed', { ride: text.rideName(ride), stop: ride.from.name }),
      missed: true,
    });
  }
  for (const margin of value.margins) {
    const params = { stop: stopText(margin.transfer), ride: text.rideName(margin.transfer.to.ride) };
    if (margin.kind === 'margin')
      result.push({ text: t('activeJourney.delay.margin', { ...params, minutes: margin.minutes }), missed: false });
    else if (margin.kind === 'missed')
      result.push({
        text: t('activeJourney.delay.missedBy', { ...params, minutes: Math.abs(margin.minutes) }),
        missed: true,
      });
    else if (margin.kind === 'cancelled')
      result.push({ text: t('activeJourney.delay.cancelled', params), missed: true });
    else result.push({ text: t('activeJourney.delay.dependsOnMissed', params), missed: false });
  }
  if (value.untimedSection)
    result.push({ text: t('activeJourney.delay.untimed', value.untimedSection), missed: false });
  return result;
});

/* Device position: asked once when the rider is not on board (the current ride is cancelled or missed). */
const position = ref<LatLon | null>(null);
const positionPending = ref(false);
let positionAsked = false;

watch(
  () => !!impact.value?.currentMissed,
  async (needed) => {
    if (!needed || positionAsked) return;
    positionAsked = true;
    positionPending.value = true;
    position.value = await positionWithin();
    positionPending.value = false;
  },
  { immediate: true },
);

const search = computed<PaidRideSearch | null>(() =>
  impact.value && !impact.value.off && !positionPending.value
    ? paidRideSearch(props.journey, live.now, live.statuses, position.value)
    : null,
);

/* The planner search of rule c: run when the paid ride becomes "your paid ride", again when the start time changes by
   at least a minute, or after 5 minutes. */
interface CatchUpSearch {
  paidRideId: string;
  startTime: number;
  at: number;
  pending: boolean;
  failed: boolean;
  itinerary: Itinerary | null;
}

// Shallow: `runSearch` compares the stored entry by identity.
const catchUp = shallowRef<CatchUpSearch | null>(null);

function searchStart(value: Extract<PaidRideSearch, { kind: 'catchUp' }>): SearchStart {
  if (value.start.kind === 'position') return { kind: 'position', lat: value.start.lat, lon: value.start.lon };
  const { stop } = value.start;
  return stop.id ? { kind: 'stop', stopId: stop.id } : { kind: 'position', lat: stop.lat, lon: stop.lon };
}

async function runSearch(value: Extract<PaidRideSearch, { kind: 'catchUp' }>, toStopId: string): Promise<void> {
  const entry: CatchUpSearch = {
    paidRideId: value.paidRide.ride.id,
    startTime: value.startTime,
    at: live.now,
    pending: true,
    failed: false,
    itinerary: null,
  };
  catchUp.value = entry;
  try {
    const found = await planPages(searchStart(value), toStopId, value.startTime, value.departure);
    if (catchUp.value !== entry) return;
    catchUp.value = { ...entry, pending: false, itinerary: pickCatchUpItinerary(found, value.deadline) };
  } catch {
    if (catchUp.value === entry) catchUp.value = { ...entry, pending: false, failed: true };
  }
}

watch(
  search,
  (value) => {
    if (value?.kind !== 'catchUp' || value.candidate.kind !== 'search') return;
    const last = catchUp.value;
    if (
      last &&
      last.paidRideId === value.paidRide.ride.id &&
      (last.pending || (Math.abs(last.startTime - value.startTime) < MINUTE_MS && live.now - last.at < SEARCH_AGAIN_MS))
    )
      return;
    void runSearch(value, value.candidate.toStopId);
  },
  { immediate: true },
);

interface Offer {
  itinerary: Itinerary | null;
  draft: AlternativeDraft;
}

/** Stored legs of each catch-up itinerary, made once so that its ride ids stay the same. */
const storedLegs = new WeakMap<Itinerary, ConnectionLeg[]>();

function legsOf(itinerary: Itinerary): ConnectionLeg[] {
  let legs = storedLegs.get(itinerary);
  if (!legs) {
    legs = connectionFromItinerary(itinerary, newJourneyId);
    storedLegs.set(itinerary, legs);
  }
  return legs;
}

function offerFor(value: Extract<PaidRideSearch, { kind: 'catchUp' }>, itinerary: Itinerary | null, minutes: number) {
  const draft = catchUpAlternative(
    props.journey,
    value,
    props.state,
    itinerary ? { kind: 'connection', legs: legsOf(itinerary) } : { kind: 'walk', minutes },
  );
  return { itinerary, draft } satisfies Offer;
}

const paid = computed<{ text: string; offer: Offer | null } | null>(() => {
  const value = search.value;
  if (!value) return positionPending.value ? { text: t('activeJourney.delay.searching'), offer: null } : null;
  const ride = value.paidRide.ride;
  const name = text.rideName(ride);
  if (value.kind === 'cancelled') return { text: t('activeJourney.delay.paidCancelled', { ride: name }), offer: null };
  const time = text.time(value.departure, legStopZone(ride.from));
  if (value.kind === 'reachable')
    return { text: t('activeJourney.delay.paidReachable', { ride: name, time }), offer: null };
  const params = { ride: name, stop: ride.from.name, time };
  const nothing = { text: t('activeJourney.delay.nothingCatches', params), offer: null };
  const { candidate } = value;
  if (candidate.kind === 'same')
    return candidate.catches
      ? { text: t('activeJourney.delay.paidReachable', { ride: name, time }), offer: null }
      : nothing;
  if (candidate.kind === 'noStop') return { text: t('activeJourney.delay.noStop'), offer: null };
  let offer: Offer;
  let how: string;
  if (candidate.kind === 'walk') {
    offer = offerFor(value, null, candidate.minutes);
    how = t('activeJourney.delay.walk', { minutes: candidate.minutes });
  } else {
    const found = catchUp.value;
    if (!found || found.pending) return { text: t('activeJourney.delay.searching'), offer: null };
    if (found.failed) return { text: t('activeJourney.notAvailable'), offer: null };
    if (!found.itinerary) return nothing;
    offer = offerFor(value, found.itinerary, 0);
    const rides = found.itinerary.legs
      .filter((leg): leg is Leg & { mode: TransportMode } => leg.mode !== 'walk')
      .map((leg) => text.rideName(leg));
    how = t('activeJourney.delay.connection', {
      departure: text.time(found.itinerary.scheduled_departure, usableZone(found.itinerary.legs[0]?.from.time_zone)),
      arrival: text.time(found.itinerary.scheduled_arrival, usableZone(found.itinerary.legs.at(-1)?.to.time_zone)),
      rides: text.list(rides),
    });
  }
  const skipped = bypassedStays(props.journey, offer.draft);
  const skips = skipped.length ? t('activeJourney.delay.skips', { stays: text.list(skipped) }) : '';
  return { text: t('activeJourney.delay.offer', { ...params, how, skips }), offer };
});

const catching = computed(() => {
  const value = search.value;
  if (!value) return [];
  return alternativesCatchingPaidRide(props.journey, value, live.now, live.statuses).flatMap((id) => {
    const alternative = props.journey.alternatives.find((entry) => entry.id === id);
    return alternative ? [{ id, name: alternativeDisplayName(props.journey, alternative) }] : [];
  });
});

function openDetails(itinerary: Itinerary): void {
  details.openItinerary(itinerary);
  void router.push(journeyLocation(router.currentRoute.value, { id: itinerary.id }));
}

/** "Add to the journey" and "Add and switch" (G item 80). */
async function add(switchTo: boolean): Promise<void> {
  const offer = paid.value?.offer;
  if (!offer) return;
  const result = await journeys.addAlternative(props.journey.id, offer.draft, { switchTo });
  const switched = result.messages.find((entry) => entry.key === JOURNEY_MESSAGES.switched);
  const others = result.messages.filter((entry) => entry.key !== JOURNEY_MESSAGES.switched);
  if (others.length) live.setStatus(messagesText(others));
  if (result.ok && switchTo) {
    const name =
      switched?.params.name ??
      result.messages.find((entry) => entry.key === JOURNEY_MESSAGES.catchUpAdded)?.params.name;
    if (name !== undefined) live.announce(t('activeJourney.announce.switched', { name }));
    await focusCurrentRideHeading();
  }
}
</script>

<style scoped>
.delay-impact__list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.delay-impact__list li {
  padding-block: 2px;
}

.delay-impact__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* A link alone on its line is a touch target of at least 24px (WCAG 2.5.8). */
.delay-impact__link {
  display: inline-block;
  padding-block: 4px;
}
</style>
