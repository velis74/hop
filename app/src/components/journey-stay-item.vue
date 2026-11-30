<template>
  <div role="group" :aria-label="groupName" class="journey-stay">
    <component :is="`h${headingLevel}`" :id="editorIds.stayHeading(stay.id)" tabindex="-1" class="journey-stay-heading">
      {{ number === null ? stay.name : t('journeyEditor.stay.heading', { n: number, name: stay.name }) }}
    </component>
    <p v-if="!first && stay.arrival" class="text-body-medium">
      {{ t('journeyEditor.stay.arrives', { time: text.time(stay.arrival, zone) }) }}
    </p>
    <p v-if="!last && stay.departure" class="text-body-medium">
      {{ t('journeyEditor.stay.departs', { time: text.time(stay.departure, zone) }) }}
    </p>
    <p v-if="stay.nights > 0" class="text-body-medium">{{ t('journeyEditor.stay.nights', stay.nights) }}</p>
    <p v-if="stay.sights" class="journey-stay-sights text-body-medium">{{ stay.sights }}</p>
    <template v-if="stay.kind !== 'stop'">
      <p v-if="stay.stop" class="text-body-medium text-medium-emphasis">
        {{ t('journeyEditor.stay.nearestStop', { stop: stay.stop.name }) }}
      </p>
      <p v-else class="text-body-medium text-medium-emphasis">{{ t('journeyEditor.stay.noStop') }}</p>
    </template>
    <div class="journey-stay-actions">
      <v-btn
        size="small"
        variant="outlined"
        prepend-icon="mdi-pencil-outline"
        :aria-label="t('journeyEditor.stay.editLabel', { name: stay.name })"
        :disabled="editor.readOnly.value"
        :data-stay-edit="stay.id"
        @click="editor.editStay(stay.id)"
      >
        {{ t('journeyEditor.stay.edit') }}
      </v-btn>
      <template v-if="main">
        <v-btn
          size="small"
          variant="outlined"
          prepend-icon="mdi-arrow-up"
          :aria-label="t('journeyEditor.stay.moveUpLabel', { name: stay.name })"
          :disabled="editor.readOnly.value || first"
          :data-stay-up="stay.id"
          @click="editor.moveStay(stay.id, 'up')"
        >
          {{ t('journeyEditor.stay.moveUp') }}
        </v-btn>
        <v-btn
          size="small"
          variant="outlined"
          prepend-icon="mdi-arrow-down"
          :aria-label="t('journeyEditor.stay.moveDownLabel', { name: stay.name })"
          :disabled="editor.readOnly.value || last"
          :data-stay-down="stay.id"
          @click="editor.moveStay(stay.id, 'down')"
        >
          {{ t('journeyEditor.stay.moveDown') }}
        </v-btn>
      </template>
      <v-btn
        size="small"
        variant="outlined"
        color="error"
        prepend-icon="mdi-delete-outline"
        :aria-label="t('journeyEditor.stay.removeLabel', { name: stay.name })"
        :disabled="editor.readOnly.value"
        :data-stay-remove="stay.id"
        @click="editor.removeStay(stay.id)"
      >
        {{ t('journeyEditor.stay.remove') }}
      </v-btn>
      <v-btn
        v-if="main"
        size="small"
        variant="outlined"
        prepend-icon="mdi-debug-step-over"
        :aria-label="t('journeyEditor.stay.skipLabel', { name: stay.name })"
        :disabled="editor.readOnly.value || first || last"
        :data-stay-skip="stay.id"
        @click="editor.skipStay(stay.id)"
      >
        {{ t('journeyEditor.stay.skip') }}
      </v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { useJourneyText } from '../composables/use-journey-text';
import { stayZone } from '../journeys/model';
import type { Stay } from '../journeys/types';

import { editorIds, useJourneyEditor } from './journey-editor-context';

/**
 * A stay of the main route (`number`, the stay's position, and the move and skip buttons) or of an alternative
 * (`number` null, `alternativeName` names its group). `first` and `last` leave out the arrival and the departure.
 */
const props = defineProps<{
  stay: Stay;
  number: number | null;
  first: boolean;
  last: boolean;
  headingLevel: 2 | 4;
  alternativeName?: string;
}>();

const { t } = useI18n();
const text = useJourneyText();
const editor = useJourneyEditor();

const main = computed(() => props.number !== null);
const zone = computed(() => stayZone(props.stay));
const groupName = computed(() =>
  props.number === null
    ? t('journeyEditor.stay.alternativeGroup', { alternative: props.alternativeName ?? '', name: props.stay.name })
    : t('journeyEditor.stay.group', { n: props.number, name: props.stay.name }),
);
</script>

<style scoped>
.journey-stay {
  display: grid;
  gap: 4px;
}

.journey-stay-heading {
  font-size: 1.25rem;
  font-weight: 500;
}

.journey-stay-sights {
  white-space: pre-line;
}

.journey-stay-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
</style>
