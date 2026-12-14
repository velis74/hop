<template>
  <ul role="list" class="journey-legs" :aria-label="label">
    <li v-for="(leg, index) in legs" :key="leg.kind === 'ride' ? leg.id : `walk-${index}`" class="journey-leg">
      <template v-if="leg.kind === 'ride'">
        <div class="journey-leg-title">
          <v-icon :icon="MODE_ICONS[leg.mode]" size="small" aria-hidden="true" />
          <span>{{ text.rideTitle(leg) }}</span>
          <span v-if="leg.realisation.cancelled" class="journey-leg-flag text-error">
            {{ t('journeyEditor.ride.cancelled') }}
          </span>
          <span v-if="leg.realisation.notInTimetable" class="journey-leg-flag text-error">
            {{ t('journeyEditor.ride.notInTimetable') }}
          </span>
        </div>
        <div class="text-body-medium">
          {{
            t('journeyEditor.ride.times', {
              departure: text.time(leg.plan.departure ?? leg.scheduledDeparture, legStopZone(leg.from)),
              from: leg.from.name,
              arrival: text.time(leg.plan.arrival ?? leg.scheduledArrival, legStopZone(leg.to)),
              to: leg.to.name,
            })
          }}
        </div>
        <div v-if="leg.from.platform" class="text-body-medium">
          {{ platformText(leg.mode, leg.from.platform) }}
        </div>
        <div v-if="leg.operator" class="text-body-medium text-medium-emphasis">
          {{ leg.operator.name }}
        </div>
        <div v-if="withActions" class="journey-leg-actions">
          <v-btn
            size="small"
            variant="outlined"
            prepend-icon="mdi-clipboard-text-outline"
            :aria-label="t('journeyEditor.ride.planLabel', { ride: text.rideName(leg) })"
            :data-ride-plan="leg.id"
            :disabled="editor.readOnly.value"
            @click="editor.editRidePlan(leg.id)"
          >
            {{ t('journeyEditor.ride.plan') }}
          </v-btn>
          <v-btn
            v-if="ticketUrl(leg)"
            size="small"
            variant="text"
            prepend-icon="mdi-ticket-outline"
            :href="ticketUrl(leg)!"
            target="_blank"
            rel="noopener"
          >
            {{ t('journeyEditor.ride.buyTicket') }}
          </v-btn>
          <reminder-bell v-if="upcoming(leg)" :ride="reminderRide(leg)" :ride-name="text.rideName(leg)" />
        </div>
      </template>
      <div v-else class="journey-leg-title">
        <v-icon icon="mdi-walk" size="small" aria-hidden="true" />
        <span>{{ text.walkText(leg) }}</span>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { useActiveJourneyLive } from '../composables/active-journey';
import { legStopZone, useJourneyText } from '../composables/use-journey-text';
import type { ReminderRide } from '../composables/use-reminder-text';
import { MODE_ICONS, useRideText } from '../composables/use-ride-text';
import type { ConnectionLeg, RideLeg } from '../journeys/types';
import { journeyReminderInput, useRemindersStore } from '../stores/reminders';

import { useJourneyEditor } from './journey-editor-context';
import ReminderBell from './reminder-bell.vue';

/**
 * `withActions` adds "Plan and realisation", "Buy ticket" and, for a ride that has not departed, the "Get moving"
 * bell to each ride.
 */
const props = defineProps<{
  legs: readonly ConnectionLeg[];
  label: string;
  withActions?: boolean;
}>();

const NOW_INTERVAL_MS = 30 * 1000;
const MINUTE_MS = 60 * 1000;

const { t } = useI18n();
const text = useJourneyText();
const { platformText } = useRideText();
const editor = useJourneyEditor();
const reminders = useRemindersStore();
const live = useActiveJourneyLive();

const now = ref(Date.now());
const nowTimer = props.withActions ? setInterval(() => (now.value = Date.now()), NOW_INTERVAL_MS) : null;
onBeforeUnmount(() => {
  if (nowTimer !== null) clearInterval(nowTimer);
});

/** The expected departure of the ride from its reminder, else from the live status of the shown journey. */
function expectedDeparture(ride: RideLeg): string | undefined {
  const reminder = reminders.forRide(editor.journey.value.id, ride.id);
  const fromReminder = reminder ? reminders.states[reminder.id]?.expectedDeparture : undefined;
  if (fromReminder) return fromReminder;
  const status = live.statuses[ride.id];
  if (!status || status.trip_id !== ride.tripId) return undefined;
  const { expected_departure: expected, scheduled_departure: scheduled, delay_minutes: delay } = status.boarding;
  if (expected) return expected;
  return scheduled && delay !== null ? new Date(Date.parse(scheduled) + delay * MINUTE_MS).toISOString() : undefined;
}

/** The ride's departure (actual, else expected, else scheduled) is later than now. */
function upcoming(ride: RideLeg): boolean {
  const departure = ride.realisation.departure ?? expectedDeparture(ride) ?? ride.scheduledDeparture;
  return new Date(departure).getTime() > now.value;
}

function reminderRide(ride: RideLeg): ReminderRide {
  return journeyReminderInput(editor.journey.value.id, ride, reminders.defaults);
}

function ticketUrl(ride: RideLeg): string | null {
  return ride.ticketUrl ?? ride.operator?.url ?? null;
}
</script>

<style scoped>
.journey-legs {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
  display: grid;
  gap: 8px;
}

.journey-leg-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-weight: 500;
}

.journey-leg-flag {
  font-weight: 500;
}

.journey-leg-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
</style>
