<template>
  <section class="journey-alternatives" :aria-labelledby="headingId">
    <h2 :id="headingId" tabindex="-1" class="text-title-large mb-2" data-alternatives-heading>
      {{ t('journeyEditor.alternatives.title') }}
    </h2>
    <p v-if="!entries.length">{{ t('journeyEditor.alternatives.empty') }}</p>
    <div
      v-for="entry in entries"
      :key="entry.alternative.id"
      role="group"
      :aria-label="entry.name"
      class="journey-alternative"
    >
      <h3 :id="editorIds.alternativeHeading(entry.alternative.id)" tabindex="-1" class="journey-alternative-heading">
        {{ entry.name }}
      </h3>
      <p class="text-body-medium">
        {{ t('journeyEditor.alternatives.leaves', { from: entry.from.name, to: entry.to.name }) }}
      </p>
      <ol role="list" class="journey-alternative-route" :aria-label="entry.name">
        <template v-for="(section, index) in entry.alternative.sections" :key="section.id">
          <li>
            <journey-section-item
              :section="section"
              :from="entry.stays[index]"
              :to="entry.stays[index + 1]"
              :number="null"
              :heading-level="5"
              :alternative-name="entry.name"
            />
          </li>
          <li v-if="index < entry.alternative.stays.length">
            <journey-stay-item
              :stay="entry.alternative.stays[index]"
              :number="null"
              :first="false"
              :last="false"
              :heading-level="4"
              :alternative-name="entry.name"
            />
          </li>
        </template>
      </ol>
      <div class="journey-alternative-actions">
        <v-btn
          variant="outlined"
          prepend-icon="mdi-check"
          :aria-label="t('journeyEditor.alternatives.applyLabel', { name: entry.name })"
          :disabled="editor.readOnly.value"
          :data-alternative-apply="entry.alternative.id"
          @click="editor.applyAlternative(entry.alternative.id)"
        >
          {{ t('journeyEditor.alternatives.apply') }}
        </v-btn>
        <v-btn
          variant="outlined"
          color="error"
          prepend-icon="mdi-delete-outline"
          :aria-label="t('journeyEditor.alternatives.removeLabel', { name: entry.name })"
          :disabled="editor.readOnly.value"
          :data-alternative-remove="entry.alternative.id"
          @click="editor.removeAlternative(entry.alternative.id)"
        >
          {{ t('journeyEditor.alternatives.remove') }}
        </v-btn>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { routeStays } from '../journeys/model';

import { editorIds, useJourneyEditor } from './journey-editor-context';
import JourneySectionItem from './journey-section-item.vue';
import JourneyStayItem from './journey-stay-item.vue';

const { t } = useI18n();
const editor = useJourneyEditor();
const headingId = `${useId()}-alternatives`;

/** Each alternative with its name and its route's stays (`from`, own stays, `to`). */
const entries = computed(() => {
  const journey = editor.journey.value;
  return journey.alternatives.flatMap((alternative) => {
    const stays = routeStays(journey, { kind: 'alternative', alternativeId: alternative.id });
    if (stays.length < 2) return [];
    return [
      {
        alternative,
        name: editor.alternativeName(alternative.id),
        stays,
        from: stays[0],
        to: stays[stays.length - 1],
      },
    ];
  });
});
</script>

<style scoped>
.journey-alternative {
  display: grid;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.journey-alternative-heading {
  font-size: 1.125rem;
  font-weight: 500;
}

.journey-alternative-route {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 12px;
}

.journey-alternative-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
