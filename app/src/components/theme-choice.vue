<template>
  <v-radio-group v-model="model" :label="t('theme.label')" hide-details>
    <v-radio v-for="choice in THEME_CHOICES" :key="choice" :value="choice" class="theme-choice">
      <template #label>
        <v-icon :icon="THEME_ICONS[choice]" class="mr-2" aria-hidden="true" />
        {{ t(`theme.${choice}`) }}
      </template>
    </v-radio>
  </v-radio-group>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import { THEME_CHOICES, THEME_ICONS, type ThemeChoice } from '../theme';

const model = defineModel<ThemeChoice>({ required: true });
const { t } = useI18n();
</script>
