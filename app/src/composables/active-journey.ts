import { defineStore } from 'pinia';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import {
  departures as fetchDepartures,
  type Departure,
  type Itinerary,
  type Journeys,
  journeys as fetchJourneys,
  type RideStatus,
  tripStatus,
} from '../api/hop-api';
import {
  autoEndTime,
  autoStartCandidate,
  currentState,
  journeyModeRides,
  type LatLon,
  offScreenRides,
  ridesToPoll,
  type RideStatuses,
} from '../journeys/model';
import type { Journey, RideLeg } from '../journeys/types';
import {
  alternativeDisplayName,
  JOURNEY_MESSAGES,
  type JourneyChangeResult,
  messagesText,
  type RideStatusUpdate,
  useJourneysStore,
} from '../stores/journeys';

import { toZonedIso } from './time-zone';
import { currentPosition } from './use-geolocation';
import { legStopZone, useJourneyText } from './use-journey-text';
import { REFRESH_INTERVAL_MS, type RefreshClock, systemClock, useRefreshScheduler } from './use-refresh-scheduler';

const MINUTE_MS = 60 * 1000;

/**
 * Live state of the active journey shared by the app-level scheduler and journey mode: trip statuses by ride id, the
 * app-level announcement, the journey-mode status message and the "Journey ended" banner.
 */
export const useActiveJourneyLive = defineStore('activeJourneyLive', () => {
  const statuses = shallowRef<Record<string, RideStatus>>({});
  /** Time of the latest answer per ride id, in ms since the epoch. */
  const updatedAt = shallowRef<Record<string, number>>({});
  /** Ride ids whose latest status request failed. */
  const failed = shallowRef<ReadonlySet<string>>(new Set());
  const now = ref(Date.now());
  const announcement = ref('');
  const statusText = ref('');
  const endedBanner = ref<{ journeyId: string; name: string } | null>(null);

  /** Text of the app-level polite live region; emptied first so that a repeated text is read again. */
  function announce(text: string): void {
    announcement.value = '';
    void nextTick(() => {
      announcement.value = text;
    });
  }

  /** The status message of journey mode; emptied first so that a repeated text is read again. */
  function setStatus(text: string): void {
    statusText.value = '';
    void nextTick(() => {
      statusText.value = text;
    });
  }

  function setStatuses(next: Record<string, RideStatus>, answered: Record<string, number>, failures: Set<string>) {
    statuses.value = next;
    updatedAt.value = answered;
    failed.value = failures;
  }

  return {
    statuses,
    updatedAt,
    failed,
    now,
    announcement,
    statusText,
    endedBanner,
    announce,
    setStatus,
    setStatuses,
  };
});

/* ------------------------------------------------------------------------------------------------------------ */
/* Texts                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------ */

/** Texts of journey mode: the journey pages' ride names and times, times also given in ms since the epoch. */
export function useActiveJourneyText() {
  const base = useJourneyText();

  function time(value: string | number, zone: string | undefined): string {
    return base.time(typeof value === 'number' ? new Date(value).toISOString() : value, zone);
  }

  function list(names: readonly string[]): string {
    return new Intl.ListFormat(base.tag(), { type: 'conjunction' }).format(names);
  }

  return { rideName: base.rideName, rideTitle: base.rideTitle, time, list };
}

