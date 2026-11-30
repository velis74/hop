<template>
  <section v-if="entries.length" class="journey-unclassified" :aria-labelledby="headingId">
    <h2 :id="headingId" tabindex="-1" class="text-title-large mb-2" data-unclassified-heading>
      {{ t('journeyEditor.unclassified.title') }}
    </h2>
    <ul role="list" class="journey-unclassified-list" :aria-labelledby="headingId">
      <li v-for="entry in entries" :key="entry.connection.id" class="journey-unclassified-item">
        <p class="journey-unclassified-times">{{ entry.summary }}</p>
        <journey-legs
          :legs="entry.connection.legs"
          :label="t('journeyEditor.unclassified.ridesLabel', { description: entry.description })"
        />
        <div class="journey-unclassified-actions">
          <v-btn
            size="small"
            variant="outlined"
            prepend-icon="mdi-shape-outline"
            :aria-label="t('journeyEditor.unclassified.classifyLabel', { description: entry.description })"
            :disabled="editor.readOnly.value"
            :data-unclassified-classify="entry.connection.id"
            @click="editor.classifyConnection(entry.connection.id)"
          >
            {{ t('journeyEditor.unclassified.classify') }}
          </v-btn>
          <v-btn
            size="small"
            variant="outlined"
            color="error"
            prepend-icon="mdi-delete-outline"
            :aria-label="t('journeyEditor.unclassified.removeLabel', { description: entry.description })"
            :disabled="editor.readOnly.value"
            :data-unclassified-remove="entry.connection.id"
            @click="editor.removeConnection(entry.connection.id)"
          >
            {{ t('journeyEditor.unclassified.remove') }}
          </v-btn>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { useJourneyText } from '../composables/use-journey-text';

import { useJourneyEditor } from './journey-editor-context';
import JourneyLegs from './journey-legs.vue';

const { t } = useI18n();
const text = useJourneyText();
const editor = useJourneyEditor();
const headingId = `${useId()}-unclassified`;

/** Each connection with "<departure> <from> – <arrival> <to>" and its description "<from> – <to>, <departure>". */
const entries = computed(() =>
  editor.journey.value.unclassified.map((connection) => {
    const ends = text.connectionEnds(connection.legs);
    const first = connection.legs[0];
    const last = connection.legs[connection.legs.length - 1];
    const from = ends?.from ?? first?.from.name ?? '';
    const to = ends?.to ?? last?.to.name ?? '';
    const departure = ends?.departure ?? '';
    return {
      connection,
      summary: t('journeyEditor.unclassified.summary', { departure, from, arrival: ends?.arrival ?? '', to }),
      description: t('journeyEditor.unclassified.description', { from, to, departure }),
    };
  }),
);
</script>

<style scoped>
.journey-unclassified-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.journey-unclassified-item {
  display: grid;
  gap: 4px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.journey-unclassified-times {
  font-weight: 500;
}

.journey-unclassified-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
