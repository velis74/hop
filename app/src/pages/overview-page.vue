<template>
  <v-container class="overview-page">
    <div class="overview-heading mb-3">
      <h1 ref="heading" tabindex="-1" class="text-headline-large">{{ t('pages.home.title') }}</h1>
      <v-btn class="replay" size="small" variant="tonal" prepend-icon="mdi-replay" @click="replay++">
        {{ t('experience.replay') }}
      </v-btn>
    </div>
    <my-rides @left="heading?.focus()" />
    <departures-board v-if="firstStart && nearest && lively" :key="nearest.id" :stop="nearest" :stop-ids="[nearest.id]">
      <template #preview="{ departures, now }">
        <next-departure :departures="departures" :now="now" show-stop :replay="replay">
          <div class="welcome-sky overview-sky mb-4"><transit-scene :key="replay" train /></div>
        </next-departure>
      </template>
    </departures-board>
    <div v-else-if="lively" class="welcome-sky overview-sky mb-4">
      <transit-scene
        :key="replay"
        :train="activeState?.current?.kind === 'ride' ? activeState.current.ride.mode === 'rail' : replay % 2 === 0"
        :happy="!!activeState?.arrived || !!activeState?.done || replay > 0"
      />
    </div>

    <template v-if="journeyActive && activeState">
      <current-ride-map :journey="journeyActive" :state="activeState" :position="position" class="mb-4" />
      <active-journey :journey="journeyActive" ride-facts-on-map class="mb-4" />
    </template>
    <route-cards v-else :position="position" :located="located" class="mb-4">
      <template #missed="{ stop }">
        <missed-it :stops="[stop]" :heading-level="4" class="mb-2" />
      </template>
    </route-cards>

    <next-journey-card class="mb-4" />

    <quick-start
      v-if="firstStart"
      :position="position"
      :located="located"
      :location-failure="locationFailure"
      class="mb-4"
      @locate="locate"
      @nearest="nearest = $event"
    />
    <nearby-stop-links
      v-else
      :position="position"
      :located="located"
      :location-failure="locationFailure"
      class="mb-4"
      @locate="locate"
    />

    <p class="data-attribution text-body-medium mt-6">
      <router-link to="/about">{{ t('about.sourcesHeading') }}</router-link>
    </p>
  </v-container>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import type { Stop } from '../api/hop-api';
import ActiveJourney from '../components/active-journey.vue';
import CurrentRideMap from '../components/current-ride-map.vue';
import DeparturesBoard from '../components/departures-board.vue';
import MissedIt from '../components/missed-it.vue';
import MyRides from '../components/my-rides.vue';
import NearbyStopLinks from '../components/nearby-stop-links.vue';
import NextDeparture from '../components/next-departure.vue';
import NextJourneyCard from '../components/next-journey-card.vue';
import QuickStart from '../components/quick-start.vue';
import RouteCards from '../components/route-cards.vue';
import TransitScene from '../components/transit-scene.vue';
import { useActiveJourneyLive } from '../composables/active-journey';
import { CARD_POSITION_WAIT_MS } from '../composables/route-cards';
import { type Coordinates, currentPosition, type LocationFailure } from '../composables/use-geolocation';
import { currentState } from '../journeys/model';
import { useJourneysStore } from '../stores/journeys';
import { usePreferencesStore } from '../stores/preferences';
import { useRoutesStore } from '../stores/routes';

const { t } = useI18n();
const heading = ref<HTMLElement | null>(null);
const replay = ref(0);
const preferences = usePreferencesStore();
const lively = computed(() => preferences.effectiveExperience === 'lively');
const nearest = ref<Stop | null>(null);
const journeys = useJourneysStore();
const routes = useRoutesStore();
const live = useActiveJourneyLive();

/**
 * The position read on opening, for every section; `located` once the attempt has ended or
 * {@link CARD_POSITION_WAIT_MS} have passed, `locationFailure` the reason when it ended without a position.
 */
const position = ref<Coordinates | null>(null);
const located = ref(false);
const locationFailure = ref<LocationFailure | null>(null);

const journeyActive = computed(() => journeys.activeJourney);
const activeState = computed(() =>
  journeyActive.value ? currentState(journeyActive.value, live.now, live.statuses) : null,
);

/** A rider without saved routes and journeys gets the quick start in place of the nearby stops. */
const firstStart = computed(() => !routes.routes.length && !journeys.journeys.length);

async function locate(): Promise<void> {
  nearest.value = null;
  located.value = false;
  locationFailure.value = null;
  // An unanswered permission prompt keeps the request open; the sections do not wait for it.
  const positionWait = setTimeout(() => (located.value = true), CARD_POSITION_WAIT_MS);
  const result = await currentPosition();
  clearTimeout(positionWait);
  position.value = 'failure' in result ? null : result.coords;
  locationFailure.value = 'failure' in result ? result.failure : null;
  located.value = true;
}

onMounted(() => void locate());
</script>

<style scoped>
.overview-page {
  max-width: 760px;
}

/* A link alone on its line is a touch target of at least 24px (WCAG 2.5.8). */
.data-attribution a {
  display: inline-block;
  padding-block: 4px;
}

.overview-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: space-between;
}

.overview-heading h1 {
  font-weight: 850;
  overflow-wrap: anywhere;
}

.overview-page .overview-sky {
  border-radius: 1.35rem;
  padding: 0;
}
.overview-page .overview-sky .transit-scene {
  width: min(100%, 17rem);
}

html.experience-simple .replay {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .replay {
    display: none;
  }
}
</style>
