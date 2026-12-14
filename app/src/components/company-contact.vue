<template>
  <address :class="['company-contact', { 'company-contact--inline': inline }]">
    <span v-if="inline">{{ lines.join(', ') }}</span>
    <template v-else>
      <span v-for="line in lines" :key="line" class="d-block">{{ line }}</span>
    </template>
    <span v-if="inline" aria-hidden="true">·</span>
    <a :href="`mailto:${COMPANY.email}`">{{ COMPANY.email }}</a>
  </address>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { COMPANY } from '../company';

/** `inline` puts the address and e-mail on one line (the footer); otherwise one item per line. */
defineProps<{ inline?: boolean }>();

const { locale } = useI18n();

/** Name, street, post code and town, and the country in the interface language. */
const lines = computed(() => [
  COMPANY.name,
  COMPANY.street,
  `${COMPANY.postcode} ${COMPANY.town}`,
  new Intl.DisplayNames([locale.value], { type: 'region' }).of(COMPANY.country) ?? COMPANY.country,
]);
</script>

<style scoped>
.company-contact {
  font-style: normal;
}

.company-contact--inline {
  display: flex;
  flex-wrap: wrap;
  column-gap: 0.5rem;
}

/* The link is a touch target of at least 24 CSS pixels (WCAG 2.5.8): line height plus 0.5rem. */
.company-contact a {
  display: inline-block;
  padding-block: 0.25rem;
}
</style>
