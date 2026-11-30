<template>
  <df-modal v-model="open" :actions="actions" size="medium" :aria-labelledby="titleId" @keydown="onKeydown">
    <template #title>
      <h2 :id="titleId" class="text-title-large text-wrap">{{ t('journeySave.classify.title') }}</h2>
    </template>
    <template #body>
      <p v-if="showIntro && journey" class="mb-4 classify-intro">
        {{ t('journeySave.classify.intro', { description, journey: journey.name }) }}
      </p>
      <v-radio-group
        v-model="useField.value"
        :label="t('journeySave.classify.useAs')"
        hide-details
        class="classify-use"
        data-classify-use
      >
        <v-radio
          value="section"
          :label="t('journeySave.classify.section')"
          :disabled="!sectionChoices.length"
          data-classify-option="section"
        />
        <div v-if="useField.value === 'section'" class="classify-detail">
          <df-select
            :control="sectionField"
            :label="t('journeySave.classify.sectionField')"
            :choices="sectionChoices"
          />
        </div>
        <v-radio
          value="alternative"
          :label="t('journeySave.classify.alternative')"
          :disabled="stayChoices.length < 2"
          data-classify-option="alternative"
        />
        <div v-if="useField.value === 'alternative'" class="classify-detail">
          <df-select :control="leavesFromField" :label="t('journeySave.classify.leavesFrom')" :choices="stayChoices" />
          <df-select :control="rejoinsAtField" :label="t('journeySave.classify.rejoinsAt')" :choices="stayChoices" />
        </div>
        <v-radio
          value="newStays"
          :label="t('journeySave.classify.newStays')"
          :disabled="!newStaysAllowed"
          :aria-describedby="newStaysAllowed ? undefined : newStaysHintId"
          data-classify-option="newStays"
        />
        <p v-if="!newStaysAllowed" :id="newStaysHintId" class="classify-detail text-body-medium text-medium-emphasis">
          {{ t('journeySave.classify.newStaysDisabled') }}
        </p>
        <v-radio
          value="unclassified"
          :label="t('journeySave.classify.unclassified')"
          data-classify-option="unclassified"
        />
      </v-radio-group>
    </template>
    <template #actions>
      <df-actions :actions="actions" class="d-flex justify-end ga-2" />
    </template>
  </df-modal>
</template>

<script setup lang="ts">
import { ExecuteAction, Field, Group, Validators } from '@dynamicforms/vue-forms';
import { Action, type SelectChoice } from '@dynamicforms/vuetify-inputs';
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { focusInDialog, onDialogKeydown } from '../composables/dialog-focus';
import { useConnectionDescription } from '../composables/finding-transport';
import { connectionFromItinerary, type ConnectionMatch, matchConnection, routeStays } from '../journeys/model';
import type { ConnectionLeg } from '../journeys/types';
import {
  alternativeDisplayName,
  type ConnectionPlacement,
  type ConnectionSource,
  type JourneyChangeResult,
  useJourneysStore,
} from '../stores/journeys';

/**
 * The dialog "Where does this connection go?" (E items 61b, 62): places `source` in a section, as an alternative route,
 * as new stays or among the unclassified connections of the journey `journeyId`. `showIntro` adds the text that the
 * connection fills no empty section. Closing returns focus to `returnFocusTo`, else to the element focused on opening.
 */
const props = defineProps<{
  journeyId: string;
  source: ConnectionSource;
  showIntro?: boolean;
  returnFocusTo?: HTMLElement | null;
}>();
const emit = defineEmits<{ done: [result: JourneyChangeResult] }>();
const open = defineModel<boolean>({ required: true });

type Use = ConnectionPlacement['kind'];

const { t } = useI18n();
const store = useJourneysStore();
const describe = useConnectionDescription();
const titleId = `${useId()}-classify`;
const newStaysHintId = `${useId()}-new-stays`;

const journey = computed(() => store.journeyById(props.journeyId));

const legs = computed<ConnectionLeg[]>(() => {
  if (props.source.kind === 'itinerary') {
    let next = 0;
    return connectionFromItinerary(props.source.itinerary, () => `draft-${(next += 1)}`, { geometry: false });
  }
  const id = props.source.id;
  return journey.value?.unclassified.find((entry) => entry.id === id)?.legs ?? [];
});

const match = computed<ConnectionMatch | null>(() =>
  journey.value && legs.value.length ? matchConnection(journey.value, legs.value) : null,
);
const description = computed(() => describe(legs.value));
const newStaysAllowed = computed(() => match.value?.newStaysAllowed ?? true);

