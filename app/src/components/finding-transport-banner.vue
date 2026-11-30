<template>
  <section v-if="finding" :aria-label="t('journeySave.findingTransport.region')" class="finding-transport">
    <v-icon icon="mdi-map-marker-path" aria-hidden="true" class="finding-transport-icon" />
    <p class="finding-transport-text">
      {{
        t('journeySave.findingTransport.text', {
          journey: finding.journey.name,
          from: finding.fromStay.name,
          to: finding.toStay.name,
        })
      }}
    </p>
    <v-btn variant="outlined" prepend-icon="mdi-arrow-left" class="finding-transport-back" @click="back">
      {{ t('journeySave.findingTransport.back') }}
    </v-btn>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { useFindingTransport } from '../composables/finding-transport';
import { openJourneyPage } from '../journeys/page-handoff';

/** The banner "Finding transport" of the start page while the planner finds transport for a section (D item 46). */
const { t } = useI18n();
const router = useRouter();
const finding = useFindingTransport();

function back(): void {
  const context = finding.value;
  if (!context) return;
  void openJourneyPage(router, context.journey.id, { focusSectionId: context.section.id });
}
</script>

<style scoped>
.finding-transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 12px 16px;
  border: 1px solid rgb(var(--v-theme-primary));
  border-radius: 4px;
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 8%, transparent);
}

.finding-transport-text {
  flex: 1 1 16em;
  margin: 0;
  font-size: 1.125rem;
}
</style>
