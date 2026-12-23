<template>
  <section ref="root" :aria-labelledby="headingId" class="route-card">
    <div class="route-card-header">
      <div class="route-card-title">
        <h3 :id="headingId" tabindex="-1" class="text-title-large">
          {{ t('routes.cardHeading', { from: from.name, to: to.name }) }}
        </h3>
        <p v-if="!hasDefaultName(route)" class="route-card-name text-body-medium text-medium-emphasis">
          {{ route.name }}
        </p>
      </div>
      <v-btn
        variant="outlined"
        size="small"
        prepend-icon="mdi-swap-horizontal"
        :disabled="routes.readOnly"
        class="route-card-swap"
        @click="swap"
      >
        {{ t('routes.swap') }}
      </v-btn>
    </div>

    <stale-notice :updated-at="updatedAt" :now="scheduler.now.value" :live="false" />

    <!-- role="none": the cards have no live region of their own (the stale notice neither) -->
    <v-alert
      v-if="loadError && !connections"
      type="warning"
      variant="tonal"
      density="compact"
      role="none"
      class="my-2 route-card-error"
    >
      {{ t('routes.connectionsUnavailable') }}
    </v-alert>
    <p v-else-if="!connections" class="my-2">{{ t('routes.connectionsLoading') }}</p>
    <p v-else-if="!connections.length" class="my-2">{{ t('routes.connectionsEmpty') }}</p>
    <ul v-else role="list" class="route-card-connections" :aria-label="t('routes.connectionsLabel')">
      <li v-for="(connection, position) in connections" :key="connection.itinerary.id" class="route-connection-item">
        <span v-if="position === 0 && departureCountdown" class="route-countdown">
          <span aria-hidden="true">{{ departureCountdown.short }}</span>
          <span class="visually-hidden">{{ departureCountdown.label }}</span>
        </span>
        <v-btn
          variant="text"
          height="auto"
          class="route-connection"
          :aria-label="connection.parts.map((part) => part.text).join(', ')"
          @click="openDetails(connection.itinerary)"
        >
          <!-- The spaces between the parts keep their words apart in the button's text (WCAG 2.5.3). -->
          <span class="route-connection-content">
            <template v-for="(part, index) in connection.parts" :key="index">
              <span :class="part.cssClass">{{ part.text }}</span>
              {{ ' ' }}
            </template>
          </span>
        </v-btn>
        <reminder-bell
          v-if="connection.reminderRide && (position === 0 || hasReminder(connection.reminderRide))"
          :ride="connection.reminderRide"
          :ride-name="connection.rideName"
        />
      </li>
    </ul>

    <slot name="missed" :stop="from" :route="route" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { type Itinerary, journeys as fetchJourneys, type Leg } from '../api/hop-api';
import { journeyLocation } from '../composables/detail-locations';
import { MAX_CARD_CONNECTIONS } from '../composables/route-cards';
import { knownZone, toZonedIso } from '../composables/time-zone';
import { REFRESH_INTERVAL_MS, useRefreshScheduler } from '../composables/use-refresh-scheduler';
import type { ReminderRide } from '../composables/use-reminder-text';
import { useRideText } from '../composables/use-ride-text';
import { arrivalZone, departureZone, useTimeFormat } from '../composables/use-time-format';
import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { usePreferencesStore } from '../stores/preferences';
import { routeReminderInput, useRemindersStore } from '../stores/reminders';
import { hasDefaultName, type SavedRoute, useRoutesStore } from '../stores/routes';
import { useTripDetailsStore } from '../stores/trip-details';

import ReminderBell from './reminder-bell.vue';
import StaleNotice from './stale-notice.vue';

/**
 * `reversed`: the card runs from the route's `to` stop. `storedSwap`: "Swap direction" stores the route in the other
 * direction; otherwise the swap lasts while the card is shown.
 */
const props = defineProps<{ route: SavedRoute; reversed: boolean; storedSwap: boolean }>();
/** `announce` carries a text for the polite live region of the cards. */
const emit = defineEmits<{ announce: [text: string] }>();

