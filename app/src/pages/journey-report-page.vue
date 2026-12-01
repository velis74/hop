<template>
  <v-container class="journey-report-page">
    <template v-if="!journey">
      <h1 tabindex="-1" class="text-headline-large mb-4">{{ t('journeyReport.notFoundTitle') }}</h1>
      <p class="mb-4">{{ t('journeyReport.notFound') }}</p>
      <router-link :to="{ name: 'journeys' }">{{ t('journeyReport.myJourneys') }}</router-link>
    </template>

    <template v-else>
      <h1 tabindex="-1" class="text-headline-large mb-2 journey-report-heading">
        {{ t('journeyReport.title', { name: journey.name }) }}
      </h1>
      <p class="mb-4">
        <router-link :to="{ name: 'myJourney', params: { journeyId: journey.id } }" data-report-back>
          {{ t('journeyReport.back') }}
        </router-link>
      </p>

      <div class="journey-report-export mb-6">
        <v-btn
          variant="outlined"
          :prepend-icon="native ? 'mdi-share-variant' : 'mdi-download-outline'"
          :disabled="!fileName"
          :loading="sharing"
          :aria-describedby="fileName ? undefined : noRidesId"
          data-report-export
          @click="exportCsv"
        >
          {{ native ? t('journeyReport.shareCsv') : t('journeyReport.exportCsv') }}
        </v-btn>
        <span v-if="!fileName" :id="noRidesId" class="text-body-medium text-medium-emphasis">
          {{ t('journeyReport.noRides') }}
        </span>
        <span v-if="shareFailed" role="alert" class="text-body-medium text-error" data-report-share-failed>
          {{ t('journeyReport.shareFailed') }}
        </span>
      </div>

      <div class="journey-report-scroll mb-8" tabindex="0" role="region" :aria-labelledby="summaryCaptionId">
        <table class="journey-report-table" data-report-summary>
          <caption :id="summaryCaptionId" class="text-title-large">{{ t('journeyReport.summary.caption') }}</caption>
          <thead>
            <tr>
              <td />
              <th scope="col">{{ t('journeyReport.summary.plan') }}</th>
              <th scope="col">{{ t('journeyReport.summary.realisation') }}</th>
              <th scope="col">{{ t('journeyReport.summary.difference') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in summaryRows" :key="row.key" :data-report-row="row.key">
              <th scope="row">{{ row.label }}</th>
              <td>{{ row.plan }}</td>
              <td>{{ row.realisation }}</td>
              <td>{{ row.difference }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="rideRows.length"
        class="journey-report-scroll"
        tabindex="0"
        role="region"
        :aria-labelledby="ridesCaptionId"
      >
        <table class="journey-report-table" data-report-rides>
          <caption :id="ridesCaptionId" class="text-title-large">{{ t('journeyReport.rides.caption') }}</caption>
          <thead>
            <tr>
              <th v-for="column in RIDE_COLUMNS" :key="column" scope="col">
                {{ t(`journeyReport.rides.${column}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rideRows" :key="row.key">
              <td>{{ row.section }}</td>
              <td>{{ row.route }}</td>
              <th scope="row">{{ row.ride }}</th>
              <td>{{ row.from }}</td>
              <td>{{ row.to }}</td>
              <td>{{ row.plannedDeparture }}</td>
              <td>{{ row.actualDeparture }}</td>
              <td>{{ row.delay }}</td>
              <td>{{ row.plannedPrice }}</td>
              <td>{{ row.pricePaid }}</td>
              <td>{{ row.used }}</td>
              <td>{{ row.paid }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="text-body-large">{{ t('journeyReport.noRides') }}</p>
    </template>
  </v-container>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useRoute } from 'vue-router';

import { usePageTitle } from '../composables/page-title';
import { legStopZone, useJourneyText } from '../composables/use-journey-text';
import { exportFileName, exportRides, journeyCsv } from '../journeys/csv';
import { routeSections, routeStays } from '../journeys/model';
import { reportSummary, type ReportSum } from '../journeys/report';
import type { Journey } from '../journeys/types';
import { isNative } from '../native/platform';
import { shareTextFile } from '../native/share';
import { alternativeDisplayName, useJourneysStore } from '../stores/journeys';

const RIDE_COLUMNS = [
  'section',
  'route',
  'ride',
  'from',
  'to',
  'plannedDeparture',
  'actualDeparture',
  'delay',
  'plannedPrice',
  'pricePaid',
  'used',
  'paid',
] as const;

const MINUS = '−';

const { t, tag, time, rideName, sectionName } = useJourneyText();
const route = useRoute();
const store = useJourneysStore();
const summaryCaptionId = `${useId()}-summary`;
const ridesCaptionId = `${useId()}-rides`;
const noRidesId = `${useId()}-no-rides`;
const native = isNative();
const sharing = ref(false);
const shareFailed = ref(false);

const journey = computed<Journey | null>(() => store.journeyById(String(route.params.journeyId ?? '')));

usePageTitle(() =>
  journey.value ? t('journeyReport.title', { name: journey.value.name }) : t('journeyReport.notFoundTitle'),
);

const fileName = computed(() => (journey.value ? exportFileName(journey.value) : null));

function sign(value: number): string {
  if (value > 0) return '+';
  return value < 0 ? MINUS : '';
}

function duration(minutes: number): string {
  if (minutes < 60) return t('journey.minutes', { minutes });
  return t('journey.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

function money(cents: number): string {
  const currency = journey.value?.currency ?? 'EUR';
  try {
    return new Intl.NumberFormat(tag(), { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function moneyAmount(price: string | null): string {
  return price === null ? '' : money(Math.round(Number(price) * 100));
}

function partial(text: string, value: ReportSum): string {
  return value.covered < value.total
    ? t('journeyReport.partial', { value: text, covered: value.covered, total: value.total }, value.total)
    : text;
}

function sumText(value: ReportSum, format: (amount: number) => string): string {
  return value.value === null ? t('journeyReport.unknown') : partial(format(value.value), value);
}

function minutesDifference(plan: number | null, realisation: number | null): string {
  if (plan === null || realisation === null) return t('journeyReport.unknown');
  const difference = realisation - plan;
  return t('journeyReport.minutesDifference', { sign: sign(difference), minutes: Math.abs(difference) });
}

interface SummaryRow {
  key: string;
  label: string;
  plan: string;
  realisation: string;
  difference: string;
}

const summaryRows = computed<SummaryRow[]>(() => {
  if (!journey.value) return [];
  const summary = reportSummary(journey.value);
  const unknown = t('journeyReport.unknown');
  const rideDifference = summary.rides.realisation - summary.rides.plan;
  const travel = summary.travelTime;
  const board = summary.timeOnBoard;
  const price = summary.price;
  const priceDelta =
    price.plan.value === null || price.realisation.value === null ? null : price.realisation.value - price.plan.value;
  const priceDifference = priceDelta === null ? unknown : `${sign(priceDelta)}${money(Math.abs(priceDelta))}`;
  return [
    {
      key: 'rides',
      label: t('journeyReport.summary.rides'),
      plan: String(summary.rides.plan),
      realisation: String(summary.rides.realisation),
      difference: t(
        'journeyReport.rideDifference',
        { sign: sign(rideDifference), count: Math.abs(rideDifference) },
        Math.abs(rideDifference),
      ),
    },
    {
      key: 'ridesNotUsed',
      label: t('journeyReport.summary.ridesNotUsed'),
      plan: '',
      realisation: String(summary.ridesNotUsed),
      difference: '',
    },
    {
      key: 'ridesCancelled',
      label: t('journeyReport.summary.ridesCancelled'),
      plan: '',
      realisation: String(summary.ridesCancelled),
      difference: '',
    },
    {
      key: 'travelTime',
      label: t('journeyReport.summary.travelTime'),
      plan: travel.plan === null ? unknown : duration(travel.plan),
      realisation: travel.realisation === null ? unknown : duration(travel.realisation),
      difference: minutesDifference(travel.plan, travel.realisation),
    },
    {
      key: 'timeOnBoard',
      label: t('journeyReport.summary.timeOnBoard'),
      plan: sumText(board.plan, duration),
      realisation: sumText(board.realisation, duration),
      difference: minutesDifference(board.plan.value, board.realisation.value),
    },
    {
      key: 'price',
      label: t('journeyReport.summary.price'),
      plan: sumText(price.plan, money),
      realisation: sumText(price.realisation, money),
      difference: priceDifference,
    },
  ];
});

const rideRows = computed(() => {
  const current = journey.value;
  if (!current) return [];
  return exportRides(current).map(({ route: routeRef, alternative, location }) => {
    const ride = location.ride;
    const stays = routeStays(current, routeRef);
    const sections = routeSections(current, routeRef);
    const index = sections.findIndex((section) => section.id === location.sectionId);
    const from = stays[index];
    const to = stays[index + 1];
    const zone = legStopZone(ride.from);
    const planned = ride.plan.departure;
    const actual = ride.realisation.departure;
    const delay = planned && actual ? Math.round((Date.parse(actual) - Date.parse(planned)) / 60000) : null;
    return {
      key: `${location.sectionId}-${ride.id}`,
      section: from && to ? sectionName(from, to) : '',
      route: alternative ? alternativeDisplayName(current, alternative) : t('journeyReport.main'),
      ride: rideName(ride),
      from: ride.from.name,
      to: ride.to.name,
      plannedDeparture: planned ? time(planned, zone) : t('journeyReport.unknown'),
      actualDeparture: actual ? time(actual, zone) : t('journeyReport.unknown'),
      delay:
        delay === null
          ? t('journeyReport.unknown')
          : t('journeyReport.minutesDifference', { sign: sign(delay), minutes: Math.abs(delay) }),
      plannedPrice: moneyAmount(ride.plan.price) || t('journeyReport.unknown'),
      pricePaid: moneyAmount(ride.realisation.pricePaid) || t('journeyReport.unknown'),
      used: ride.realisation.used ? t('journeyReport.yes') : t('journeyReport.no'),
      paid: ride.realisation.paid ? t('journeyReport.yes') : t('journeyReport.no'),
    };
  });
});

/** Downloads the journey's CSV file (H items 91–93); in the native app opens the share sheet with it. */
function exportCsv(): void {
  const current = journey.value;
  const name = fileName.value;
  if (!current || !name) return;
  const text = journeyCsv(current, (alternative) => alternativeDisplayName(current, alternative));
  if (native) {
    void shareCsv(name, text);
    return;
  }
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Shares the CSV file through the system share sheet; a dismissed sheet shows nothing. */
async function shareCsv(name: string, text: string): Promise<void> {
  if (sharing.value) return;
  sharing.value = true;
  shareFailed.value = false;
  try {
    await shareTextFile({ fileName: name, text });
  } catch {
    shareFailed.value = true;
  } finally {
    sharing.value = false;
  }
}
</script>

<style scoped>
.journey-report-page {
  max-width: 1200px;
}

.journey-report-export {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.journey-report-scroll {
  overflow-x: auto;
  max-width: 100%;
}

.journey-report-scroll:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.journey-report-table {
  border-collapse: collapse;
  min-width: 100%;
}

.journey-report-table caption {
  text-align: start;
  padding-bottom: 8px;
}

.journey-report-table th,
.journey-report-table td {
  padding: 8px 12px;
  text-align: start;
  vertical-align: top;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.journey-report-table thead th {
  font-weight: 600;
}

.journey-report-table tbody th {
  font-weight: 500;
}
</style>
