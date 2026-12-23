<template>
  <div class="my-rides">
    <section v-if="entries.length" :aria-labelledby="headingId">
      <h2 :id="headingId" ref="heading" tabindex="-1" class="text-headline-small mb-2">{{ t('myRides.heading') }}</h2>
      <ul role="list" class="my-rides-list">
        <li v-for="entry in entries" :key="entry.ride.id" class="my-ride" :class="{ 'by-rail': entry.byRail }">
          <router-link :id="entry.nameId" :to="entry.location" class="my-ride-name" :aria-describedby="entry.timesId">
            {{ entry.name }}
          </router-link>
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
          <span :id="entry.timesId" class="my-ride-times">{{ entry.times }}</span>
          <span v-if="entry.next" class="text-body-medium">{{ entry.next }}</span>
          <strong v-for="text in entry.cancelled" :key="text" class="my-ride-cancelled">{{ text }}</strong>
          <span v-if="entry.facts.length" class="my-ride-facts text-body-medium">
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
              :aria-describedby="entry.describedBy"
              @update:model-value="setTicket(entry.ride.id, $event === true)"
            />
            <v-btn
              variant="outlined"
              size="small"
              prepend-icon="mdi-close"
              :aria-label="t('myRides.removeLabel', { name: entry.name })"
              :aria-describedby="entry.timesId"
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
import { announcedDelay, errorCode, relookupRide } from '../composables/active-journey';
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
/** An arrived ride is still read for this long: an estimated arrival can move. */
const FOLLOWED_AFTER_ARRIVAL_MS = HOUR_MS / 6;
/** Arrivals this close together are the same call at the stop. */
const SAME_CALL_MS = HOUR_MS / 6;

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

/** The parts, with their trip ids, whose exit stop that trip does not call at. */
const withoutExit = new Set<string>();
/** The parts looked up again, with the trip id they had. */
const relookedUp = new Set<string>();
/** The number of the latest load whose answer each part shows. */
const answeredBy = new Map<string, number>();
let loads = 0;

const partKey = (ride: MyRide, index: number) => {
  const { to, scheduledArrival } = ride.parts[index];
  return `${ride.id}:${index}:${to.id}:${scheduledArrival}`;
};
const zoneOf = (stop: MyRideStop) => usableZone(stop.timeZone);

/** Whether the exit of the status is the part's own call: a timetable change moves it by minutes only. */
function isOwnExit(status: RideStatus, part: MyRidePart): boolean {
  const { scheduled_arrival: arrival } = status.exit;
  return !!arrival && Math.abs(Date.parse(arrival) - Date.parse(part.scheduledArrival)) <= SAME_CALL_MS;
}

/** The status with only its boarding side, for a ride whose own arrival the API does not give. */
function boardingSide(status: RideStatus, part: MyRidePart): RideStatus {
  return {
    ...status,
    state: status.state === 'arrived' ? 'departed' : status.state,
    exit: {
      ...status.exit,
      scheduled_arrival: part.scheduledArrival,
      expected_arrival: null,
      delay_minutes: null,
      cancelled: false,
      passed: false,
    },
  };
}

/**
 * The status of the part. The API gives the first call at the exit stop, and none for through coaches, whose trip can
 * lead to another destination than the journey; such a ride is followed by its boarding stop.
 */
async function statusOf(part: MyRidePart, key: string): Promise<RideStatus> {
  const query = { fromStopId: part.from.id, at: part.scheduledDeparture };
  const tripKey = `${key}|${part.tripId}`;
  if (!withoutExit.has(tripKey)) {
    try {
      return await tripStatus(part.tripId, { ...query, toStopId: part.to.id });
    } catch (failure) {
      if (errorCode(failure) !== 'hop.stop_not_on_trip') throw failure;
    }
  }
  const status = await tripStatus(part.tripId, query);
  withoutExit.add(tripKey);
  return status;
}

