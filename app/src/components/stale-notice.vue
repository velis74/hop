<template>
  <div :aria-live="live ? 'polite' : undefined" :aria-atomic="live ? 'true' : undefined" class="stale-notice">
    <!-- role="none" replaces the alert role VAlert sets: the notice is not urgent -->
    <v-alert v-if="stale" type="warning" variant="tonal" density="compact" role="none" class="mb-2">
      {{ t('refresh.staleSince', { time: formatTime(new Date(updatedAt as number)) }) }}
    </v-alert>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { STALE_MS } from '../composables/use-refresh-scheduler';
import { useTimeFormat } from '../composables/use-time-format';

/**
 * `updatedAt` and `now` are milliseconds since the epoch. `live` (default true) makes the notice a polite live
 * region (`aria-live`, no role: the notice does not add a status region to its panel); with `live` false it is only
 * shown. The notice is never an alert.
 */
const props = withDefaults(defineProps<{ updatedAt: number | null; now: number; live?: boolean }>(), { live: true });

const { t } = useI18n();
const formatTime = useTimeFormat();

const stale = computed(() => props.updatedAt !== null && props.now - props.updatedAt > STALE_MS);
</script>
