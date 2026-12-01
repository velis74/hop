<template>
  <span class="save-journey">
    <span class="save-journey-buttons">
      <v-btn
        v-if="finding"
        :size="size"
        variant="tonal"
        color="primary"
        prepend-icon="mdi-map-marker-path"
        :disabled="store.readOnly"
        :aria-describedby="describedBy"
        class="save-journey-use-for"
        @click.stop="useFor"
      >
        {{ t('journeySave.useFor', { from: finding.fromStay.name, to: finding.toStay.name }) }}
      </v-btn>
      <v-btn
        :size="size"
        variant="outlined"
        prepend-icon="mdi-bag-suitcase-outline"
        :disabled="store.readOnly"
        :aria-describedby="describedBy"
        class="save-journey-save"
        @click.stop="saveAsJourney"
      >
        {{ t('journeySave.saveAsJourney') }}
      </v-btn>
      <v-btn
        v-if="store.journeys.length"
        ref="addButton"
        :size="size"
        variant="outlined"
        prepend-icon="mdi-playlist-plus"
        :disabled="store.readOnly"
        :aria-describedby="describedBy"
        class="save-journey-add"
        @click.stop="openAdd"
      >
        {{ t('journeySave.addToExisting') }}
      </v-btn>
    </span>
    <span class="save-journey-status text-body-medium">
      <span role="status">{{ message }}</span>
      <router-link v-if="savedJourney" :to="journeyPagePath(savedJourney.id)" class="save-journey-open">
        {{ t('journeySave.open', { name: savedJourney.name }) }}
      </router-link>
    </span>

    <df-modal
      v-model="addOpen"
      :actions="addActions"
      size="small"
      :aria-labelledby="addTitleId"
      @keydown="onAddKeydown"
    >
      <template #title>
        <h2 :id="addTitleId" class="text-title-large text-wrap">{{ t('journeySave.addDialog.title') }}</h2>
      </template>
      <template #body>
        <v-radio-group v-model="journeyField.value" :label="t('journeySave.addDialog.journey')" hide-details>
          <v-radio
            v-for="choice in journeyChoices"
            :key="choice.id"
            :value="choice.id"
            :label="choice.label"
            :data-add-journey="choice.id"
          />
        </v-radio-group>
      </template>
      <template #actions>
        <df-actions :actions="addActions" class="d-flex justify-end ga-2" />
      </template>
    </df-modal>

    <classify-connection-dialog
      v-if="classifyJourneyId"
      v-model="classifyOpen"
      :journey-id="classifyJourneyId"
      :source="{ kind: 'itinerary', itinerary }"
      show-intro
      :return-focus-to="addButtonElement()"
      @done="showResult"
    />
  </span>
</template>

<script setup lang="ts">
import { ExecuteAction, Field } from '@dynamicforms/vue-forms';
import { Action } from '@dynamicforms/vuetify-inputs';
import { type ComponentPublicInstance, computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import type { Itinerary } from '../api/hopwatch-api';
import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useFindingTransport } from '../composables/finding-transport';
import { journeyPagePath, openJourneyPage } from '../journeys/page-handoff';
import { type JourneyChangeResult, messagesText, useJourneysStore } from '../stores/journeys';

import ClassifyConnectionDialog from './classify-connection-dialog.vue';

/**
 * The buttons of a planner connection (E item 59): "Save as my journey", "Add to existing journey" while there is a
 * journey, and "Use for <from> to <to>" while the planner finds transport for a section (D item 46, E item 63). Their
 * status message is shown under them.
 */
const props = defineProps<{ itinerary: Itinerary; size?: string; describedBy?: string }>();

const { t } = useI18n();
const router = useRouter();
const store = useJourneysStore();
const finding = useFindingTransport();
const addTitleId = `${useId()}-add`;

const message = ref('');
/** The journey "Save as my journey" created, linked next to the status message. */
const savedJourneyId = ref<string | null>(null);
const savedJourney = computed(() => (savedJourneyId.value ? store.journeyById(savedJourneyId.value) : null));

