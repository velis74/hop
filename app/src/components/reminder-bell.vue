<template>
  <div class="reminder-bell">
    <v-btn
      ref="button"
      icon
      variant="text"
      class="reminder-bell-button"
      :aria-label="name"
      :aria-describedby="status ? statusId : undefined"
      :data-reminder-bell="ride.tripId"
      @click="dialogOpen = true"
    >
      <v-icon :icon="reminder ? 'mdi-bell-ring' : 'mdi-bell-outline'" aria-hidden="true" />
    </v-btn>
    <span v-if="status" :id="statusId" class="reminder-bell-status text-body-medium">{{ status }}</span>
    <reminder-dialog v-model="dialogOpen" :ride="ride" :ride-name="rideName" :reminder="reminder" @closed="focus" />
  </div>
</template>

<script setup lang="ts">
import { type ComponentPublicInstance, computed, ref, useId } from 'vue';

import { type ReminderRide, useReminderText } from '../composables/use-reminder-text';
import { useRemindersStore } from '../stores/reminders';

import ReminderDialog from './reminder-dialog.vue';

/**
 * The "Get moving" bell of one ride: its trip, its boarding stop and its scheduled departure there. `rideName` is the
 * ride's name as the surrounding list writes it ("Train LPV 2418"). Pressing the bell opens the reminder's dialog.
 */
const props = defineProps<{ ride: ReminderRide; rideName: string }>();

const reminders = useRemindersStore();
const text = useReminderText();
const statusId = `${useId()}-status`;
const button = ref<ComponentPublicInstance | null>(null);
const dialogOpen = ref(false);

const reminder = computed(() => {
  const { source, tripId, scheduledDeparture } = props.ride;
  return source.kind === 'route'
    ? reminders.forRoute(source.routeId, tripId, scheduledDeparture)
    : reminders.forRide(source.journeyId, source.rideId);
});
const name = computed(() => text.bellName(props.rideName, props.ride.boarding, props.ride.scheduledDeparture));
const status = computed(() =>
  text.bellStatus(reminder.value, reminder.value ? reminders.states[reminder.value.id] : undefined),
);

/** Moves focus to the bell. */
function focus(): void {
  (button.value?.$el as HTMLElement | undefined)?.focus();
}

defineExpose({ focus });
</script>

<style scoped>
.reminder-bell {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 4px;
}

.reminder-bell-status {
  color: rgb(var(--v-theme-on-surface));
}

:global(html.experience-simple) .reminder-bell-button {
  min-width: 48px;
  min-height: 48px;
}
</style>
