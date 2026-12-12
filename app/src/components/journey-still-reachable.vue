<template>
  <div v-if="location" class="still-reachable mt-3">
    <h5 class="text-body-large font-weight-medium">{{ t('activeJourney.reachable.heading') }}</h5>
    <p v-if="checking">{{ t('activeJourney.reachable.checking') }}</p>
    <ul v-else-if="reachable.length" class="still-reachable__list">
      <li v-for="entry in reachable" :key="entry.id">
        <v-btn variant="outlined" :disabled="journeys.readOnly" @click="switchTo(entry.id)">
          {{ t('activeJourney.switchTo', { name: entry.name }) }}
        </v-btn>
      </li>
    </ul>
    <div class="still-reachable__find">
      <p v-if="!checking && !reachable.length">{{ t('activeJourney.reachable.none') }}</p>
      <v-btn
        variant="outlined"
        prepend-icon="mdi-magnify"
        :aria-describedby="noStop ? noStopId : undefined"
        :disabled="journeys.readOnly || noStop"
        @click="findConnection"
      >
        {{ t('activeJourney.reachable.find', { from: location.ride.from.name, to: nextStay?.name ?? '' }) }}
      </v-btn>
      <span v-if="noStop" :id="noStopId" class="text-body-medium text-medium-emphasis">
        {{ t('journeyEditor.section.noStopTo', { name: nextStay?.name ?? '' }) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import type { Departure } from '../api/hop-api';
import { planFrom, useActiveJourneyLive, useSwitchAlternative } from '../composables/active-journey';
import { findingTransportLocation } from '../composables/finding-transport';
import { departureKey } from '../composables/missed-search';
import { allRides, reachabilityChecks, routeSections, searchReaches } from '../journeys/model';
import type { Journey } from '../journeys/types';
import { alternativeDisplayName, useJourneysStore } from '../stores/journeys';

/**
 * "Still reachable" under a "Departed …" or "Cancelled" answer for a ride of the journey (I item 97): the alternatives
 * that can still be reached, each with "Switch to <name>", and "Find a connection" for the missed ride's section.
 */
const props = defineProps<{ journey: Journey; departure: Departure }>();
const emit = defineEmits<{ switched: [] }>();

const { t } = useI18n();
const router = useRouter();
const live = useActiveJourneyLive();
const journeys = useJourneysStore();
const switchAlternative = useSwitchAlternative();

const location = computed(
  () =>
    allRides(props.journey).find(
      ({ ride }) =>
        departureKey({
          stop_id: ride.from.id ?? '',
          trip_id: ride.tripId,
          scheduled_departure: ride.scheduledDeparture,
        }) === departureKey(props.departure),
    ) ?? null,
);

const section = computed(() => {
  const found = location.value;
  return found
    ? (routeSections(props.journey, found.route).find((entry) => entry.id === found.sectionId) ?? null)
    : null;
});

const nextStay = computed(() => {
  const id = section.value?.toStayId;
  const stays = [...props.journey.stays, ...props.journey.alternatives.flatMap((alternative) => alternative.stays)];
  return stays.find((stay) => stay.id === id) ?? null;
});

/** The section's to stay has no stop to plan to (D item 46). */
const noStop = computed(() => !!nextStay.value && !nextStay.value.stop);
const noStopId = `${useId()}-no-stop`;

const checking = ref(true);
const reachableIds = ref<string[]>([]);

const reachable = computed(() =>
  reachableIds.value.flatMap((id) => {
    const alternative = props.journey.alternatives.find((entry) => entry.id === id);
    return alternative ? [{ id, name: alternativeDisplayName(props.journey, alternative) }] : [];
  }),
);

/** One search per alternative, run once when the answer appears. */
async function check(): Promise<void> {
  const found = location.value;
  if (!found) return;
  const now = live.now;
  const checks = reachabilityChecks(props.journey, found.ride.id, now);
  const results = await Promise.all(
    checks.map(async (entry) => {
      if (entry.kind === 'direct') return entry.reachable ? entry.alternativeId : null;
      if (entry.kind === 'none') return null;
      try {
        const answer = await planFrom({ kind: 'stop', stopId: entry.fromStopId }, entry.toStopId, now);
        return searchReaches(answer.itineraries, entry.deadline) ? entry.alternativeId : null;
      } catch {
        return null;
      }
    }),
  );
  reachableIds.value = results.filter((id): id is string => id !== null);
  checking.value = false;
}

onMounted(() => void check());

async function switchTo(alternativeId: string): Promise<void> {
  const result = await switchAlternative(props.journey, alternativeId);
  if (result?.ok) emit('switched');
}

function findConnection(): void {
  const found = location.value;
  if (!found) return;
  void router.push(findingTransportLocation(props.journey.id, found.sectionId, found.ride.id));
}
</script>

<style scoped>
.still-reachable__list {
  list-style: none;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 0;
  margin-block: 8px;
}

.still-reachable__find {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
</style>
