<template>
  <section class="active-journey" :aria-labelledby="regionId">
    <span :id="regionId" class="visually-hidden">{{ t('activeJourney.region') }}</span>
    <h2 data-active-journey-heading tabindex="-1" class="text-headline-small mb-2">{{ journey.name }}</h2>
    <div class="active-journey__buttons">
      <v-btn
        ref="endButton"
        variant="outlined"
        prepend-icon="mdi-flag-checkered"
        :disabled="journeys.readOnly"
        @click="openEnd"
      >
        {{ t('activeJourney.end') }}
      </v-btn>
    </div>
    <div role="status" class="active-journey__status">{{ live.statusText }}</div>

    <current-ride :journey="journey" :state="state" :ride-facts-on-map="rideFactsOnMap" class="mb-4" />
    <journey-alternatives-ahead :journey="journey" :state="state" class="mb-4" />
    <delay-impact :journey="journey" :state="state" class="mb-4" />

    <section class="coming-up" :aria-labelledby="comingUpId">
      <h3 :id="comingUpId" class="text-title-large mb-1">{{ t('activeJourney.comingUp.heading') }}</h3>
      <p v-if="!comingUpItems.length">{{ t('activeJourney.comingUp.none') }}</p>
      <ul v-else :aria-labelledby="comingUpId" class="coming-up__list">
        <li v-for="(item, index) in comingUpItems" :key="index" class="coming-up__item">
          <v-icon :icon="item.icon" size="small" aria-hidden="true" />
          <span>{{ item.text }}</span>
          <strong v-if="item.missed" class="text-error">{{ t('activeJourney.comingUp.missed') }}</strong>
        </li>
      </ul>
    </section>

    <df-modal
      v-model="endOpen"
      :actions="endActions"
      size="small"
      :aria-labelledby="endTitleId"
      :aria-describedby="endQuestionId"
      @keydown="onEndKeydown"
    >
      <template #title>
        <h2 :id="endTitleId" class="text-title-large text-wrap">{{ t('activeJourney.endTitle') }}</h2>
      </template>
      <template #body>
        <p :id="endQuestionId">{{ t('activeJourney.endQuestion', { name: journey.name }) }}</p>
      </template>
      <template #actions>
        <df-actions :actions="endActions" class="d-flex justify-end ga-2" />
      </template>
    </df-modal>
  </section>
</template>

<script setup lang="ts">
import { ExecuteAction } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';
import { type ComponentPublicInstance, computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { useActiveJourneyLive, useActiveJourneyText } from '../composables/active-journey';
import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { comingUp, currentState, delayImpact as computeDelayImpact, transferAtOneStop } from '../journeys/model';
import type { Journey } from '../journeys/types';
import { messagesText, useJourneysStore } from '../stores/journeys';

import CurrentRide from './current-ride.vue';
import DelayImpact from './delay-impact.vue';
import JourneyAlternativesAhead from './journey-alternatives-ahead.vue';

/**
 * Journey mode of the Overview (F items 69–75): the region "Active journey" of `journey`. `rideFactsOnMap`: the
 * current ride map is shown beside it and holds the current ride's facts.
 */
const props = withDefaults(defineProps<{ journey: Journey; rideFactsOnMap?: boolean }>(), { rideFactsOnMap: false });

const { t } = useI18n();
const router = useRouter();
const live = useActiveJourneyLive();
const journeys = useJourneysStore();
const text = useActiveJourneyText();
const regionId = `${useId()}-region`;
const comingUpId = `${useId()}-coming-up`;
const endTitleId = `${useId()}-end`;
const endQuestionId = `${useId()}-end-question`;

const state = computed(() => currentState(props.journey, live.now, live.statuses));

/** Rides whose transfer is missed or cancelled in "Delay impact"; "Coming up" marks them "Missed". */
const missedRideIds = computed(() => {
  const impact = computeDelayImpact(props.journey, live.now, live.statuses);
  const ids = new Set<string>();
  if (!impact || impact.off) return ids;
  for (const margin of impact.margins) {
    if (margin.kind === 'missed' || margin.kind === 'cancelled') ids.add(margin.transfer.to.ride.id);
  }
  return ids;
});

const comingUpItems = computed(() =>
  comingUp(props.journey, state.value, live.statuses, missedRideIds.value).map((item) => {
    if (item.kind === 'transfer') {
      const { exitStop, boardingStop, to } = item.transfer;
      const stop = transferAtOneStop(item.transfer)
        ? exitStop.name
        : t('activeJourney.stopToStop', { exit: exitStop.name, boarding: boardingStop.name });
      return {
        icon: 'mdi-swap-horizontal',
        text: t('activeJourney.comingUp.transfer', {
          stop,
          ride: text.rideName(to.ride),
          minutes: item.transfer.minutes,
        }),
        missed: item.missed,
      };
    }
    const name = item.stay.name;
    let line: string;
    if (!item.arrival) line = name;
    else {
      const time = text.time(item.arrival.iso, item.arrival.zone);
      line = item.nights
        ? t('activeJourney.comingUp.stayNights', { name, time, count: item.nights }, item.nights)
        : t('activeJourney.comingUp.stay', { name, time });
    }
    return { icon: 'mdi-bed-outline', text: line, missed: false };
  }),
);

/* "End journey" */
const endButton = ref<ComponentPublicInstance | null>(null);
const endOpen = ref(false);
let endConfirmed = false;

function dialogAction(name: string, label: () => string, run: () => void, confirm = false): Action {
  const action = new Action({
    value: { name, label, showLabel: true, renderAs: confirm ? undefined : 'text', defaultConfirm: confirm },
  });
  action.registerAction(
    new ExecuteAction(async (self, supr, ...params) => {
      run();
      return supr(self, ...params);
    }),
  );
  return action;
}

const endActions = [
  dialogAction(
    'no',
    () => t('modal.No'),
    () => (endOpen.value = false),
  ),
  dialogAction(
    'yes',
    () => t('modal.Yes'),
    () => {
      endConfirmed = true;
      endOpen.value = false;
    },
    true,
  ),
];

function openEnd(): void {
  endConfirmed = false;
  endOpen.value = true;
  void focusInDialog(endTitleId, 'button');
}

function onEndKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, endOpen.value, () => (endOpen.value = false));
}

watch(endOpen, async (open) => {
  if (open) return;
  if (!endConfirmed) {
    await nextTick();
    (endButton.value?.$el as HTMLElement | undefined)?.focus();
    return;
  }
  endConfirmed = false;
  const { id, name } = props.journey;
  const result = await journeys.endJourney(id);
  if (!result.ok) {
    live.setStatus(messagesText(result.messages));
    return;
  }
  live.announce(t('activeJourney.announce.ended', { name }));
  await router.push(`/journeys/${encodeURIComponent(id)}/report`);
});
</script>

<style scoped>
.active-journey__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.active-journey__status {
  min-height: 1.5em;
  margin-block: 8px;
}

.coming-up__list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.coming-up__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-block: 4px;
}
</style>