const addButton = ref<ComponentPublicInstance | null>(null);

function addButtonElement(): HTMLElement | null {
  return (addButton.value?.$el as HTMLElement | undefined) ?? null;
}

/** The text is emptied first, so that a repeated message is announced again. */
function show(text: string, journeyId: string | null = null): void {
  message.value = '';
  savedJourneyId.value = null;
  void nextTick(() => {
    message.value = text;
    savedJourneyId.value = journeyId;
  });
}

function showResult(result: JourneyChangeResult): void {
  show(messagesText(result.messages));
}

watch(
  () => props.itinerary.id,
  () => {
    message.value = '';
    savedJourneyId.value = null;
  },
);

async function saveAsJourney(): Promise<void> {
  const result = await store.saveConnectionAsJourney(props.itinerary);
  show(messagesText(result.messages), result.ok ? (result.journeyId ?? null) : null);
}

async function useFor(): Promise<void> {
  const context = finding.value;
  if (!context) return;
  const result = await store.useConnectionForSection(context.journey.id, context.section.id, props.itinerary);
  if (!result.ok) {
    show(messagesText(result.messages));
    return;
  }
  await openJourneyPage(router, context.journey.id, {
    focusSectionId: context.section.id,
    status: messagesText(result.messages),
  });
}

/** The journeys in stored order, the active one first and marked. */
const journeyChoices = computed(() => {
  const active = store.activeJourneyId;
  const ordered = [
    ...store.journeys.filter((journey) => journey.id === active),
    ...store.journeys.filter((journey) => journey.id !== active),
  ];
  return ordered.map((journey) => ({
    id: journey.id,
    label: journey.id === active ? t('journeySave.addDialog.active', { name: journey.name }) : journey.name,
  }));
});

const journeyField = new Field<string | null>({ value: null });
const addOpen = ref(false);
const classifyOpen = ref(false);
const classifyJourneyId = ref<string | null>(null);
/** Set while closing the add dialog opens the classification dialog, which then returns focus itself. */
let classifying = false;

function dialogAction(name: string, label: () => string, run: () => void | Promise<void>, confirm = false): Action {
  const action = new Action({
    value: { name, label, showLabel: true, renderAs: confirm ? undefined : 'text', defaultConfirm: confirm },
  });
  action.registerAction(
    new ExecuteAction(async (self, supr, ...params) => {
      await run();
      return supr(self, ...params);
    }),
  );
  return action;
}

async function add(): Promise<void> {
  const journeyId = journeyField.value;
  if (!journeyId) return;
  const result = await store.addConnection(journeyId, props.itinerary);
  if (result.needsPlacement) {
    classifying = true;
    classifyJourneyId.value = journeyId;
    addOpen.value = false;
    await nextTick();
    classifyOpen.value = true;
    return;
  }
  addOpen.value = false;
  showResult(result);
}

const addActions = [
  dialogAction(
    'cancel',
    () => t('journeySave.cancel'),
    () => {
      addOpen.value = false;
    },
  ),
  dialogAction('add', () => t('journeySave.addDialog.add'), add, true),
];

function openAdd(): void {
  journeyField.value = journeyChoices.value[0]?.id ?? null;
  addOpen.value = true;
  void focusInDialog(addTitleId, `[data-add-journey="${journeyField.value ?? ''}"]`);
}

function onAddKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, addOpen.value, () => (addOpen.value = false));
}

watch(addOpen, async (open) => {
  if (open) return;
  if (classifying) {
    classifying = false;
    return;
  }
  await nextTick();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  addButtonElement()?.focus();
});
</script>

<style scoped>
.save-journey {
  display: inline-flex;
  flex-direction: column;
  gap: 4px;
}

.save-journey-buttons {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.save-journey-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}

/* A link alone on its line is a touch target of at least 24px (WCAG 2.5.8). */
.save-journey-open {
  display: inline-block;
  padding-block: 4px;
}
</style>
