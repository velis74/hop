<template>
  <section class="alternatives-ahead" :aria-labelledby="headingId">
    <h3 :id="headingId" class="text-title-large mb-1">{{ t('activeJourney.alternatives.heading') }}</h3>
    <p v-if="!entries.length">{{ t('activeJourney.alternatives.none') }}</p>
    <ul v-else class="alternatives-ahead__list">
      <li v-for="entry in entries" :key="entry.id" class="alternatives-ahead__item">
        <span>{{ entry.text }}</span>
        <v-btn
          variant="outlined"
          :aria-label="t('activeJourney.switchTo', { name: entry.name })"
          :disabled="journeys.readOnly"
          @click="switchTo(entry.id)"
        >
          {{ t('activeJourney.switch') }}
        </v-btn>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import type { Itinerary } from '../api/hopwatch-api';
import {
  planFrom,
  useActiveJourneyLive,
  useActiveJourneyText,
  useSwitchAlternative,
} from '../composables/active-journey';
import { legStopZone } from '../composables/use-journey-text';
import { alternativesAhead, type CurrentState, ridesOf, usableZone } from '../journeys/model';
import type { Alternative, Journey } from '../journeys/types';
import { alternativeDisplayName, useJourneysStore } from '../stores/journeys';

/** "Alternatives" of journey mode (F items 74, 75): the alternatives ahead with their next departure and "Switch". */
const props = defineProps<{ journey: Journey; state: CurrentState }>();

const SEARCH_AGAIN_MS = 5 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const { t } = useI18n();
const live = useActiveJourneyLive();
const journeys = useJourneysStore();
const text = useActiveJourneyText();
const switchAlternative = useSwitchAlternative();
const headingId = `${useId()}-heading`;

/** The latest search of an alternative: the arrival it was made for (null: none timed), when, and its answer. */
interface Search {
  arrival: number | null;
  at: number;
  itinerary: Itinerary | null;
  failed: boolean;
  pending: boolean;
}

const searches = ref<Record<string, Search>>({});

const ids = computed(() => alternativesAhead(props.journey, props.state, live.now));
const alternatives = computed(() =>
  ids.value.flatMap((id) => props.journey.alternatives.filter((alternative) => alternative.id === id)),
);

/** Expected (else scheduled or own) arrival at the main stay `stayId`; null when nothing timed arrives there. */
function arrivalAt(stayId: string): number | null {
  const section = props.journey.sections.find((entry) => entry.toStayId === stayId);
  const transport = section?.transport;
  if (!transport) return null;
  if (transport.kind === 'connection') {
    const last = ridesOf(transport.legs).at(-1);
    if (!last) return null;
    const expected = live.statuses[last.id]?.exit.expected_arrival;
    return new Date(expected ?? last.scheduledArrival).getTime();
  }
  return transport.arrival ? new Date(transport.arrival).getTime() : null;
}

/** The first ride of the alternative's first section when it still departs. */
function ownDeparture(alternative: Alternative) {
  const first = alternative.sections[0]?.transport;
  if (first?.kind !== 'connection') return null;
  const ride = ridesOf(first.legs)[0];
  if (!ride) return null;
  const departure = new Date(ride.scheduledDeparture).getTime();
  return departure > live.now ? { ride, departure } : null;
}

function searchEnds(alternative: Alternative): { from: string | null; to: string | null } {
  const from = props.journey.stays.find((stay) => stay.id === alternative.fromStayId);
  const next = alternative.stays[0] ?? props.journey.stays.find((stay) => stay.id === alternative.toStayId);
  return { from: from?.stop?.id ?? null, to: next?.stop?.id ?? null };
}

async function search(alternative: Alternative, arrival: number | null): Promise<void> {
  const { from, to } = searchEnds(alternative);
  const entry: Search = { arrival, at: live.now, itinerary: null, failed: false, pending: true };
  searches.value = { ...searches.value, [alternative.id]: entry };
  if (!from || !to) {
    searches.value = { ...searches.value, [alternative.id]: { ...entry, pending: false } };
    return;
  }
  try {
    const answer = await planFrom({ kind: 'stop', stopId: from }, to, Math.max(live.now, arrival ?? live.now));
    searches.value = {
      ...searches.value,
      [alternative.id]: { ...entry, itinerary: answer.itineraries[0] ?? null, pending: false },
    };
  } catch {
    searches.value = { ...searches.value, [alternative.id]: { ...entry, failed: true, pending: false } };
  }
}

function arrivalChanged(previous: number | null, arrival: number | null): boolean {
  if (previous === null || arrival === null) return previous !== arrival;
  return Math.abs(previous - arrival) >= MINUTE_MS;
}

/** Searches again only when the arrival at `from` changed by at least a minute, or after 5 minutes. */
watch(
  [alternatives, () => live.now],
  () => {
    for (const alternative of alternatives.value) {
      if (ownDeparture(alternative)) continue;
      const arrival = arrivalAt(alternative.fromStayId);
      const last = searches.value[alternative.id];
      if (last?.pending) continue;
      if (last && !arrivalChanged(last.arrival, arrival) && live.now - last.at < SEARCH_AGAIN_MS) continue;
      void search(alternative, arrival);
    }
  },
  { immediate: true },
);

const entries = computed(() =>
  alternatives.value.map((alternative) => {
    const name = alternativeDisplayName(props.journey, alternative);
    const own = ownDeparture(alternative);
    let detail: string;
    if (own) {
      detail = t('activeJourney.alternatives.nextDeparture', {
        time: text.time(own.departure, legStopZone(own.ride.from)),
        stop: own.ride.from.name,
      });
    } else {
      const found = searches.value[alternative.id];
      const leg = found?.itinerary?.legs.find((entry) => entry.mode !== 'walk') ?? found?.itinerary?.legs[0];
      if (!found || found.pending) detail = t('activeJourney.alternatives.searching');
      else if (found.failed) detail = t('activeJourney.notAvailable');
      else if (!leg) detail = t('activeJourney.alternatives.noDeparture');
      else
        detail = t('activeJourney.alternatives.nextDeparture', {
          time: text.time(leg.from.expected ?? leg.from.scheduled, usableZone(leg.from.time_zone)),
          stop: leg.from.name,
        });
    }
    return { id: alternative.id, name, text: t('activeJourney.alternatives.entry', { name, detail }) };
  }),
);

async function switchTo(alternativeId: string): Promise<void> {
  const alternative = props.journey.alternatives.find((entry) => entry.id === alternativeId);
  if (!alternative) return;
  const empty = !alternative.sections[0]?.transport;
  const itinerary =
    empty && !ownDeparture(alternative) ? (searches.value[alternativeId]?.itinerary ?? undefined) : undefined;
  await switchAlternative(props.journey, alternativeId, itinerary);
}
</script>

<style scoped>
.alternatives-ahead__list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.alternatives-ahead__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-block: 6px;
}
</style>
