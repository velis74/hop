<template>
  <v-container class="my-journeys-page">
    <h1 ref="heading" tabindex="-1" class="text-headline-large transit-heading mb-2">
      <span>{{ t('myJourneys.title') }}</span>
      <transit-scene train />
    </h1>
    <p role="status" class="my-journeys-status text-body-medium mb-2">{{ status.message.value }}</p>

    <div aria-live="polite" class="read-only-notice">
      <!-- role="none" replaces the alert role VAlert sets: the notice is not urgent -->
      <v-alert v-if="store.readOnly" type="info" variant="tonal" role="none" class="mb-4">
        {{ t(JOURNEY_MESSAGES.readOnly) }}
      </v-alert>
    </div>

    <v-btn
      color="primary"
      prepend-icon="mdi-plus"
      class="mb-4"
      :disabled="store.readOnly"
      data-new-journey
      @click="create"
    >
      {{ t('myJourneys.new') }}
    </v-btn>

    <p v-if="!store.journeys.length">{{ t('myJourneys.empty') }}</p>

    <ul v-else role="list" class="my-journeys-list" :aria-label="t('myJourneys.title')">
      <li v-for="entry in entries" :key="entry.journey.id" class="my-journeys-item">
        <div class="my-journeys-item-text">
          <router-link
            :to="{ name: 'myJourney', params: { journeyId: entry.journey.id } }"
            class="my-journeys-item-name"
          >
            {{ entry.journey.name }}
          </router-link>
          <span class="text-body-medium">{{ entry.dates }}</span>
          <span class="text-body-medium text-medium-emphasis">
            {{ t('myJourneys.stays', entry.journey.stays.length) }}
          </span>
          <span v-if="entry.state" class="my-journeys-item-state text-body-medium">{{ entry.state }}</span>
        </div>
        <div class="my-journeys-item-actions">
          <v-btn
            variant="outlined"
            prepend-icon="mdi-pencil-outline"
            :aria-label="t('myJourneys.renameLabel', { name: entry.journey.name })"
            :disabled="store.readOnly"
            :data-journey-rename="entry.journey.id"
            @click="rename(entry.journey)"
          >
            {{ t('myJourneys.rename') }}
          </v-btn>
          <v-btn
            variant="outlined"
            color="error"
            prepend-icon="mdi-delete-outline"
            :aria-label="t('myJourneys.deleteLabel', { name: entry.journey.name })"
            :disabled="store.readOnly"
            :data-journey-delete="entry.journey.id"
            @click="remove(entry.journey)"
          >
            {{ t('myJourneys.delete') }}
          </v-btn>
        </div>
      </li>
    </ul>

    <journey-dialog ref="journeyDialog" />
    <journey-confirm-dialog ref="confirmDialog" />
  </v-container>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import JourneyConfirmDialog from '../components/journey-confirm-dialog.vue';
import JourneyDialog from '../components/journey-dialog.vue';
import TransitScene from '../components/transit-scene.vue';
import { afterRender, focusIfPresent, useStatusMessage } from '../composables/use-dialog-promise';
import { formatDateRange } from '../composables/use-journey-text';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { journeyDateRange } from '../journeys/model';
import { openJourneyPage } from '../journeys/page-handoff';
import { type Journey, MAX_JOURNEYS } from '../journeys/types';
import { JOURNEY_MESSAGES, messagesText, useJourneysStore } from '../stores/journeys';

const { t, locale } = useI18n();
const router = useRouter();
const store = useJourneysStore();
const status = useStatusMessage();
const heading = ref<HTMLElement | null>(null);
const journeyDialog = ref<InstanceType<typeof JourneyDialog> | null>(null);
const confirmDialog = ref<InstanceType<typeof JourneyConfirmDialog> | null>(null);

const entries = computed(() =>
  store.journeys.map((journey) => {
    const range = journeyDateRange(journey);
    const tag = LOCALE_TAGS[locale.value as SupportedLocale];
    let state = '';
    if (journey.id === store.activeJourneyId) state = t('myJourneys.active');
    else if (journey.endedAt) state = t('myJourneys.ended');
    return {
      journey,
      dates: range ? formatDateRange(tag, range.start, range.end) : t('myJourneys.noDates'),
      state,
    };
  }),
);

/** The button marked with `attribute` (for the journey `id`). */
function buttonOf(attribute: string, id?: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    id === undefined ? `[${attribute}]` : `[${attribute}="${CSS.escape(id)}"]`,
  );
}

function focusButton(attribute: string, id: string): boolean {
  return focusIfPresent(buttonOf(attribute, id));
}

async function create(): Promise<void> {
  if (store.journeys.length >= MAX_JOURNEYS) {
    status.show(t(JOURNEY_MESSAGES.full, { max: MAX_JOURNEYS }));
    return;
  }
  const input = await journeyDialog.value?.open('new', undefined, buttonOf('data-new-journey'));
  if (!input) return;
  const result = await store.createJourney(input);
  if (!result.ok || !result.journeyId) {
    status.show(messagesText(result.messages));
    return;
  }
  await openJourneyPage(router, result.journeyId);
}

async function rename(journey: Journey): Promise<void> {
  const input = await journeyDialog.value?.open(
    'edit',
    { name: journey.name, currency: journey.currency },
    buttonOf('data-journey-rename', journey.id),
  );
  if (!input) return;
  const result = await store.updateJourney(journey.id, input);
  status.show(messagesText(result.messages));
  await afterRender();
  focusButton('data-journey-rename', journey.id);
}

async function remove(journey: Journey): Promise<void> {
  const confirmed = await confirmDialog.value?.ask(
    t('myJourneys.deleteTitle'),
    t('myJourneys.deleteQuestion', { name: journey.name }),
    buttonOf('data-journey-delete', journey.id),
  );
  if (!confirmed) return;
  const index = store.journeys.findIndex((entry) => entry.id === journey.id);
  const result = await store.deleteJourney(journey.id);
  status.show(messagesText(result.messages));
  await afterRender();
  const next = store.journeys[index] ?? store.journeys[index - 1];
  if (!next || !focusButton('data-journey-rename', next.id)) heading.value?.focus();
}
</script>

<style scoped>
.my-journeys-page {
  max-width: 760px;
}

.my-journeys-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.my-journeys-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.my-journeys-item-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.my-journeys-item-name {
  font-size: 1.125rem;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.my-journeys-item-state {
  font-weight: 500;
}

.my-journeys-item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
