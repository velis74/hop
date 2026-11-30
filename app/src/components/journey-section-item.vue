<template>
  <div role="group" :aria-label="groupName" class="journey-section">
    <component
      :is="`h${headingLevel}`"
      :id="editorIds.sectionHeading(section.id)"
      tabindex="-1"
      class="journey-section-heading"
    >
      {{ name }}
    </component>

    <div v-for="(problem, index) in problems" :key="index" role="note" class="journey-section-note">
      <v-icon icon="mdi-alert-outline" size="small" aria-hidden="true" />
      <span>{{ text.problemText(problem) }}</span>
    </div>

    <template v-if="!transport">
      <p class="journey-section-missing">
        <v-icon icon="mdi-alert-circle-outline" size="small" aria-hidden="true" />
        <span>{{ t('journeyEditor.section.missing', names) }}</span>
      </p>
      <div class="journey-section-actions">
        <v-btn
          size="small"
          variant="outlined"
          prepend-icon="mdi-magnify"
          :aria-label="t('journeyEditor.section.findLabel', names)"
          :aria-describedby="noStop ? noStopId : undefined"
          :disabled="editor.readOnly.value || noStop"
          :data-section-find="section.id"
          @click="editor.findConnection(section.id)"
        >
          {{ t('journeyEditor.section.find') }}
        </v-btn>
        <v-btn
          size="small"
          variant="outlined"
          prepend-icon="mdi-walk"
          :aria-label="t('journeyEditor.section.markLabel', names)"
          :disabled="editor.readOnly.value"
          :data-section-mark="section.id"
          @click="editor.markTransport(section.id)"
        >
          {{ t('journeyEditor.section.mark') }}
        </v-btn>
        <span v-if="noStop" :id="noStopId" class="text-body-medium text-medium-emphasis">
          {{ t('journeyEditor.section.noStopTo', { name: to.name }) }}
        </span>
      </div>
    </template>

    <template v-else>
      <template v-if="transport.kind === 'connection'">
        <p v-if="ends" class="text-body-medium">
          {{ t('journeyEditor.section.times', { departure: ends.departure, arrival: ends.arrival }) }}
        </p>
        <p class="text-body-medium">{{ t('journey.transfers', transfers) }}</p>
        <journey-legs :legs="transport.legs" :label="t('journeyEditor.section.ridesLabel', names)" with-actions />
      </template>
      <template v-else>
        <p class="journey-section-transport">
          <v-icon :icon="transport.kind === 'other' ? 'mdi-car-side' : 'mdi-walk'" size="small" aria-hidden="true" />
          <span>{{ transportText }}</span>
        </p>
        <p v-if="transport.kind !== 'other' && transport.description" class="text-body-medium">
          {{ transport.description }}
        </p>
        <p v-if="transportTimes" class="text-body-medium">{{ transportTimes }}</p>
      </template>

      <div class="journey-section-actions">
        <v-menu>
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              size="small"
              variant="outlined"
              prepend-icon="mdi-swap-horizontal"
              append-icon="mdi-menu-down"
              :aria-label="t('journeyEditor.section.changeLabel', names)"
              :disabled="editor.readOnly.value"
              :data-section-change="section.id"
            >
              {{ t('journeyEditor.section.change') }}
            </v-btn>
          </template>
          <v-list density="compact" role="menu">
            <v-list-item
              role="menuitem"
              :title="t('journeyEditor.section.find')"
              prepend-icon="mdi-magnify"
              :subtitle="noStop ? t('journeyEditor.section.noStopTo', { name: to.name }) : undefined"
              :disabled="noStop"
              @click="editor.findConnection(section.id)"
            />
            <v-list-item
              role="menuitem"
              :title="t('journeyEditor.section.mark')"
              prepend-icon="mdi-walk"
              @click="onMark"
            />
          </v-list>
        </v-menu>
        <v-btn
          size="small"
          variant="outlined"
          color="error"
          prepend-icon="mdi-delete-outline"
          :aria-label="t('journeyEditor.section.removeLabel', names)"
          :disabled="editor.readOnly.value"
          :data-section-remove="section.id"
          @click="editor.removeTransport(section.id)"
        >
          {{ t('journeyEditor.section.remove') }}
        </v-btn>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { useJourneyText } from '../composables/use-journey-text';
import { ridesOf, stayZone } from '../journeys/model';
import type { Section, Stay } from '../journeys/types';

import { editorIds, useJourneyEditor } from './journey-editor-context';
import JourneyLegs from './journey-legs.vue';

/** A section of the main route (`number`, its position) or of an alternative (`alternativeName` names its group). */
const props = defineProps<{
  section: Section;
  from: Stay;
  to: Stay;
  number: number | null;
  headingLevel: 3 | 5;
  alternativeName?: string;
}>();

const { t } = useI18n();
const text = useJourneyText();
const editor = useJourneyEditor();
const noStopId = `${useId()}-no-stop`;

const names = computed(() => ({ from: props.from.name, to: props.to.name }));
const name = computed(() => text.sectionName(props.from, props.to));
const groupName = computed(() =>
  props.number === null
    ? t('journeyEditor.section.alternativeGroup', { alternative: props.alternativeName ?? '', name: name.value })
    : t('journeyEditor.section.group', { n: props.number, name: name.value }),
);
const transport = computed(() => props.section.transport);
const problems = computed(() => editor.problems.value.get(props.section.id) ?? []);
/** A to stay without a stop cannot be planned to. */
const noStop = computed(() => !props.to.stop);

const ends = computed(() =>
  transport.value?.kind === 'connection' ? text.connectionEnds(transport.value.legs) : null,
);
const transfers = computed(() =>
  transport.value?.kind === 'connection' ? Math.max(0, ridesOf(transport.value.legs).length - 1) : 0,
);

const transportText = computed(() => {
  const current = transport.value;
  if (!current || current.kind === 'connection') return '';
  if (current.kind === 'other') return t('journeyEditor.section.other', { description: current.description });
  return t(current.kind === 'hike' ? 'journeyEditor.section.hike' : 'journeyEditor.section.walk');
});

const transportTimes = computed(() => {
  const current = transport.value;
  if (!current || current.kind === 'connection') return '';
  const departure = text.time(current.departure, stayZone(props.from));
  const arrival = text.time(current.arrival, stayZone(props.to));
  if (departure && arrival) return t('journeyEditor.section.times', { departure, arrival });
  if (departure) return t('journeyEditor.section.departsAt', { time: departure });
  if (arrival) return t('journeyEditor.section.arrivesAt', { time: arrival });
  return '';
});

/** The menu closes first, so the dialog returns focus to "Change transport". */
async function onMark(): Promise<void> {
  await nextTick();
  document.querySelector<HTMLElement>(`[data-section-change="${props.section.id}"]`)?.focus();
  await editor.markTransport(props.section.id);
}
</script>

<style scoped>
.journey-section {
  display: grid;
  gap: 4px;
  padding-inline-start: 16px;
  border-inline-start: 3px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.journey-section-heading {
  font-size: 1.0625rem;
  font-weight: 500;
}

.journey-section-note,
.journey-section-missing,
.journey-section-transport {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.journey-section-note,
.journey-section-missing {
  color: rgb(var(--v-theme-error));
}

.journey-section-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
</style>
