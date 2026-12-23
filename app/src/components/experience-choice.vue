<template>
  <v-radio-group v-model="model" :label="t('experience.label')" hide-details>
    <div v-for="experience in EXPERIENCES" :key="experience" class="experience-option mb-2">
      <v-radio
        :value="experience"
        :label="t(`experience.${experience}`)"
        :aria-describedby="descriptionId(experience)"
      />
      <p :id="descriptionId(experience)" class="text-body-medium text-medium-emphasis ml-10">
        {{ t(`experience.${experience}Description`) }}
      </p>
    </div>
  </v-radio-group>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';

import { EXPERIENCES, type Experience } from '../stores/preferences';

const model = defineModel<Experience | null>({ required: true });
const { t } = useI18n();
const idPrefix = useId();

function descriptionId(experience: Experience): string {
  return `${idPrefix}-${experience}-description`;
}
</script>

<style scoped>
.experience-option {
  padding: 0 0.6rem 0.6rem 0.2rem;
  border: 2px solid rgb(var(--v-theme-line));
  border-radius: 1rem;
}

.experience-option:has(:checked) {
  background: rgb(var(--v-theme-select));
  border-color: rgb(var(--v-theme-primary));
}

.experience-option:has([value='lively']:checked) {
  background: color-mix(in srgb, rgb(var(--v-theme-secondary)) 10%, rgb(var(--v-theme-surface)));
  border-color: rgb(var(--v-theme-secondary));
}
</style>