async function follow(
  ride: MyRide,
  part: MyRidePart,
  index: number,
  answered: Set<string>,
  number: number,
): Promise<void> {
  const key = partKey(ride, index);
  try {
    const status = await statusOf(part, key);
    const current = store.rides.find((entry) => entry.id === ride.id);
    if (!current || partKey(current, index) !== key || number < (answeredBy.get(key) ?? 0)) return;
    answeredBy.set(key, number);
    const own = isOwnExit(status, part);
    statuses.set(key, own ? status : boardingSide(status, part));
    notInTimetable.delete(key);
    if (!own || index < ride.parts.length - 1) return;
    answered.add(ride.id);
    if (status.exit.expected_arrival) store.setExpectedArrival(ride.id, status.exit.expected_arrival);
  } catch (failure) {
    const lookup = `${key}|${part.tripId}`;
    if (errorCode(failure) !== 'hop.trip_not_found' || relookedUp.has(lookup)) return;
    relookedUp.add(lookup);
    const found = await relookupRide({ id: key, ...part });
    if (!found) relookedUp.delete(lookup);
    else if (found.tripId && found.tripId !== part.tripId) store.setTripId(ride.id, index, found.tripId);
    else if (found.tripId || found.notInTimetable) notInTimetable.add(key);
  }
}

/** Whether the part before a change arrived too long ago for its arrival to move. */
function isOver(ride: MyRide, index: number, now: number): boolean {
  const status = statuses.get(partKey(ride, index));
  if (index === ride.parts.length - 1 || status?.state !== 'arrived') return false;
  return (
    now > Date.parse(status.exit.expected_arrival ?? ride.parts[index].scheduledArrival) + FOLLOWED_AFTER_ARRIVAL_MS
  );
}

async function load(): Promise<void> {
  const now = Date.now();
  const number = (loads += 1);
  const answered = new Set<string>();
  await Promise.all(
    store.rides.flatMap((ride) =>
      ride.parts
        .map((part, index) => ({ part, index }))
        .filter(({ part }) => Date.parse(part.scheduledDeparture) - now <= FOLLOWED_BEFORE_MS)
        .filter(({ index }) => !isOver(ride, index, now))
        .map(({ part, index }) => follow(ride, part, index, answered, number)),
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
  const isCancelled = (position: number) => {
    const known = statuses.get(partKey(ride, position));
    return !!known && (known.cancelled || known.boarding.cancelled || known.exit.cancelled);
  };
  const nameOf = (entry: MyRidePart) => rideName(entry.mode, entry.line, entry.headsign);
  const facts = isCancelled(index)
    ? []
    : [countdown?.label, delay === null ? null : delayText(delay), platform ? platformText(part.mode, platform) : null];
  const nameId = `${headingId}-${ride.id}-name`;
  const timesId = `${headingId}-${ride.id}-times`;
  return {
    ride,
    name: t('routes.cardHeading', { from: first.from.name, to: last.to.name }),
    byRail: first.mode === 'rail',
    times: timesOf(first, last),
    timesId,
    nameId,
    describedBy: `${nameId} ${timesId}`,
    /** The ride to board after a change. */
    next:
      index > 0 && !status?.boarding.passed && left > 0
        ? t('myRides.next', {
            ride: nameOf(part),
            time: time(part.scheduledDeparture, zoneOf(part.from)),
            stop: part.from.name,
          })
        : null,
    facts: facts.filter((fact): fact is string => !!fact),
    cancelled: ride.parts
      .filter((_, position) => isCancelled(position))
      .map((entry) =>
        ride.parts.length === 1 ? t('ride.cancelled') : t('myRides.cancelledPart', { ride: nameOf(entry) }),
      ),
    notInTimetable: ride.parts.some((_, position) => notInTimetable.has(partKey(ride, position))),
    location: rideLocation(route, part.tripId, { from: part.from.id, to: part.to.id, at: part.scheduledDeparture }),
  };
}

const entries = computed(() => {
  const now = scheduler.now.value;
  return store.rides.filter((ride) => isListed(ride, now)).map((ride) => entryOf(ride, now));
});

/** Announces the text; emptied first, so that a repeated text is announced again. */
function announce(text: string): void {
  message.value = '';
  void nextTick(() => (message.value = text));
}

function setTicket(id: string, hasTicket: boolean): void {
  if (!store.setTicket(id, hasTicket)) announce(t('myRides.status.noRoom'));
}

async function remove(id: string): Promise<void> {
  if (!store.remove(id)) return;
  announce(t('myRides.status.removed'));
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
