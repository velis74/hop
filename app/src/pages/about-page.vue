<template>
  <v-container class="about-page">
    <h1 class="text-headline-large transit-heading mb-6">
      <span>{{ t('pages.about.title') }}</span>
      <transit-scene train />
    </h1>
    <p class="text-body-large mb-6">{{ t('about.summary') }}</p>

    <section aria-labelledby="about-contact-heading" class="mb-6">
      <h2 id="about-contact-heading" class="text-headline-small mb-4">{{ t('about.contactHeading') }}</h2>
      <p class="text-body-large mb-2">{{ t('about.operator', { company: COMPANY.name }) }}</p>
      <company-contact class="text-body-large" />
    </section>

    <section aria-labelledby="about-sources-heading">
      <h2 id="about-sources-heading" class="text-headline-small mb-4">{{ t('about.sourcesHeading') }}</h2>

      <h3 class="text-title-large mb-2">{{ t('about.timetablesHeading') }}</h3>
      <p class="text-body-large mb-4">{{ t('about.timetables') }}</p>
      <p class="text-body-large mb-4">{{ t('about.estimatedDelays') }}</p>
      <p class="text-body-large mb-4">{{ t('about.dataNotice') }}</p>
      <template v-for="country in countries" :key="country.code">
        <h4 class="text-body-large font-weight-bold mb-1">{{ country.name }}</h4>
        <ul class="about-sources text-body-large mb-4">
          <li v-for="source in country.sources" :key="source.name">
            <i18n-t keypath="about.source" tag="span" scope="global">
              <template #name>{{ source.name }}</template>
              <template #attribution>
                <template v-for="(item, index) in source.attribution" :key="item.text">
                  <template v-if="index > 0">{{ '; ' }}</template>
                  <a v-if="item.url" :href="item.url">{{ item.text }}</a>
                  <template v-else>{{ item.text }}</template>
                </template>
              </template>
              <template #licence>
                <a :href="source.licence.url">{{ source.licence.name }}</a>
              </template>
            </i18n-t>
          </li>
        </ul>
      </template>

      <h3 class="text-title-large mb-2">{{ t('about.mapHeading') }}</h3>
      <i18n-t keypath="about.mapData" tag="p" class="text-body-large mb-2" scope="global">
        <template #osm>© OpenStreetMap contributors</template>
        <template #odbl>
          <a href="https://www.openstreetmap.org/copyright">{{ t('about.odbl') }}</a>
        </template>
      </i18n-t>
      <i18n-t keypath="about.mapTiles" tag="p" class="text-body-large mb-6" scope="global">
        <template #openmaptiles>
          <a href="https://www.openmaptiles.org/">OpenMapTiles</a>
        </template>
        <template #openfreemap>
          <a href="https://openfreemap.org">OpenFreeMap</a>
        </template>
      </i18n-t>

      <h3 class="text-title-large mb-2">{{ t('about.appHeading') }}</h3>
      <i18n-t keypath="about.appLicence" tag="p" class="text-body-large" scope="global">
        <template #repository>
          <a href="https://github.com/velis74/hop">{{ t('about.repository') }}</a>
        </template>
      </i18n-t>
    </section>
  </v-container>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { I18nT, useI18n } from 'vue-i18n';

import { COMPANY } from '../company';
import CompanyContact from '../components/company-contact.vue';
import TransitScene from '../components/transit-scene.vue';
import sourceFile from '../data-sources.json';

interface DataSource {
  names: { name: string; real_time: boolean }[];
  attribution: { text: string; url?: string }[];
  licence: { name: string; url: string };
}

/** Timetable and real-time data sources, generated from `motis/feeds.json` by `scripts/motis_feeds.py docs`. */
const dataSources: { countries: { code: string; sources: DataSource[] }[] } = sourceFile;

const { t, locale } = useI18n();

/** The data sources by country, countries and real-time feeds named in the interface language; Europe-wide first. */
const countries = computed(() => {
  const regionNames = new Intl.DisplayNames([locale.value], { type: 'region' });
  const named = dataSources.countries.map((country) => ({
    code: country.code,
    name: country.code === 'EU' ? t('about.europeWide') : (regionNames.of(country.code) ?? country.code),
    sources: country.sources.map((source) => ({
      ...source,
      name: source.names
        .map((label) => (label.real_time ? t('about.realTime', { name: label.name }) : label.name))
        .join(', '),
    })),
  }));
  const collator = new Intl.Collator(locale.value);
  return named.sort((a, b) => Number(b.code === 'EU') - Number(a.code === 'EU') || collator.compare(a.name, b.name));
});
</script>

<style scoped>
.about-sources {
  padding-inline-start: 1.25rem;
}
</style>