/** Every section of the main route, then of the alternatives; one with transport is marked as replaced. */
const sectionChoices = computed<SelectChoice[]>(() => {
  const value = journey.value;
  if (!value) return [];
  const choices: SelectChoice[] = [];
  const add = (prefix: string | null, stays: { id: string; name: string }[], sections: typeof value.sections) => {
    for (const section of sections) {
      const from = stays.find((stay) => stay.id === section.fromStayId)?.name ?? '';
      const to = stays.find((stay) => stay.id === section.toStayId)?.name ?? '';
      const name = t('journeySave.sectionName', { from, to });
      const label = prefix
        ? t('journeySave.classify.alternativeSection', { alternative: prefix, section: name })
        : name;
      choices.push({
        id: section.id,
        text: section.transport ? t('journeySave.classify.replaces', { section: label }) : label,
      });
    }
  };
  add(null, value.stays, value.sections);
  for (const alternative of value.alternatives) {
    const stays = routeStays(value, { kind: 'alternative', alternativeId: alternative.id });
    add(alternativeDisplayName(value, alternative), stays, alternative.sections);
  }
  return choices;
});

const stayChoices = computed<SelectChoice[]>(() =>
  (journey.value?.stays ?? []).map((stay) => ({ id: stay.id, text: stay.name })),
);

function stayIndex(id: unknown): number {
  return (journey.value?.stays ?? []).findIndex((stay) => stay.id === id);
}

const useField = new Field<Use>({ value: 'unclassified' });
const sectionField = new Field<string | null>({ value: null, validators: [new Validators.Required()] });
const leavesFromField = new Field<string | null>({ value: null, validators: [new Validators.Required()] });
const rejoinsAtField = new Field<string | null>({
  value: null,
  validators: [
    new Validators.Required(),
    new Validators.CompareTo(
      leavesFromField,
      (mine: string | null, other: string | null) => !mine || !other || stayIndex(mine) > stayIndex(other),
      { code: 'hopwatch.rejoins_before_leaves', detail: 'Choose a stay after the one it leaves from.' },
    ),
  ],
});
const form = new Group({
  use: useField,
  section: sectionField,
  leavesFrom: leavesFromField,
  rejoinsAt: rejoinsAtField,
});

/** The fields as the dialog opens: "Unclassified", the first empty section, the nearest stays. */
function reset(): void {
  useField.value = 'unclassified';
  const value = journey.value;
  const sections = value ? [...value.sections, ...value.alternatives.flatMap((entry) => entry.sections)] : [];
  sectionField.value = (sections.find((section) => !section.transport) ?? sections[0])?.id ?? null;
  const stays = value?.stays ?? [];
  leavesFromField.value = match.value?.nearestFromStayId ?? stays[0]?.id ?? null;
  rejoinsAtField.value = match.value?.nearestToStayId ?? stays[stays.length - 1]?.id ?? null;
  for (const field of [sectionField, leavesFromField, rejoinsAtField]) field.touched = false;
}

function placement(): ConnectionPlacement | null {
  switch (useField.value) {
    case 'section':
      return sectionField.value ? { kind: 'section', sectionId: sectionField.value } : null;
    case 'alternative':
      return leavesFromField.value && rejoinsAtField.value
        ? { kind: 'alternative', fromStayId: leavesFromField.value, toStayId: rejoinsAtField.value }
        : null;
    case 'newStays':
      return { kind: 'newStays' };
    default:
      return { kind: 'unclassified' };
  }
}

function fieldsOf(use: Use): Field<string | null>[] {
  if (use === 'section') return [sectionField];
  if (use === 'alternative') return [leavesFromField, rejoinsAtField];
  return [];
}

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

async function save(): Promise<void> {
  const fields = fieldsOf(useField.value);
  for (const field of fields) field.touched = true;
  await form.settled();
  if (fields.some((field) => !field.valid)) return;
  const chosen = placement();
  if (!chosen) return;
  const result = await store.classifyConnection(props.journeyId, props.source, chosen);
  open.value = false;
  emit('done', result);
}

const actions = [
  dialogAction(
    'cancel',
    () => t('journeySave.cancel'),
    () => {
      open.value = false;
    },
  ),
  dialogAction('save', () => t('journeySave.classify.save'), save, true),
];

function onKeydown(event: KeyboardEvent): void {
  onDialogKeydown(event, open.value, () => (open.value = false));
}

const opener = ref<HTMLElement | null>(null);

watch(
  open,
  async (value, previous) => {
    if (value === !!previous) return;
    if (value) {
      opener.value = props.returnFocusTo ?? (document.activeElement as HTMLElement | null);
      reset();
      await focusInDialog(titleId, `[data-classify-option="${useField.value}"]`);
      return;
    }
    const target = props.returnFocusTo ?? opener.value;
    opener.value = null;
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (target?.isConnected) target.focus();
  },
  { immediate: true },
);
</script>

<style scoped>
.classify-detail {
  display: grid;
  gap: 8px;
  margin: 0 0 8px 40px;
}
</style>
