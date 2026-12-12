<template>
  <section class="quick-start" :aria-labelledby="headingId">
    <h2 :id="headingId" ref="heading" tabindex="-1" class="text-headline-small mb-2">{{ t('quickStart.heading') }}</h2>
    <p class="text-body-large mb-4">{{ t('quickStart.intro') }}</p>
    <div v-if="searchShown" class="quick-start-find mb-4">
      <p v-if="withoutPosition && locationFailure" class="text-body-medium mb-2">
        {{ t(`departures.locationFailure.${locationFailure}`) }}
      </p>
      <stop-search :label="t('quickStart.findStop')" @update:model-value="openStop" />
      <v-btn
        v-if="withoutPosition && offerLocate"
        variant="tonal"
        prepend-icon="mdi-crosshairs-gps"
        class="mt-2"
        @click="locate"
      >
        {{ t('quickStart.useLocation') }}
      </v-btn>
    </div>
    <nearby-stop-links
      v-if="!withoutPosition"
      :position="position"
      :located="located"
      :heading-level="3"
      class="mb-4"
    />
    <ul class="quick-start-links">
      <li>
        <router-link :to="{ name: 'plan' }">{{ t('quickStart.plan') }}</router-link>
      </li>
      <li>
        <router-link :to="{ name: 'routes' }">{{ t('quickStart.saveRoute') }}</router-link>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import type { Stop } from '../api/hop-api';
import type { Coordinates, LocationFailure } from '../composables/use-geolocation';

import NearbyStopLinks from './nearby-stop-links.vue';
import StopSearch from './stop-search.vue';

/** `locationFailure`: why the location reading ended without a position. */
const props = defineProps<{
  position: Coordinates | null;
  located: boolean;
  locationFailure: LocationFailure | null;
}>();
/** `locate`: the rider asks for the location again. */
const emit = defineEmits<{ locate: [] }>();

const { t } = useI18n();
const router = useRouter();
const headingId = `${useId()}-heading`;
const heading = ref<HTMLElement | null>(null);

/** No position is coming: the location failed or its reading ended without one. */
const withoutPosition = computed(() => !props.position && (props.located || props.locationFailure !== null));

/** The stop search stays once shown, so a later position does not take it, or its text, from the rider. */
const searchShown = ref(false);
watch(withoutPosition, (without) => (searchShown.value ||= without), { immediate: true });

/** Without a failure the request is still open; a device without a fix or an answer in time may give one later. */
const offerLocate = computed(
  () =>
    props.locationFailure === null || props.locationFailure === 'unavailable' || props.locationFailure === 'timeout',
);

/** The button leaves while the location is read again, so focus moves to the heading. */
function locate(): void {
  heading.value?.focus();
  emit('locate');
}

function openStop(stop: Stop | null): void {
  if (stop) void router.push({ name: 'departures', query: { stop: stop.id } });
}
</script>

<style scoped>
.quick-start-links {
  list-style: none;
  padding: 0;
  margin: 0;
}

.quick-start-links a {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
}
</style>
