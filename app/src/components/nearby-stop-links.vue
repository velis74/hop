<template>
  <section class="nearby-stop-links" :aria-labelledby="headingId">
    <component
      :is="`h${headingLevel}`"
      :id="headingId"
      ref="heading"
      tabindex="-1"
      class="mb-2"
      :class="headingLevel === 2 ? 'text-headline-small' : 'text-title-large'"
    >
      {{ t('nearbyStopLinks.heading') }}
    </component>
    <p v-if="locating" class="text-body-medium text-medium-emphasis">
      {{ t('nearbyStopLinks.locating') }}
    </p>
    <div v-else-if="!position && locationFailure" class="d-flex flex-wrap align-center ga-2 mb-2">
      <p class="text-body-medium">{{ t(`departures.locationFailure.${locationFailure}`) }}</p>
      <v-btn v-if="retryable" variant="outlined" prepend-icon="mdi-crosshairs-gps" @click="locateAgain">
        {{ t('departures.locateAgain') }}
      </v-btn>
    </div>
    <p v-else-if="state === 'failed'" class="text-body-medium text-medium-emphasis">
      {{ t('nearbyStopLinks.unavailable') }}
    </p>
    <p v-else-if="state === 'loaded' && !stops.length" class="text-body-medium text-medium-emphasis">
      {{ t('nearbyStopLinks.none', { distance: formatDistance(radius) }) }}
    </p>
    <ul v-if="stops.length" class="nearby-stop-links-list">
      <li v-for="stop in stops" :key="stop.id">
        <router-link :to="{ name: 'departures', query: { stop: stop.id } }" class="nearby-stop-link">
          <span class="nearby-stop-link-name">
            <span>{{ stop.name }}</span>
            <span class="nearby-stop-link-hidden">{{ hiddenModes(stop) }}</span>
          </span>
          <span class="nearby-stop-link-modes">
            <v-icon v-for="icon in modeIcons(stop)" :key="icon" :icon="icon" size="small" aria-hidden="true" />
          </span>
          <span class="nearby-stop-link-distance">{{ formatDistance(stop.distance_m) }}</span>
        </router-link>
      </li>
    </ul>
    <router-link :to="{ name: 'departures' }" class="nearby-stop-links-all">
      {{ t('nearbyStopLinks.allDepartures') }}
    </router-link>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { nearbyStops, type NearbyStop } from '../api/hop-api';
import type { Coordinates, LocationFailure } from '../composables/use-geolocation';
import { useModeNames } from '../composables/use-mode-names';
import { MODE_ICONS } from '../composables/use-ride-text';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';

/** `locationFailure`: why the location reading ended without a position, shown in place of the stops. */
const props = withDefaults(
  defineProps<{
    position: Coordinates | null;
    located: boolean;
    headingLevel?: 2 | 3;
    locationFailure?: LocationFailure | null;
  }>(),
  { headingLevel: 2, locationFailure: null },
);
/** `locate`: the rider asks for the location again. */
const emit = defineEmits<{ locate: [] }>();

/** The first search radius; the wider one applies when it holds no stop. */
const RADIUS_M = 1000;
const WIDER_RADIUS_M = 5000;
const MAX_STOPS = 5;

const { t, locale } = useI18n();
const modeNames = useModeNames();
const headingId = `${useId()}-heading`;
const heading = ref<HTMLElement | null>(null);

/** A device without a fix or without an answer in time may give a position on the next attempt. */
const retryable = computed(() => props.locationFailure === 'unavailable' || props.locationFailure === 'timeout');

/** The button leaves while the location is read again, so focus moves to the heading. */
function locateAgain(): void {
  heading.value?.focus();
  emit('locate');
}

const stops = ref<NearbyStop[]>([]);
const state = ref<'idle' | 'loading' | 'loaded' | 'failed'>('idle');
/** The location is still being read, also past the wait while its request stays open, or the stops are loading. */
const locating = computed(
  () => !props.located || (!props.position && !props.locationFailure) || state.value === 'loading',
);
/** The radius of the last search, named when it found no stop. */
const radius = ref(RADIUS_M);
let sequence = 0;

/** "350 m", "1.2 km" in the interface language. */
function formatDistance(metres: number): string {
  const tag = LOCALE_TAGS[locale.value as SupportedLocale];
  if (metres < 1000) {
    return new Intl.NumberFormat(tag, { style: 'unit', unit: 'meter', maximumFractionDigits: 0 }).format(metres);
  }
  return new Intl.NumberFormat(tag, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 1 }).format(
    metres / 1000,
  );
}

function modeIcons(stop: NearbyStop): string[] {
  return stop.modes.length ? stop.modes.map((mode) => MODE_ICONS[mode]) : [MODE_ICONS.other];
}

/** The modes between the name and the distance of a link's text, with the separators read around them. */
function hiddenModes(stop: NearbyStop): string {
  const separator = t('nearbyStopLinks.separator');
  return stop.modes.length ? `${separator}${modeNames(stop.modes)}${separator}` : separator;
}

/** The nearest stops within 1 km of `position`, else within 5 km. */
async function load(position: Coordinates): Promise<void> {
  const current = ++sequence;
  state.value = 'loading';
  try {
    let found = await nearbyStops(position.lat, position.lon, RADIUS_M);
    let searched = RADIUS_M;
    if (!found.length && current === sequence) {
      found = await nearbyStops(position.lat, position.lon, WIDER_RADIUS_M);
      searched = WIDER_RADIUS_M;
    }
    if (current !== sequence) return;
    stops.value = [...found].sort((a, b) => a.distance_m - b.distance_m).slice(0, MAX_STOPS);
    radius.value = searched;
    state.value = 'loaded';
  } catch {
    if (current !== sequence) return;
    stops.value = [];
    state.value = 'failed';
  }
}

watch(
  () => (props.located && props.position ? `${props.position.lat},${props.position.lon}` : null),
  (key) => {
    if (key && props.position) {
      void load(props.position);
    } else {
      sequence++;
      stops.value = [];
      state.value = 'idle';
    }
  },
  { immediate: true },
);
</script>

<style scoped>
.nearby-stop-links-list {
  list-style: none;
  padding: 0;
  margin: 0 0 8px;
}

.nearby-stop-link {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 4px 0;
  color: inherit;
}

.nearby-stop-link-name {
  flex: 1 1 auto;
  min-width: 0;
  text-decoration: underline;
}

/* Inline and without size: an absolutely positioned element would get a space before the separator in the name. */
.nearby-stop-link-hidden {
  font-size: 0;
}

.nearby-stop-link-modes {
  display: inline-flex;
  gap: 2px;
}

.nearby-stop-link-distance {
  flex: none;
  min-width: 4.5em;
  text-align: end;
}

.nearby-stop-links-all {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
}
</style>
