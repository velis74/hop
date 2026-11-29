<template>
  <form class="journey-form" :aria-label="t('journey.formLabel')" @submit.prevent="submit">
    <div class="journey-form-stops">
      <stop-search v-model="from" :label="t('journey.from')" />
      <v-btn
        class="journey-form-swap"
        variant="outlined"
        prepend-icon="mdi-swap-vertical"
        :disabled="!from && !to"
        @click="swap"
      >
        {{ t('journey.swap') }}
      </v-btn>
      <stop-search v-model="to" :label="t('journey.to')" clearable />
    </div>
    <save-route-button :from="from" :to="to" class="journey-form-save mt-2" />
    <v-radio-group v-model="timeMode" :label="t('journey.when')" inline hide-details class="mt-2">
      <v-radio v-for="mode in TIME_MODES" :key="mode" :value="mode" :label="t(TIME_MODE_LABELS[mode])" />
    </v-radio-group>
    <df-date-time
      v-if="timeMode !== 'now'"
      v-model="timeValue"
      :label="t(TIME_MODE_LABELS[timeMode])"
      :locale="dateLocale"
      :time-zone="zone"
      :hint="zoneHint"
      :clearable="false"
      class="journey-form-time mt-2"
    />
    <v-btn
      v-if="submitLabel"
      type="submit"
      color="primary"
      prepend-icon="mdi-magnify"
      :disabled="!from"
      class="journey-form-submit mt-4"
    >
      {{ submitLabel }}
    </v-btn>
  </form>
</template>

<script setup lang="ts">
import { DfDateTime } from '@dynamicforms/vuetify-inputs';
import type { Locale } from 'date-fns';
import { de, enGB, hr, sl, sr, srLatn } from 'date-fns/locale';
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import type { Stop } from '../api/hopwatch-api';
import {
  sameDay,
  type TimeMode as JourneyTimeMode,
  timeZoneStop,
  toZonedIso,
  zoneOffsetMinutes,
} from '../composables/time-zone';
import { formatTime } from '../composables/use-time-format';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';

import SaveRouteButton from './save-route-button.vue';
import StopSearch from './stop-search.vue';

export type TimeMode = JourneyTimeMode;

const TIME_MODES: readonly TimeMode[] = ['now', 'depart', 'arrive'];
/** date-fns locale of each interface language, for the display and reading of the time. */
const DATE_FNS_LOCALES: Record<SupportedLocale, Locale> = {
  en: enGB,
  sl,
  de,
  hr,
  'sr-Cyrl': sr,
  'sr-Latn': srLatn,
};
const TIME_MODE_LABELS: Record<TimeMode, string> = {
  now: 'journey.leaveNow',
  depart: 'journey.departAt',
  arrive: 'journey.arriveBy',
};

/** `submitLabel` adds a submit button with that text; without it the form has none. */
const props = defineProps<{ submitLabel?: string }>();
const emit = defineEmits<{ submit: [] }>();

const from = defineModel<Stop | null>('from', { required: true });
const to = defineModel<Stop | null>('to', { required: true });
const timeMode = defineModel<TimeMode>('timeMode', { required: true });
/** The chosen instant as ISO 8601 with an offset; empty until a time is chosen. */
const time = defineModel<string>('time', { required: true });

const { t, locale } = useI18n();
const dateLocale = computed(() => DATE_FNS_LOCALES[locale.value as SupportedLocale]);

const timeValue = computed<string | null>({
  get: () => time.value || null,
  set: (value) => {
    time.value = value ?? '';
  },
});

/** The stop in whose zone the time is edited; null: the browser's zone. */
const zoneStop = computed(() => timeZoneStop(timeMode.value, from.value, to.value));
const zone = computed(() => zoneStop.value?.time_zone);

function differenceText(minutes: number): string {
  if (minutes < 60) return t('journey.minutes', { minutes });
  if (minutes % 60 === 0) return t('journey.hours', { hours: minutes / 60 });
  return t('journey.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/** The stop's time and the user's time when the stop's zone is at another offset from UTC than the browser's. */
const zoneHint = computed(() => {
  const stop = zoneStop.value;
  if (!stop || !zone.value || !time.value) return undefined;
  const instant = new Date(time.value);
  if (Number.isNaN(instant.getTime())) return undefined;
  const difference = zoneOffsetMinutes(instant, zone.value) - zoneOffsetMinutes(instant);
  if (!difference) return undefined;
  const tag = LOCALE_TAGS[locale.value as SupportedLocale];
  return t(difference > 0 ? 'journey.zoneAhead' : 'journey.zoneBehind', {
    stop: stop.name,
    difference: differenceText(Math.abs(difference)),
    there: formatTime(tag, instant, zone.value),
    here: formatTime(tag, instant, null, { weekday: !sameDay(instant, zone.value) }),
  });
});

function submit(): void {
  if (props.submitLabel && from.value) emit('submit');
}

function swap(): void {
  [from.value, to.value] = [to.value, from.value];
}

// A chosen departure or arrival time starts at the current instant.
watch(timeMode, (mode) => {
  if (mode !== 'now' && !time.value) time.value = toZonedIso(new Date(), zone.value);
});
</script>

<style scoped>
.journey-form-stops {
  display: grid;
  gap: 8px;
}

.journey-form-swap {
  justify-self: start;
}

.journey-form-time {
  max-width: 320px;
}
</style>
