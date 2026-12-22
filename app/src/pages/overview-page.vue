<template>
  <v-container class="overview-page">
    <h1 class="text-headline-large transit-heading mb-4">
      <span>{{ t('pages.home.title') }}</span>
      <transit-scene />
    </h1>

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

import ActiveJourney from '../components/active-journey.vue';
import CurrentRideMap from '../components/current-ride-map.vue';
import MissedIt from '../components/missed-it.vue';
import NearbyStopLinks from '../components/nearby-stop-links.vue';
import NextJourneyCard from '../components/next-journey-card.vue';
import QuickStart from '../components/quick-start.vue';
import RouteCards from '../components/route-cards.vue';
import TransitScene from '../components/transit-scene.vue';
import { useActiveJourneyLive } from '../composables/active-journey';
import { CARD_POSITION_WAIT_MS } from '../composables/route-cards';
import { type Coordinates, currentPosition, type LocationFailure } from '../composables/use-geolocation';
import { currentState } from '../journeys/model';
import { useJourneysStore } from '../stores/journeys';
import { useRoutesStore } from '../stores/routes';

const { t } = useI18n();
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
</style>