/** A stored ride as a departure from its boarding stop, updated from its trip status ("Did I miss it?"). */
export function rideDeparture(ride: RideLeg, status: RideStatus | undefined): Departure {
  const boarding = status?.boarding;
  return {
    trip_id: ride.tripId,
    stop_id: ride.from.id ?? '',
    stop_name: ride.from.name,
    mode: ride.mode,
    line: ride.line ?? '',
    headsign: ride.headsign ?? '',
    operator: ride.operator,
    scheduled_departure: ride.scheduledDeparture,
    expected_departure: boarding?.expected_departure ?? null,
    time_zone: legStopZone(ride.from) ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    delay_minutes: status?.real_time ? (boarding?.delay_minutes ?? null) : null,
    delay_source: status?.real_time ? (boarding?.delay_source ?? null) : null,
    platform: boarding?.platform ?? ride.from.platform,
    next_stops: [],
    cancelled: status?.state === 'cancelled' || ride.realisation.cancelled,
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Requests                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------ */

/** Where a planner search starts: a stop, or a position. */
export type SearchStart = { kind: 'stop'; stopId: string } | { kind: 'position'; lat: number; lon: number };

/** One page of `/api/v1/journeys` from `start` to the stop `toStopId`, departing at `time` (ms). */
export function planFrom(start: SearchStart, toStopId: string, time: number, pageCursor?: string): Promise<Journeys> {
  return fetchJourneys({
    ...(start.kind === 'stop' ? { fromStopId: start.stopId } : { fromLat: start.lat, fromLon: start.lon }),
    toStopId,
    time: new Date(time).toISOString(),
    pageCursor,
  });
}

/**
 * Itineraries from `start` to `toStopId` departing at `time`, from the first page and the later ones while the last
 * itinerary arrives no later than `until` (at most `pages` pages).
 */
export async function planPages(
  start: SearchStart,
  toStopId: string,
  time: number,
  until: number,
  pages = 3,
): Promise<Itinerary[]> {
  const found: Itinerary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    const answer = await planFrom(start, toStopId, time, cursor);
    found.push(...answer.itineraries);
    const last = answer.itineraries.at(-1);
    if (!answer.later_cursor || !last || new Date(last.scheduled_arrival).getTime() > until) break;
    cursor = answer.later_cursor;
  }
  return found;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Realisation from trip statuses                                                                                */
/* ------------------------------------------------------------------------------------------------------------ */

/** Expected times of a ride seen in real-time answers, kept for the page load. */
export interface SeenTimes {
  departure?: string;
  arrival?: string;
}

/**
 * The realisation update of `ride` from `status` (D items 51, 51a): actual departure = the last expected departure
 * seen once the boarding stop is passed, actual arrival = the last expected arrival seen before the ride arrived, both
 * only from real-time answers; `cancelled`; the platforms; `used` when the ride was the current ride (`wasCurrent`)
 * and its boarding stop is passed. `seen` is updated in place. Values the user entered are left to the store.
 */
export function statusUpdate(
  ride: RideLeg,
  status: RideStatus,
  seen: SeenTimes,
  wasCurrent: boolean,
): RideStatusUpdate | null {
  const update: RideStatusUpdate = { rideId: ride.id };
  if (status.real_time && status.state !== 'arrived') {
    const departure = status.boarding.expected_departure ?? status.boarding.scheduled_departure;
    const arrival = status.exit.expected_arrival ?? status.exit.scheduled_arrival;
    if (status.boarding.passed && departure) seen.departure = departure;
    if (arrival) seen.arrival = arrival;
    if (status.boarding.passed && seen.departure) update.actualDeparture = seen.departure;
    if (status.exit.passed && seen.arrival) update.actualArrival = seen.arrival;
  }
  if (status.state === 'arrived' && seen.arrival) update.actualArrival = seen.arrival;
  if (status.state === 'cancelled' || status.cancelled) update.cancelled = true;
  if (status.boarding.platform) update.fromPlatform = status.boarding.platform;
  if (status.exit.platform) update.toPlatform = status.exit.platform;
  if (
    wasCurrent &&
    status.boarding.passed &&
    status.state !== 'cancelled' &&
    !ride.realisation.missed &&
    !ride.realisation.usedByUser &&
    !ride.realisation.used
  ) {
    update.used = true;
  }
  return Object.keys(update).length > 1 ? update : null;
}

/** The `detail_code` of a failed API request; undefined without an answer. */
export function errorCode(failure: unknown): string | undefined {
  return (failure as { response?: { data?: { detail_code?: string } } }).response?.data?.detail_code;
}

function sameLine(a: string | null, b: string | null): boolean {
  const normal = (value: string | null) => (value ?? '').replace(/\s+/gu, '').toLowerCase();
  return normal(a) === normal(b);
}

/**
 * The re-lookup of a ride whose trip id the timetable no longer knows (D item 51b): the departure with the same line
 * and scheduled time gives the new trip id, else the ride is no longer in the timetable. Of several such departures
 * (branches of one line) only the one with the ride's headsign counts; when none has it, the update is empty. Null when
 * the lookup failed.
 */
export async function relookupRide(
  ride: Pick<RideLeg, 'id' | 'line' | 'headsign' | 'scheduledDeparture'> & {
    from: Pick<RideLeg['from'], 'id' | 'timeZone'>;
  },
): Promise<RideStatusUpdate | null> {
  if (!ride.from.id) return { rideId: ride.id, notInTimetable: true };
  const scheduled = new Date(ride.scheduledDeparture).getTime();
  const zone = legStopZone(ride.from);
  let found;
  try {
    found = await fetchDepartures([ride.from.id], 3, {
      start: toZonedIso(new Date(scheduled - MINUTE_MS), zone),
      line: ride.line ?? undefined,
      includeCancelled: true,
    });
  } catch {
    return null;
  }
  const matches = found.filter(
    (departure) =>
      sameLine(departure.line, ride.line) && new Date(departure.scheduled_departure).getTime() === scheduled,
  );
  const match = matches.length > 1 ? matches.find((departure) => departure.headsign === ride.headsign) : matches.at(0);
  if (matches.length && !match) return { rideId: ride.id };
  return match ? { rideId: ride.id, tripId: match.trip_id } : { rideId: ride.id, notInTimetable: true };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Scheduler                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------ */

const JOURNEY_PAGE = /^\/journeys\/([^/]+)\/?$/u;

/** The delay announced for a ride: the arrival delay once under way, else the departure delay; null without data. */
export function announcedDelay(status: RideStatus | undefined): number | null {
  if (!status?.real_time || status.state === 'cancelled') return null;
  const stop = status.boarding.passed ? status.exit : status.boarding;
  return stop.delay_minutes;
}

export interface ActiveJourneySchedulerOptions {
  clock?: RefreshClock;
  /** Whether the Overview shows the active journey now; its statuses are polled while it does. */
  journeyModeShown?: () => boolean;
}

/**
 * The app-level scheduler of journeys, started once from `app.vue`: on start, when a journey is shown and every 30
 * seconds while the page is visible it polls the trip statuses of the journey shown (journey mode or its journey page;
 * for the active journey also its current, next and paid rides) and, while the active journey is not shown,
 * {@link offScreenRides}; it writes the realisation, starts a journey automatically (F item 67), ends the active one
 * (F item 68), and announces delay changes of the current ride (F item 72). Nothing runs while the journeys are
 * read-only.
 */
export function useActiveJourneyScheduler(options: ActiveJourneySchedulerOptions = {}) {
  const journeys = useJourneysStore();
  const live = useActiveJourneyLive();
  const route = useRoute();
  const router = useRouter();
  const { t } = useI18n();
  const text = useActiveJourneyText();
  const clock = options.clock ?? systemClock;

  const seen = new Map<string, SeenTimes>();
  const relookedUp = new Set<string>();
  /** Ride id and delay last announced for the current ride. */
  let announced: { rideId: string; delay: number | null } | null = null;
  let previousCurrentRideId: string | null = null;
  let running = false;

  /** Journey mode: the Overview, which shows the active journey. */
  function journeyModeShown(): boolean {
    if (route.name !== 'home') return false;
    return options.journeyModeShown ? options.journeyModeShown() : true;
  }

  const shownJourneyId = computed<string | null>(() => {
    const page = JOURNEY_PAGE.exec(route.path);
    if (page) return decodeURIComponent(page[1]);
    if (journeyModeShown()) return journeys.activeJourneyId;
    return null;
  });

  function isJourneyModeOrPage(journeyId: string): boolean {
    const page = JOURNEY_PAGE.exec(route.path);
    if (page) return decodeURIComponent(page[1]) === journeyId;
    return journeyModeShown();
  }

  /** Polls the rides of `journey` on screen, or with `onScreen` false only {@link offScreenRides} of the active one. */
  async function poll(journey: Journey, now: number, onScreen = true): Promise<void> {
    const statuses: Record<string, RideStatus> = { ...live.statuses };
    const answered: Record<string, number> = { ...live.updatedAt };
    const failures = new Set(live.failed);
    const updates: RideStatusUpdate[] = [];
    // Only the active journey has a current ride whose passed boarding stop marks it used (D item 51a).
    const active = journey.id === journeys.activeJourneyId;
    const current = active ? currentState(journey, now, statuses).current : null;
    const wasCurrent = active ? previousCurrentRideId : null;
    if (active) previousCurrentRideId = current?.kind === 'ride' ? current.ride.id : null;
    const currentNow = current?.kind === 'ride' ? current.ride.id : null;

    // The active journey's current, next and paid rides are polled whatever the window (F item 72).
    const wanted = onScreen
      ? [...ridesToPoll(journey, now, statuses), ...(active ? journeyModeRides(journey, now, statuses) : [])]
      : offScreenRides(journey, now, statuses, wasCurrent);
    const rides = wanted.filter(
      (location, index) =>
        !location.ride.realisation.notInTimetable &&
        location.ride.from.id &&
        wanted.findIndex((entry) => entry.ride.id === location.ride.id) === index,
    );
    await Promise.all(
      rides.map(async ({ ride }) => {
        try {
          const status = await tripStatus(ride.tripId, {
            fromStopId: ride.from.id as string,
            toStopId: ride.to.id ?? undefined,
            at: ride.scheduledDeparture,
          });
          statuses[ride.id] = status;
          answered[ride.id] = clock.now();
          failures.delete(ride.id);
          const times = seen.get(ride.id) ?? {};
          seen.set(ride.id, times);
          const update = statusUpdate(ride, status, times, ride.id === wasCurrent || ride.id === currentNow);
          if (update) updates.push(update);
        } catch (failure) {
          failures.add(ride.id);
          if (errorCode(failure) === 'hop.trip_not_found' && !relookedUp.has(ride.id)) {
            relookedUp.add(ride.id);
            const update = await relookupRide(ride);
            if (!update) relookedUp.delete(ride.id);
            else if (update.tripId || update.notInTimetable) updates.push(update);
          }
        }
      }),
    );
    live.setStatuses(statuses, answered, failures);
    if (updates.length) await journeys.applyRideStatuses(journey.id, updates);
  }

  function announceDelay(journey: Journey, now: number): void {
    const current = currentState(journey, now, live.statuses).current;
    if (current?.kind !== 'ride') {
      announced = null;
      return;
    }
    const delay = announcedDelay(live.statuses[current.ride.id]);
    const previous = announced?.rideId === current.ride.id ? announced.delay : undefined;
    announced = { rideId: current.ride.id, delay };
    if (previous === undefined || delay === null || previous === delay) return;
    const params = { ride: text.rideName(current.ride), stop: current.ride.from.name };
    live.announce(
      delay === 0
        ? t('activeJourney.announce.onTime', params)
        : t('activeJourney.announce.delay', { ...params, delay: delay > 0 ? `+${delay}` : `${delay}` }),
    );
  }

  async function autoStart(now: number): Promise<void> {
    if (journeys.activeJourneyId) return;
    const candidate = autoStartCandidate(journeys.journeys, now, live.statuses as RideStatuses);
    if (!candidate) return;
    const result = await journeys.startJourney(candidate.id, { auto: true });
    if (result.ok) live.announce(t('activeJourney.announce.started', { name: candidate.name }));
  }

  async function autoEnd(now: number): Promise<void> {
    const journey = journeys.activeJourney;
    if (!journey) return;
    const at = autoEndTime(journey, live.statuses as RideStatuses);
    const startedAt = journey.startedAt ? new Date(journey.startedAt).getTime() : Number.NEGATIVE_INFINITY;
    if (at === null || now < at || at <= startedAt) return;
    // Decided before the end: ending the journey changes what the Overview shows.
    const shown = isJourneyModeOrPage(journey.id);
    const result = await journeys.endJourney(journey.id, { auto: true });
    if (!result.ok) return;
    live.announce(t('activeJourney.announce.ended', { name: journey.name }));
    if (!result.reportClaimed) return;
    if (shown) await router.push(`/journeys/${encodeURIComponent(journey.id)}/report`);
    else live.endedBanner = { journeyId: journey.id, name: journey.name };
  }

  async function tick(): Promise<void> {
    if (running || journeys.readOnly) return;
    running = true;
    try {
      const now = clock.now();
      const shown = shownJourneyId.value ? journeys.journeyById(shownJourneyId.value) : null;
      if (shown) await poll(shown, now);
      const active = journeys.activeJourney;
      // The automatic end follows the expected arrival of a late last ride whatever the screen shows.
      if (active && active.id !== shown?.id) await poll(active, now, false);
      if (active && active.id === shown?.id) announceDelay(active, now);
      await autoEnd(clock.now());
      await autoStart(clock.now());
    } finally {
      running = false;
    }
  }

  const scheduler = useRefreshScheduler(tick, { intervalMs: REFRESH_INTERVAL_MS, clock });
  watch(scheduler.now, (value) => (live.now = value), { immediate: true });
  watch(
    () => journeys.activeJourneyId,
    () => {
      previousCurrentRideId = null;
      announced = null;
    },
  );
  // A journey opened or started polls at once.
  watch(shownJourneyId, (id, previous) => {
    if (id && id !== previous) scheduler.loadNow();
  });
  scheduler.loadNow();

  return { scheduler, tick };
}

/** Moves focus to the heading of "Current ride", once journey mode has rendered it. */
export async function focusCurrentRideHeading(): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await nextTick();
    const heading = document.querySelector<HTMLElement>('[data-current-ride-heading]');
    if (heading) {
      heading.focus();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** The device position for the paid-ride search, waiting at most 10 seconds; null without one. */
export async function positionWithin(timeoutMs = 10000): Promise<LatLon | null> {
  // An unanswered permission prompt keeps the request open; the search does not wait for it.
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
  const result = await Promise.race([currentPosition(timeoutMs), timeout]);
  return !result || 'failure' in result ? null : { lat: result.coords.lat, lon: result.coords.lon };
}

/**
 * "Switch" (F item 75): applies the alternative, announces "Switched to <name>." in the app-level live region and
 * moves focus to the "Current ride" heading; other texts of the change go to the journey-mode status message.
 * `itinerary` becomes the first section's connection when that section has no transport.
 */
export function useSwitchAlternative() {
  const journeys = useJourneysStore();
  const live = useActiveJourneyLive();
  const { t } = useI18n();

  return async function switchTo(
    journey: Journey,
    alternativeId: string,
    itinerary?: Itinerary,
  ): Promise<JourneyChangeResult | null> {
    const alternative = journey.alternatives.find((entry) => entry.id === alternativeId);
    if (!alternative) return null;
    const name = alternativeDisplayName(journey, alternative);
    const result = await journeys.switchToAlternative(journey.id, alternativeId, itinerary);
    const others = result.messages.filter((entry) => entry.key !== JOURNEY_MESSAGES.switched);
    if (others.length) live.setStatus(messagesText(others));
    if (result.ok) {
      live.announce(t('activeJourney.announce.switched', { name }));
      await focusCurrentRideHeading();
    }
    return result;
  };
}
