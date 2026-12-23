<template>
  <section v-if="next" class="next-journey-card" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-headline-small mb-2">{{ t('nextJourney.heading') }}</h2>
    <v-card variant="outlined">
      <v-card-text>
        <router-link
          :to="{ name: 'myJourney', params: { journeyId: next.journey.id } }"
          class="next-journey-name text-title-medium"
        >
          {{ next.journey.name }}
        </router-link>
        <p class="next-journey-start text-body-medium mt-1">
          {{
            next.stop
              ? t('nextJourney.start', { time: time(next.start.iso, next.start.zone), stop: next.stop })
              : t('nextJourney.startNoStop', { time: time(next.start.iso, next.start.zone) })
          }}
        </p>
      </v-card-text>
      <span class="ticket-stub" aria-hidden="true" />
    </v-card>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { useJourneyText } from '../composables/use-journey-text';
import { journeyDateRange, mainRides, type ZonedTime } from '../journeys/model';
import type { Journey } from '../journeys/types';
import { useJourneysStore } from '../stores/journeys';

/** A journey is shown when it starts at most this long from now. */
const WITHIN_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 60 * 1000;

const { t } = useI18n();
const { time } = useJourneyText();
const journeys = useJourneysStore();
const headingId = `${useId()}-heading`;

const now = ref(Date.now());
const tick = setInterval(() => (now.value = Date.now()), TICK_MS);
onBeforeUnmount(() => clearInterval(tick));

/**
 * The place of `start`: the first stay when `start` is its departure, else the boarding stop of the first main ride,
 * else the first stay.
 */
function startPlace(journey: Journey, start: ZonedTime): string | null {
  const stay = journey.stays[0];
  const stayDeparture = stay?.departure ? Date.parse(stay.departure) : NaN;
  if (stayDeparture === Date.parse(start.iso)) return stay.name;
  return mainRides(journey)[0]?.ride.from.name ?? stay?.name ?? null;
}

/** The saved journey, not active and not ended, that starts earliest within the next 24 hours. */
const next = computed<{ journey: Journey; start: ZonedTime; stop: string | null } | null>(() => {
  let best: { journey: Journey; start: ZonedTime; stop: string | null } | null = null;
  for (const journey of journeys.journeys) {
    if (journey.id === journeys.activeJourneyId || journey.endedAt) continue;
    const start = journeyDateRange(journey)?.start;
    if (!start) continue;
    const startMs = Date.parse(start.iso);
    if (startMs < now.value || startMs - now.value > WITHIN_MS) continue;
    if (!best || startMs < Date.parse(best.start.iso)) best = { journey, start, stop: startPlace(journey, start) };
  }
  return best;
});
</script>

<style scoped>
.next-journey-card {
  overflow-wrap: anywhere;
}

.next-journey-start {
  font-variant-numeric: tabular-nums;
}

.experience-lively .next-journey-card .v-card {
  display: flex;
  align-items: stretch;
  border: 1px solid rgb(var(--v-theme-line));
  border-inline-start: 8px solid #ffcd42;
  border-radius: 18px;
  background: rgb(var(--v-theme-select));
}

.experience-lively .next-journey-name {
  font-weight: 800;
  color: rgb(var(--v-theme-primary));
  text-underline-offset: 3px;
}

@media (min-width: 360px) {
  .experience-lively .ticket-stub {
    flex: 0 0 46px;
    border-inline-start: 2px dashed rgb(var(--v-theme-primary));
    padding: 10px;
    background: repeating-linear-gradient(
        rgb(var(--v-theme-secondary)) 0 2px,
        transparent 2px 4px,
        rgb(var(--v-theme-secondary)) 4px 5px,
        transparent 5px 7px,
        rgb(var(--v-theme-secondary)) 7px 11px,
        transparent 11px 14px
      )
      content-box;
  }
}
</style>
