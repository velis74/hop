<template>
  <div v-if="reminders.locationInUse > 0" class="reminder-location-notice">
    <p class="text-body-medium">
      <v-icon icon="mdi-crosshairs-gps" size="small" aria-hidden="true" class="me-1" />
      {{ t('reminders.location.inUse', { count: reminders.locationInUse }, reminders.locationInUse) }}
    </p>
    <v-btn variant="outlined" prepend-icon="mdi-crosshairs-off" :disabled="reminders.readOnly" @click="stop">
      {{ t('reminders.location.stop') }}
    </v-btn>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import { useRemindersStore } from '../stores/reminders';

/**
 * "Hopwatch is using your location for n reminders." with "Stop using my location", while the position watch of
 * reminders runs. The button turns off "Use my location" on every reminder and emits `stopped`; the notice then goes,
 * so the parent moves focus.
 */
const emit = defineEmits<{ stopped: [] }>();

const { t } = useI18n();
const reminders = useRemindersStore();

function stop(): void {
  reminders.stopUsingLocation();
  emit('stopped');
}
</script>

<style scoped>
.reminder-location-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-block: 8px;
}

.reminder-location-notice p {
  flex: 1 1 240px;
  margin: 0;
}
</style>