interface Part {
  text: string;
  cssClass?: string | Record<string, boolean>;
}

interface Connection {
  itinerary: Itinerary;
  parts: Part[];
  /** The first ride, for its "Get moving" bell; null without a ride with a trip. */
  reminderRide: ReminderRide | null;
  rideName: string;
}

const { t, locale } = useI18n();
const { platformText, departureCountdown: formatCountdown } = useRideText();
const formatTime = useTimeFormat();
const router = useRouter();
const routes = useRoutesStore();
const preferences = usePreferencesStore();
const details = useTripDetailsStore();
const reminders = useRemindersStore();
const headingId = `${useId()}-heading`;
const root = ref<HTMLElement | null>(null);

const swapped = ref(false);
const direction = computed(() => props.reversed !== swapped.value);
const from = computed(() => (direction.value ? props.route.to : props.route.from));
const to = computed(() => (direction.value ? props.route.from : props.route.to));

const itineraries = ref<Itinerary[] | null>(null);
const loadError = ref(false);
const updatedAt = ref<number | null>(null);
/** Whether the card is within the viewport; without IntersectionObserver it counts as always in view. */
const inView = ref(typeof IntersectionObserver === 'undefined');
/** When the last request of the card was sent, in ms since the epoch. */
let requestedAt: number | null = null;
let sequence = 0;
/** The connection whose delay is announced and its delay at the previous load. */
let tracked: { key: string; delay: number | null } | null = null;

const queryKey = computed(() => `${from.value.id}|${to.value.id}`);

function departureInstant(itinerary: Itinerary): number {
  return new Date(itinerary.expected_departure ?? itinerary.scheduled_departure).getTime();
}

function firstRide(itinerary: Itinerary): Leg | undefined {
  return itinerary.legs.find((leg) => leg.mode !== 'walk');
}

async function load(): Promise<void> {
  if (!inView.value) return;
  const current = ++sequence;
  const key = queryKey.value;
  const now = Date.now();
  requestedAt = now;
  try {
    const answer = await fetchJourneys({
      fromStopId: from.value.id,
      toStopId: to.value.id,
      time: toZonedIso(new Date(now), knownZone(from.value.time_zone)),
    });
    if (current !== sequence || key !== queryKey.value) return;
    const future = answer.itineraries
      .filter((itinerary) => departureInstant(itinerary) >= now)
      .sort((a, b) => departureInstant(a) - departureInstant(b));
    announceDelay(future);
    itineraries.value = future.slice(0, MAX_CARD_CONNECTIONS);
    loadError.value = false;
    updatedAt.value = scheduler.now.value;
    details.refreshItinerary(answer.itineraries);
  } catch {
    if (current === sequence) loadError.value = true;
  }
}

const scheduler = useRefreshScheduler(load);

const departureCountdown = computed(() => {
  const first = itineraries.value?.[0];
  if (!first || loadError.value || preferences.effectiveExperience !== 'lively') return null;
  return formatCountdown(departureInstant(first), scheduler.now.value);
});

/** The first ride's trip and scheduled departure from its stop; a leading walk moves with the ride's delay. */
function connectionKey(itinerary: Itinerary): string {
  const ride = firstRide(itinerary);
  return ride ? `${ride.trip_id ?? ''}|${ride.from.scheduled}` : `|${itinerary.scheduled_departure}`;
}

/**
 * Announces a changed departure delay of the tracked connection: the first one when tracking starts, kept while it is
 * in the answer, also when it is not among the cards' connections. A connection that becomes first is tracked without
 * an announcement.
 */
function announceDelay(future: Itinerary[]): void {
  const listed = tracked && future.find((itinerary) => connectionKey(itinerary) === tracked?.key);
  const connection = listed || future[0];
  if (!connection) {
    tracked = null;
    return;
  }
  const delay = firstRide(connection)?.delay_minutes ?? null;
  const before = listed ? tracked?.delay : undefined;
  // An unknown delay keeps the last known one.
  tracked = { key: connectionKey(connection), delay: delay ?? before ?? null };
  if (!listed || before === delay || delay === null) return;
  const params = { from: from.value.name, to: to.value.name, time: rideDepartureText(connection) };
  if (delay === 0) emit('announce', t('routes.announceOnTime', params));
  else if (delay < 0) emit('announce', t('routes.announceEarly', { ...params, minutes: -delay }));
  else emit('announce', t('routes.announceDelay', { ...params, delay: delayText(delay) }));
}

