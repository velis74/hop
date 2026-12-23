<template>
  <router-link
    v-if="upcoming"
    class="transit-banner next-departure mb-3"
    :to="rideLocation(route, upcoming.trip_id, { from: upcoming.stop_id, at: upcoming.scheduled_departure })"
  >
    <span class="next-data">
      <span class="next-service">
        <strong>{{ upcoming.line || t(`departures.modes.${upcoming.mode}`) }}</strong>
        {{ t('departures.toHeadsign', { headsign: upcoming.headsign }) }}
      </span>
      <span v-if="remaining" class="remaining">
        <span aria-hidden="true">{{ remaining.short }}</span>
        <span class="visually-hidden">{{ remaining.label }}</span>
      </span>
      <span class="next-time">
        <time :datetime="upcoming.time">{{ formatTime(upcoming.time, upcoming.time_zone) }}</time>
        <span v-if="upcoming.delay_minutes !== null" :class="{ delayed: upcoming.delay_minutes > 0 }">
          {{ delayText(upcoming.delay_minutes) }}
        </span>
      </span>
      <span v-if="upcoming.platform">{{ platformText(upcoming.mode, upcoming.platform) }}</span>
      <span v-if="showStop">{{ t('departures.atStop', { stop: upcoming.stop_name }) }}</span>
    </span>
    <transit-scene
      :key="upcoming.trip_id + replay"
      :train="upcoming.mode === 'rail'"
      :late="(upcoming.delay_minutes ?? 0) > 0"
    />
  </router-link>
  <slot v-else />
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import type { Departure } from '../api/hop-api';
import { rideLocation } from '../composables/detail-locations';
import { useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';
import { usePreferencesStore } from '../stores/preferences';

import TransitScene from './transit-scene.vue';

const props = withDefaults(
  defineProps<{ departures: Departure[]; now: number; showStop: boolean; replay?: number }>(),
  { replay: 0 },
);
const { t } = useI18n();
const route = useRoute();
const { platformText, delayText, departureCountdown } = useRideText();
const formatTime = useTimeFormat();
const preferences = usePreferencesStore();
const candidates = computed(() =>
  props.departures
    .filter((item) => !item.cancelled)
    .map((item) => {
      const time = item.expected_departure ?? item.scheduled_departure;
      return { ...item, time, timestamp: Date.parse(time) };
    })
    .sort((a, b) => a.timestamp - b.timestamp),
);
const upcoming = computed(() =>
  preferences.effectiveExperience === 'lively'
    ? candidates.value.find((item) => item.timestamp >= props.now)
    : undefined,
);
const remaining = computed(() => (upcoming.value ? departureCountdown(upcoming.value.timestamp, props.now) : null));
</script>
<style scoped>
.next-departure {
  text-decoration: none;
}

.next-data {
  display: grid;
  min-width: 0;
  gap: 3px;
  overflow-wrap: anywhere;
  font-weight: 600;
  line-height: 1.25;
}

.next-departure .transit-scene {
  align-self: stretch;
  min-height: 8.5rem;
  aspect-ratio: auto;
}

.next-departure :deep(.dragon) {
  width: min(81%, 8.5rem);
  bottom: 8%;
}

.remaining {
  font-size: clamp(1.75rem, 10vw, 3.25rem);
  line-height: 1.08;
  font-weight: 850;
  letter-spacing: -0.02em;
}

.next-service {
  font-size: 1.125rem;
  font-weight: 800;
}

.next-service strong {
  display: inline-block;
  max-width: 100%;
  border-radius: 8px;
  padding: 2px 7px;
  background: #ffdb57;
  color: #211844;
}

.next-time {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  align-items: center;
  font-variant-numeric: tabular-nums;
}

.next-time time {
  font-size: 1.25rem;
  font-weight: 900;
  letter-spacing: -0.035em;
}

.delayed {
  background: #ffe2de;
  color: #891d12;
  padding: 2px 6px;
  border-radius: 8px;
}
</style>
