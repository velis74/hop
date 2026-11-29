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
        <div class="text-body-2">
          {{
            t('journeyEditor.ride.times', {
              departure: text.time(leg.plan.departure ?? leg.scheduledDeparture, legStopZone(leg.from)),
              from: leg.from.name,
              arrival: text.time(leg.plan.arrival ?? leg.scheduledArrival, legStopZone(leg.to)),
              to: leg.to.name,
            })
          }}
        </div>
        <div v-if="leg.from.platform" class="text-body-2">
          {{ t('journeyEditor.ride.platform', { platform: leg.from.platform }) }}
        </div>
        <div v-if="leg.operator" class="text-body-2 text-medium-emphasis">{{ leg.operator.name }}</div>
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
import { useI18n } from 'vue-i18n';

import { legStopZone, useJourneyText } from '../composables/use-journey-text';
import { MODE_ICONS } from '../composables/use-ride-text';
import type { ConnectionLeg, RideLeg } from '../journeys/types';

import { useJourneyEditor } from './journey-editor-context';

/** `withActions` adds "Plan and realisation" and "Buy ticket" to each ride. */
defineProps<{ legs: readonly ConnectionLeg[]; label: string; withActions?: boolean }>();

const { t } = useI18n();
const text = useJourneyText();
const editor = useJourneyEditor();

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