watch(
  queryKey,
  () => {
    sequence += 1;
    itineraries.value = null;
    loadError.value = false;
    updatedAt.value = null;
    tracked = null;
    requestedAt = null;
    scheduler.loadNow();
  },
  { immediate: true },
);

let observer: IntersectionObserver | null = null;

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined' || !root.value) return;
  observer = new IntersectionObserver((entries) => {
    const visible = entries.some((entry) => entry.isIntersecting);
    inView.value = visible;
    if (visible && (requestedAt === null || Date.now() - requestedAt >= REFRESH_INTERVAL_MS)) scheduler.loadNow();
  });
  observer.observe(root.value);
});

onBeforeUnmount(() => observer?.disconnect());

function swap(): void {
  if (routes.readOnly) return;
  if (props.storedSwap) routes.reverse(props.route.id);
  else swapped.value = !swapped.value;
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(zone: string | undefined): Intl.DateTimeFormat {
  const tag = LOCALE_TAGS[locale.value as SupportedLocale];
  const key = `${tag}|${zone ?? ''}`;
  let found = dateFormatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
    dateFormatters.set(key, found);
  }
  return found;
}

/** The calendar day of `instant` in `zone` (else the device's zone), as `YYYY-MM-DD`. */
function dayOf(instant: Date, zone: string | undefined): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(
    instant,
  );
}

/** A time, preceded by its date when its day differs from `referenceDay`. */
function timeWithDate(value: string, zone: string | undefined, referenceDay: string): string {
  const instant = new Date(value);
  const time = formatTime(value, zone);
  return dayOf(instant, zone) === referenceDay ? time : `${dateFormatter(zone).format(instant)} ${time}`;
}

function departureText(itinerary: Itinerary): string {
  const zone = knownZone(departureZone(itinerary));
  return timeWithDate(itinerary.scheduled_departure, zone, dayOf(new Date(), zone));
}

/** The scheduled departure of the first ride from its stop, else of the itinerary. */
function rideDepartureText(itinerary: Itinerary): string {
  const ride = firstRide(itinerary);
  if (!ride) return departureText(itinerary);
  const zone = knownZone(ride.from.time_zone);
  return timeWithDate(ride.from.scheduled, zone, dayOf(new Date(), zone));
}

function arrivalText(itinerary: Itinerary): string {
  const departureDay = dayOf(new Date(itinerary.scheduled_departure), knownZone(departureZone(itinerary)));
  return timeWithDate(itinerary.scheduled_arrival, knownZone(arrivalZone(itinerary)), departureDay);
}

function delayText(minutes: number): string {
  if (minutes > 0) return t('departures.delay', { minutes });
  if (minutes < 0) return t('departures.early', { minutes: -minutes });
  return t('departures.onTime');
}

function parts(itinerary: Itinerary): Part[] {
  const list: Part[] = [
    {
      text: t('journey.times', { departure: departureText(itinerary), arrival: arrivalText(itinerary) }),
      cssClass: 'route-connection-times',
    },
    { text: t('journey.transfers', { count: itinerary.transfers }, itinerary.transfers) },
  ];
  const ride = firstRide(itinerary);
  if (ride?.delay_minutes !== null && ride?.delay_minutes !== undefined) {
    list.push({
      text: delayText(ride.delay_minutes),
      cssClass: { 'route-connection-delay': true, 'text-error font-weight-bold': ride.delay_minutes > 0 },
    });
  }
  if (ride?.from.platform) list.push({ text: platformText(ride.mode, ride.from.platform) });
  for (const leg of itinerary.legs) {
    if (leg.mode === 'walk') continue;
    list.push({ text: rideName(leg), cssClass: 'route-connection-ride' });
    if (preferences.isFavouriteOperator(leg.operator?.id)) {
      list.push({ text: t('operators.favourite'), cssClass: 'favourite-tag' });
    }
  }
  return list;
}

