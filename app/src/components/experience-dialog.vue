<template>
  <v-dialog :model-value="open" persistent max-width="520" aria-labelledby="experience-dialog-title">
    <v-card ref="card" @keydown.tab="trapTab">
      <div class="welcome-sky"><transit-scene train /></div>
      <v-card-title id="experience-dialog-title" tag="h2" class="text-headline-small text-wrap">
        {{ t('experience.dialogTitle') }}
      </v-card-title>
      <v-card-text>
        <p class="mb-4">{{ t('experience.dialogIntro') }}</p>
        <experience-choice v-model="choice" />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn color="primary" variant="flat" :disabled="!choice" @click="confirm">
          {{ t('experience.continue') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { type ComponentPublicInstance, computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { keepFocusInside } from '../composables/dialog-focus';
import { type Experience, usePreferencesStore } from '../stores/preferences';

import ExperienceChoice from './experience-choice.vue';
import TransitScene from './transit-scene.vue';

const { t } = useI18n();
const preferences = usePreferencesStore();

const open = computed(() => preferences.experience === null);
const choice = ref<Experience | null>(null);

const card = ref<ComponentPublicInstance | null>(null);

/**
 * Wraps Tab and Shift+Tab at the dialog's first and last tab stop. Vuetify's focus trap counts every radio, so focus
 * can leave the dialog from a radio group.
 */
function trapTab(event: KeyboardEvent) {
  const root = card.value?.$el as HTMLElement | undefined;
  if (root) keepFocusInside(event, root);
}

function confirm() {
  if (choice.value) preferences.setExperience(choice.value);
}
</script>
