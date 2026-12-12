<template>
  <section class="quick-start" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-headline-small mb-2">{{ t('quickStart.heading') }}</h2>
    <p class="text-body-large mb-4">{{ t('quickStart.intro') }}</p>
    <div v-if="withoutPosition" class="quick-start-find mb-4">
      <stop-search :label="t('quickStart.findStop')" @update:model-value="openStop" />
      <v-btn variant="tonal" prepend-icon="mdi-crosshairs-gps" class="mt-2" @click="emit('locate')">
        {{ t('quickStart.useLocation') }}
      </v-btn>
    </div>
    <nearby-stop-links v-else :position="position" :located="located" :heading-level="3" class="mb-4" />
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
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import type { Stop } from '../api/hop-api';
import type { Coordinates } from '../composables/use-geolocation';

import NearbyStopLinks from './nearby-stop-links.vue';
import StopSearch from './stop-search.vue';

const props = defineProps<{ position: Coordinates | null; located: boolean; locationFailed: boolean }>();
/** `locate`: the rider asks for the location again. */
const emit = defineEmits<{ locate: [] }>();

const { t } = useI18n();
const router = useRouter();
const headingId = `${useId()}-heading`;

/** No position is coming: the location failed or its reading ended without one. */
const withoutPosition = computed(() => !props.position && (props.located || props.locationFailed));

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
