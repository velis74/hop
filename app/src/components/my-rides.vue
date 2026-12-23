<template>
  <div class="my-rides">
    <section v-if="entries.length" :aria-labelledby="headingId">
      <h2 :id="headingId" ref="heading" tabindex="-1" class="text-headline-small mb-2">{{ t('myRides.heading') }}</h2>
      <ul role="list" class="my-rides-list">
        <li v-for="entry in entries" :key="entry.ride.id" class="my-ride" :class="{ 'by-rail': entry.byRail }">
          <router-link :to="entry.location" class="my-ride-name">{{ entry.name }}</router-link>
          <span class="journey-lines">
            <template v-for="(part, index) in entry.ride.parts" :key="index">
              <span v-if="index" aria-hidden="true">→</span>
              <span class="journey-line-badge" :class="`mode-${part.mode}`">
                <v-icon :icon="MODE_ICONS[part.mode]" size="x-small" aria-hidden="true" />
                <span class="visually-hidden">{{ t(`departures.modes.${part.mode}`) }}</span>
                {{ part.line }}
              </span>
            </template>
          </span>
          <span class="my-ride-times">{{ entry.times }}</span>
          <span v-if="entry.next" class="text-body-medium">{{ entry.next }}</span>
          <strong v-if="entry.cancelled" class="my-ride-cancelled">{{ t('ride.cancelled') }}</strong>
          <span v-else-if="entry.facts.length" class="my-ride-facts text-body-medium">
            <span v-for="fact in entry.facts" :key="fact">{{ fact }}</span>
          </span>
          <span v-if="entry.notInTimetable" class="text-body-medium">
            {{ t('journeyEditor.ride.notInTimetable') }}
          </span>
          <span class="my-ride-actions">
            <df-checkbox
              class="my-ride-ticket"
              :model-value="entry.ride.hasTicket"
              :label="t('myRides.hasTicket')"
              :disabled="store.readOnly"
              @update:model-value="store.setTicket(entry.ride.id, $event === true)"
            />
            <v-btn
              variant="outlined"
              size="small"
              prepend-icon="mdi-close"
              :aria-label="t('myRides.removeLabel', { name: entry.name })"
              :disabled="store.readOnly"
              class="my-ride-remove"
              @click="remove(entry.ride.id)"
            >
              {{ t('myRides.remove') }}
            </v-btn>
          </span>
        </li>
      </ul>
    </section>
    <p role="status" class="visually-hidden">{{ message }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import { type RideStatus, tripStatus } from '../api/hop-api';
import { announcedDelay, relookupRide } from '../composables/active-journey';
import { rideLocation } from '../composables/detail-locations';
import { calendarDay, useJourneyText } from '../composables/use-journey-text';
import { useRefreshScheduler } from '../composables/use-refresh-scheduler';
import { MODE_ICONS, useRideText } from '../composables/use-ride-text';
import { useTimeFormat } from '../composables/use-time-format';
import { usableZone } from '../journeys/model';
import { isListed, type MyRide, type MyRidePart, type MyRideStop, useMyRidesStore } from '../stores/my-rides';

/** `left`: the last ride was removed, so the heading the focus moves to is gone. */
const emit = defineEmits<{ left: [] }>();

const HOUR_MS = 60 * 60 * 1000;
/** Rides are followed from this long before their departure. */
const FOLLOWED_BEFORE_MS = 24 * HOUR_MS;
/** The countdown shows from this long before the departure. */
const COUNTDOWN_BEFORE_MS = 2 * HOUR_MS;

const { t } = useI18n();
const { time } = useJourneyText();
const formatTime = useTimeFormat();
const { delayText, departureCountdown, platformText, rideName } = useRideText();
const route = useRoute();
const store = useMyRidesStore();
const headingId = `${useId()}-heading`;
const heading = ref<HTMLElement | null>(null);
const message = ref('');

/** The latest status of every followed part, by {@link partKey}. */
const statuses = reactive(new Map<string, RideStatus>());
const notInTimetable = reactive(new Set<string>());

const partKey = (ride: MyRide, index: number) => `${ride.id}:${index}`;
const zoneOf = (stop: MyRideStop) => usableZone(stop.timeZone);

async function follow(ride: MyRide, part: MyRidePart, index: number, answered: Set<string>): Promise<void> {
  const key = partKey(ride, index);
  try {
    const status = await tripStatus(part.tripId, {
      fromStopId: part.from.id,
      toStopId: part.to.id,
      at: part.scheduledDeparture,
    });
    statuses.set(key, status);
    notInTimetable.delete(key);
    if (index < ride.parts.length - 1) return;
    answered.add(ride.id);
    if (status.exit.expected_arrival) store.setExpectedArrival(ride.id, status.exit.expected_arrival);
  } catch (failure) {
    if ((failure as { response?: { status?: number } }).response?.status !== 404) return;
    const found = await relookupRide({ id: key, ...part });
    if (found?.tripId) store.setTripId(ride.id, index, found.tripId);
    else if (found?.notInTimetable) notInTimetable.add(key);
  }
}

async function load(): Promise<void> {
  const now = Date.now();
  const answered = new Set<string>();
  await Promise.all(
    store.rides.flatMap((ride) =>
      ride.parts
        .map((part, index) => ({ part, index }))
        .filter(({ part }) => Date.parse(part.scheduledDeparture) - now <= FOLLOWED_BEFORE_MS)
        .filter(({ index }) => statuses.get(partKey(ride, index))?.state !== 'arrived')
        .map(({ part, index }) => follow(ride, part, index, answered)),
    ),
  );
  for (const ride of store.rides) {
    if (statuses.get(partKey(ride, ride.parts.length - 1))?.state === 'arrived') answered.add(ride.id);
  }
  store.prune(Date.now(), answered);
}

const scheduler = useRefreshScheduler(load);
scheduler.loadNow();

/** The index of the first part that has not arrived at `now`, else of the last one. */
function currentIndex(ride: MyRide, now: number): number {
  const index = ride.parts.findIndex((part, position) => {
    const status = statuses.get(partKey(ride, position));
    if (status?.state === 'arrived') return false;
    return Date.parse(status?.exit.expected_arrival ?? part.scheduledArrival) > now;
  });
  return index < 0 ? ride.parts.length - 1 : index;
}

/** "Sat 26 Dec 09:10 – 12:48"; the arrival has a date of its own only on another day. */
function timesOf(first: MyRidePart, last: MyRidePart): string {
  const [from, to] = [zoneOf(first.from), zoneOf(last.to)];
  const sameDay =
    calendarDay(new Date(first.scheduledDeparture), from) === calendarDay(new Date(last.scheduledArrival), to);
  return t('journey.times', {
    departure: time(first.scheduledDeparture, from),
    arrival: sameDay ? formatTime(last.scheduledArrival, to) : time(last.scheduledArrival, to),
  });
}

function entryOf(ride: MyRide, now: number) {
  const index = currentIndex(ride, now);
  const part = ride.parts[index];
  const first = ride.parts[0];
  const last = ride.parts[ride.parts.length - 1];
  const status = statuses.get(partKey(ride, index));
  const departure = status?.boarding.expected_departure ?? part.scheduledDeparture;
  const left = Date.parse(departure) - now;
  const countdown = left <= COUNTDOWN_BEFORE_MS ? departureCountdown(Date.parse(departure), now) : null;
  const delay = announcedDelay(status);
  const platform = status?.boarding.passed ? null : status?.boarding.platform;
  const facts = [
    countdown?.label,
    delay === null ? null : delayText(delay),
    platform ? platformText(part.mode, platform) : null,
  ];
  return {
    ride,
    name: t('routes.cardHeading', { from: first.from.name, to: last.to.name }),
    byRail: first.mode === 'rail',
    times: timesOf(first, last),
    /** The ride to board after a change. */
    next:
      index > 0
        ? t('myRides.next', {
            ride: rideName(part.mode, part.line, part.headsign),
            time: time(part.scheduledDeparture, zoneOf(part.from)),
            stop: part.from.name,
          })
        : null,
    facts: facts.filter((fact): fact is string => !!fact),
    cancelled: ride.parts.some((_, position) => {
      const known = statuses.get(partKey(ride, position));
      return !!known && (known.cancelled || known.boarding.cancelled || known.exit.cancelled);
    }),
    notInTimetable: ride.parts.some((_, position) => notInTimetable.has(partKey(ride, position))),
    location: rideLocation(route, part.tripId, { from: part.from.id, to: part.to.id, at: part.scheduledDeparture }),
  };
}

const entries = computed(() => {
  const now = scheduler.now.value;
  return store.rides.filter((ride) => isListed(ride, now)).map((ride) => entryOf(ride, now));
});

async function remove(id: string): Promise<void> {
  if (!store.remove(id)) return;
  message.value = t('myRides.status.removed');
  await nextTick();
  if (heading.value) heading.value.focus();
  else emit('left');
}
</script>

<style scoped>
.my-rides-list {
  list-style: none;
  padding: 0;
  margin: 0 0 16px;
}

.my-ride {
  display: flex;
  flex-direction: column;
  align-items: start;
  gap: 0.3rem;
  margin-bottom: 0.75rem;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  padding: 0.85rem 1rem;
  overflow-wrap: anywhere;
}

.my-ride-name {
  color: inherit;
  font-size: 1.25rem;
  font-weight: 700;
}

.my-ride-times {
  font-size: 1.125rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.my-ride-facts,
.my-ride-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}

/* Vuetify draws the box and label of a checkbox 8px below the middle of its row. */
.my-ride-ticket {
  position: relative;
  top: -8px;
}

.my-ride-cancelled {
  border-radius: 8px;
  padding: 2px 6px;
  background: #ffe2de;
  color: #891d12;
}

html.experience-lively .my-ride {
  border: none;
  border-radius: 1.15rem;
  background: linear-gradient(112deg, #fff4e3, #ffd1ab);
  color: #211933;
  box-shadow: inset 0 -3px #24193714;
}

html.experience-lively .my-ride.by-rail {
  background: linear-gradient(112deg, #f8f2ff, #d2c2ff);
}

html.experience-lively .v-theme--dark .my-ride {
  background: linear-gradient(112deg, #392741, #744152);
  color: #fff;
}

html.experience-lively .v-theme--dark .my-ride.by-rail {
  background: linear-gradient(112deg, #302a52, #55418e);
}

html.experience-lively .my-ride-remove {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}
</style>