function rideName(ride: Leg): string {
  return [t(`departures.modes.${ride.mode}`), ride.line].filter(Boolean).join(' ');
}

/** The first ride of `itinerary` as the ride of a route reminder. */
function reminderRide(itinerary: Itinerary): ReminderRide | null {
  const ride = firstRide(itinerary);
  return ride?.trip_id ? routeReminderInput(props.route.id, ride, reminders.defaults) : null;
}

function hasReminder(ride: ReminderRide): boolean {
  return Boolean(reminders.forRoute(props.route.id, ride.tripId, ride.scheduledDeparture));
}

const connections = computed<Connection[] | null>(
  () =>
    itineraries.value?.map((itinerary) => {
      const ride = firstRide(itinerary);
      return {
        itinerary,
        parts: parts(itinerary),
        reminderRide: reminderRide(itinerary),
        rideName: ride ? rideName(ride) : '',
      };
    }) ?? null,
);

function openDetails(itinerary: Itinerary): void {
  details.openItinerary(itinerary);
  void router.push(journeyLocation(router.currentRoute.value, { id: itinerary.id }));
}
</script>

<style scoped>
.route-card {
  padding: 12px 16px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
}

.route-card-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.route-card-title {
  min-width: 0;
}

.route-card-connections {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
}

.route-connection-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 8px;
}

.route-connection {
  flex: 1 1 16rem;
  justify-content: flex-start;
  padding-block: 8px;
  text-align: start;
  letter-spacing: normal;
}

.route-connection :deep(.v-btn__content) {
  white-space: normal;
  width: 100%;
  justify-content: flex-start;
}

.route-connection-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  font-weight: 400;
}

.route-connection-times {
  font-variant-numeric: tabular-nums;
  font-size: 1.125rem;
  font-weight: 600;
}

.favourite-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border: 1px solid rgb(var(--v-theme-primary));
  border-radius: 12px;
  background: color-mix(in srgb, rgb(var(--v-theme-primary)) 12%, transparent);
  color: rgb(var(--v-theme-on-surface));
  font-weight: 500;
}

.route-card-title,
.route-connection-content {
  overflow-wrap: anywhere;
}

.experience-lively .route-card {
  background: rgb(var(--v-theme-surface));
  border-color: rgb(var(--v-theme-line));
  border-radius: 20px;
  box-shadow: 0 4px 0 rgba(var(--v-theme-secondary), 0.12);
}

.experience-lively .route-card-header {
  padding-bottom: 10px;
  border-bottom: 2px dashed rgb(var(--v-theme-line));
}

.experience-lively .route-card-swap {
  color: rgb(var(--v-theme-secondary));
  border-radius: 24px;
}

.experience-lively .route-connection-item:first-child {
  background: rgb(var(--v-theme-select));
  border-radius: 14px;
}

.route-countdown {
  padding: 6px 12px;
  color: rgb(var(--v-theme-primary));
  font-size: clamp(1.75rem, 5vw, 2.5rem);
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.04em;
  line-height: 1.15;
  overflow-wrap: anywhere;
}

.experience-lively .route-connection-times {
  font-weight: 800;
}

.experience-lively .route-connection-ride {
  padding: 1px 9px;
  border-radius: 8px;
  color: rgb(var(--v-theme-on-secondary));
  background: rgb(var(--v-theme-secondary));
  font-weight: 700;
}

.experience-lively .favourite-tag {
  background: #ffe478;
  color: #382805;
  border-color: transparent;
}

@media (prefers-reduced-motion: no-preference) {
  .experience-lively .route-card-swap:is(:hover, :focus-visible) :deep(.v-icon) {
    animation: swap-directions 420ms ease-out;
  }

  @keyframes swap-directions {
    to {
      transform: rotate(180deg);
    }
  }
}
</style>
