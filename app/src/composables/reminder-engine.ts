import { onScopeDispose, watch } from 'vue';

import {
  journeys as planJourneys,
  type JourneyQuery,
  type Journeys,
  type RideStatus,
  type RideStatusQuery,
  tripStatus as fetchTripStatus,
} from '../api/hopwatch-api';
import i18n from '../i18n';
import { distanceM } from '../journeys/model';
import {
  type NativeNotice,
  type NativeReminderEvents,
  type NativeReminderRef,
  planNativeReminders,
  reconcileNativeReminders,
  startNativeReminders,
} from '../native/notifications';
import { isNative } from '../native/platform';
import { notifyReminder, reminderPath, reminderRide, reminderTexts, reminderTime } from '../reminders/notify';
import {
  AT_STOP_M,
  departureFromStatus,
  estimatedWalkMinutes,
  locationWindowStart,
  MINUTE_MS,
  PLAN_REUSE_MS,
  removalTime,
  REPLAN_DISTANCE_M,
  roundCoordinate,
  setOffTime,
  statusCancelled,
  statusDeparted,
  wholeSeconds,
} from '../reminders/schedule';
import type { Reminder, ReminderNoticeKind, ReminderState, WalkReason } from '../reminders/types';
import { useReminderBannersStore } from '../stores/reminder-banners';
import { useRemindersStore } from '../stores/reminders';

import { type Coordinates, type LocationFailure, watchPosition } from './use-geolocation';
import { type RefreshClock, systemClock } from './use-refresh-scheduler';

/** Time between checks of the reminders. */
export const CHECK_INTERVAL_MS = 1000;
/** Ride status polling while D is within 3 h and the page is visible, or S is within 30 min. */
export const STATUS_FAST_MS = 30 * 1000;
export const STATUS_SLOW_MS = 10 * MINUTE_MS;
const FAST_DEPARTURE_MS = 3 * 60 * MINUTE_MS;
const FAST_SET_OFF_MS = 30 * MINUTE_MS;
/** A check this soon after the previous one counts as the page running when S came. */
const RUNNING_GAP_MS = 5000;
/** Failures after which the watch reads no position. */
const NO_POSITION: ReadonlySet<LocationFailure> = new Set(['unsupported', 'insecure', 'denied']);

/** The scheduled notifications of the native app, as the engine uses them. */
export interface NativeReminderDelivery {
  /** Makes the scheduled notifications follow the last computed state. */
  plan(notices: NativeNotice[]): void;
  /** Reconciles the scheduled notifications with the stored reminders; resolves to the delivered reminders' ids. */
  reconcile(reminders: readonly NativeReminderRef[]): Promise<string[]>;
  /** Listens for arrived notifications and the app's state; returns the function that stops it. */
  start(events: NativeReminderEvents): () => void;
}

const nativeDelivery: NativeReminderDelivery = {
  plan: planNativeReminders,
  reconcile: reconcileNativeReminders,
  start: startNativeReminders,
};

export interface ReminderEngineOptions {
  clock?: RefreshClock;
  planJourneys?: (query: JourneyQuery) => Promise<Journeys>;
  tripStatus?: (tripId: string, query: RideStatusQuery) => Promise<RideStatus>;
  watchPosition?: (
    onPosition: (coords: Coordinates) => void,
    onFailure: (failure: LocationFailure) => void,
  ) => () => void;
  notify?: (reminder: Reminder, state: ReminderState, kind: ReminderNoticeKind) => unknown;
  /** Speaks a text in the polite live region. */
  announce?: (text: string) => void;
  /** Whether the page is visible. */
  visible?: () => boolean;
  /** The scheduled notifications; by default those of the native app when native, none on the web. */
  native?: NativeReminderDelivery | null;
}

export interface ReminderEngine {
  /** Recomputes every reminder and notifies the due ones now. */
  check(): void;
}

type PlanResult = 'pending' | 'failed' | { walk: number | null };

interface StatusEntry {
  status: RideStatus | null;
  requestedAt: number | null;
  inFlight: boolean;
}

interface Walk {
  walkMinutes: number | null;
  walkReason: WalkReason;
}

function statusKey(reminder: Reminder): string | null {
  return reminder.boarding.id ? `${reminder.tripId}|${reminder.boarding.id}|${reminder.scheduledDeparture}` : null;
}

function settingsKey(reminder: Reminder): string {
  return `${reminder.minutesBefore}|${reminder.reservePercent}|${reminder.useLocation}`;
}

function sameState(a: ReminderState | undefined, b: ReminderState): boolean {
  return (
    !!a &&
    a.expectedDeparture === b.expectedDeparture &&
    a.delayMinutes === b.delayMinutes &&
    a.platform === b.platform &&
    a.walkMinutes === b.walkMinutes &&
    a.walkReason === b.walkReason &&
    a.setOff === b.setOff &&
    a.cancelled === b.cancelled &&
    a.notified === b.notified
  );
}

function defaultAnnounce(text: string): void {
  useReminderBannersStore().announce(text);
}

/**
 * Runs the "Get moving" reminders while the page is open: computes each reminder's set-off moment from the ride
 * status, the walk from the position (inside the location window only) and its settings, notifies once when it is due,
 * and removes reminders that ended. Started once by the app; stops with the calling scope.
 *
 * In the native app each reminder also has a notification scheduled at S, which comes while the app is closed. The
 * engine checks only while the app is in the foreground, and each time it comes there it first reconciles the
 * scheduled notifications: a reminder whose notification was delivered meanwhile counts as notified.
 */
export function useReminderEngine(options: ReminderEngineOptions = {}): ReminderEngine {
  const clock = options.clock ?? systemClock;
  const plan = options.planJourneys ?? planJourneys;
  const status = options.tripStatus ?? fetchTripStatus;
  const watchDevice = options.watchPosition ?? watchPosition;
  const notify = options.notify ?? notifyReminder;
  const announce = options.announce ?? defaultAnnounce;
  const visible = options.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const native = options.native === undefined ? (isNative() ? nativeDelivery : null) : options.native;
  const store = useRemindersStore();

  const statuses = new Map<string, StatusEntry>();
  /** Per boarding stop id: the position of the last planning request and the key of its answer. */
  const plans = new Map<string, { origin: Coordinates; key: string }>();
  /** Planning answers by rounded position and stop id, with the time of their request. */
  const answers = new Map<string, { at: number; result: PlanResult }>();
  /** Settings of each reminder at the last check; a change by the user is not announced. */
  const settingsSeen = new Map<string, string>();
  /** Reminders whose notice is being claimed. */
  const claiming = new Set<string>();
  let position: Coordinates | null = null;
  let positionFailure: LocationFailure | null = null;
  let stopWatch: (() => void) | null = null;
  let stopped = false;
  /** Time of the previous check; null before the first. */
  let lastCheck: number | null = null;
  /** Native: the scheduled notifications are reconciled and the app is in the foreground. */
  let ready = !native;
  let reconciling = false;
  /** Native: the app is in the foreground. */
  let active = visible();

  function startWatch(): void {
    if (stopWatch) return;
    stopWatch = watchDevice(
      (coords) => {
        position = coords;
        positionFailure = null;
        check();
      },
      (failure) => {
        positionFailure = failure;
        check();
      },
    );
  }

  function endWatch(): void {
    if (!stopWatch) return;
    const stop = stopWatch;
    stopWatch = null;
    position = null;
    positionFailure = null;
    stop();
  }

  function requestPlan(key: string, stopId: string, coords: Coordinates, departure: string, now: number): void {
    const entry: { at: number; result: PlanResult } = {
      at: now,
      result: 'pending',
    };
    answers.set(key, entry);
    plan({
      fromLat: coords.lat,
      fromLon: coords.lon,
      toStopId: stopId,
      time: departure,
      arriveBy: true,
    })
      .then(
        (answer) =>
          (entry.result = {
            walk: answer.walk ? answer.walk.duration_minutes : null,
          }),
        () => (entry.result = 'failed'),
      )
      .finally(() => {
        if (!stopped) check();
      });
  }

  /**
   * The planning answer for the position and boarding stop; asks again after a move of 100 m (7.3), and once a minute
   * while the last request failed.
   */
  function planFor(stopId: string, coords: Coordinates, departure: string, now: number): PlanResult {
    let current = plans.get(stopId);
    if (!current || distanceM(coords, current.origin) >= REPLAN_DISTANCE_M) {
      const rounded = {
        lat: roundCoordinate(coords.lat),
        lon: roundCoordinate(coords.lon),
      };
      const key = `${rounded.lat},${rounded.lon}|${stopId}`;
      const recent = answers.get(key);
      if (!recent || now - recent.at >= PLAN_REUSE_MS) requestPlan(key, stopId, rounded, departure, now);
      current = { origin: coords, key };
      plans.set(stopId, current);
    } else {
      const recent = answers.get(current.key);
      if (recent?.result === 'failed' && now - recent.at >= PLAN_REUSE_MS) {
        const rounded = {
          lat: roundCoordinate(current.origin.lat),
          lon: roundCoordinate(current.origin.lon),
        };
        requestPlan(current.key, stopId, rounded, departure, now);
      }
    }
    return answers.get(current.key)?.result ?? 'pending';
  }

  function estimated(distance: number): Walk {
    const walk = estimatedWalkMinutes(distance);
    return walk === null ? { walkMinutes: null, walkReason: 'tooFar' } : { walkMinutes: walk, walkReason: 'estimated' };
  }

  /** W of a reminder whose location window may be open; `windowIds` collects the reminders the watch runs for. */
  function walkFor(reminder: Reminder, departure: string, now: number, windowIds: string[]): Walk {
    if (!reminder.useLocation) return { walkMinutes: null, walkReason: 'locationOff' };
    if (now < locationWindowStart(departure, reminder)) return { walkMinutes: null, walkReason: 'waiting' };
    windowIds.push(reminder.id);
    if (!position) {
      return {
        walkMinutes: null,
        walkReason: positionFailure ? 'noLocation' : 'pending',
      };
    }
    const distance = distanceM(position, reminder.boarding);
    if (distance <= AT_STOP_M) return { walkMinutes: 0, walkReason: 'atStop' };
    if (!reminder.boarding.id) return estimated(distance);
    const result = planFor(reminder.boarding.id, position, departure, now);
    if (result === 'pending') return { walkMinutes: null, walkReason: 'pending' };
    if (result === 'failed') return estimated(distance);
    return result.walk === null
      ? { walkMinutes: null, walkReason: 'tooFar' }
      : { walkMinutes: result.walk, walkReason: 'planned' };
  }

  function pollStatuses(reminders: readonly Reminder[], now: number): void {
    const groups = new Map<string, Reminder[]>();
    for (const reminder of reminders) {
      const key = statusKey(reminder);
      if (key) groups.set(key, [...(groups.get(key) ?? []), reminder]);
    }
    for (const key of statuses.keys()) if (!groups.has(key)) statuses.delete(key);
    const pageVisible = visible();
    for (const [key, group] of groups) {
      let entry = statuses.get(key);
      if (!entry) {
        entry = { status: null, requestedAt: null, inFlight: false };
        statuses.set(key, entry);
      }
      if (entry.inFlight) continue;
      const fast = group.some((reminder) => {
        const state = store.states[reminder.id];
        const departure = Date.parse(state?.expectedDeparture ?? reminder.scheduledDeparture);
        const setOff = state ? Date.parse(state.setOff) : departure;
        return (pageVisible && departure - now <= FAST_DEPARTURE_MS) || setOff - now <= FAST_SET_OFF_MS;
      });
      const interval = fast ? STATUS_FAST_MS : STATUS_SLOW_MS;
      if (entry.requestedAt !== null && now - entry.requestedAt < interval) continue;
      const [first] = group;
      const target = entry;
      target.inFlight = true;
      target.requestedAt = now;
      status(first.tripId, {
        fromStopId: first.boarding.id as string,
        at: first.scheduledDeparture,
      })
        .then((answer) => (target.status = answer))
        .catch(() => undefined)
        .finally(() => {
          target.inFlight = false;
          if (!stopped) check();
        });
    }
  }

  function translate(key: string, params: Record<string, unknown>): string {
    return (i18n.global.t as (key: string, params: Record<string, unknown>) => string)(key, params);
  }

  function announceSetOff(reminder: Reminder, state: ReminderState): void {
    announce(
      translate('reminders.announce.setOffNow', {
        time: reminderTime(state.setOff, reminder.boarding.timeZone),
        ride: reminderRide(reminder),
        stop: reminder.boarding.name,
      }),
    );
  }

  /** Claims the notice for this tab (6.9) and delivers it; `then` runs after a delivered notice. */
  function deliver(reminder: Reminder, state: ReminderState, kind: ReminderNoticeKind, then?: () => void): void {
    if (claiming.has(reminder.id)) return;
    claiming.add(reminder.id);
    void store
      .markNotified(reminder.id)
      .then((claimed) => {
        if (claimed && !stopped) notify(reminder, { ...state, notified: true }, kind);
        if (!stopped) {
          const current = store.states[reminder.id];
          if (current) store.setState(reminder.id, { ...current, notified: true });
          then?.();
        }
      })
      .finally(() => claiming.delete(reminder.id));
  }

  function check(): void {
    if (stopped || !ready) return;
    const now = clock.now();
    const previousCheck = lastCheck;
    lastCheck = now;
    const reminders = [...store.reminders];
    pollStatuses(reminders, now);
    const windowIds: string[] = [];
    for (const reminder of reminders) {
      const key = statusKey(reminder);
      const rideStatus = key ? (statuses.get(key)?.status ?? null) : null;
      const departure = departureFromStatus(reminder, rideStatus);
      const d = wholeSeconds(departure.expectedDeparture);
      if (now >= removalTime(departure.expectedDeparture)) {
        store.remove(reminder.id);
        continue;
      }
      const notified = store.isNotified(reminder);
      const previous = store.states[reminder.id];
      let walk: Walk;
      let setOff: string;
      if (notified && previous) {
        walk = {
          walkMinutes: previous.walkMinutes,
          walkReason: previous.walkReason,
        };
        setOff = previous.setOff;
      } else {
        walk =
          notified || now >= d
            ? {
                walkMinutes: null,
                walkReason: reminder.useLocation ? 'noLocation' : 'locationOff',
              }
            : walkFor(reminder, departure.expectedDeparture, now, windowIds);
        setOff = setOffTime(departure.expectedDeparture, walk.walkMinutes, reminder);
      }
      const cancelled = statusCancelled(rideStatus);
      const state: ReminderState = {
        ...departure,
        ...walk,
        setOff,
        cancelled,
        notified,
      };
      if (!sameState(previous, state)) store.setState(reminder.id, state);

      const settings = settingsKey(reminder);
      const sameSettings = settingsSeen.get(reminder.id) === settings;
      settingsSeen.set(reminder.id, settings);
      if (
        previous &&
        sameSettings &&
        !notified &&
        !previous.notified &&
        previous.walkReason !== 'pending' &&
        state.walkReason !== 'pending' &&
        Math.abs(Date.parse(previous.setOff) - Date.parse(setOff)) >= MINUTE_MS
      ) {
        announceSetOff(reminder, state);
      }

      const s = wholeSeconds(setOff);
      if (cancelled) {
        if (!notified && now < d) deliver(reminder, state, 'cancelled', () => store.remove(reminder.id));
        else store.remove(reminder.id);
      } else if (statusDeparted(rideStatus)) {
        if (!notified && now >= s) deliver(reminder, state, 'missed', () => store.remove(reminder.id));
        else store.remove(reminder.id);
      } else if (!notified && now >= s) {
        // With S = D the first check at S is also at D: the page ran when S came, so it is still on time.
        const ranAtSetOff = previousCheck !== null && previousCheck < s && now - previousCheck <= RUNNING_GAP_MS;
        deliver(reminder, state, now < d || ranAtSetOff ? 'getMoving' : 'missed');
      }
    }
    const ids = new Set(reminders.map((reminder) => reminder.id));
    for (const id of settingsSeen.keys()) if (!ids.has(id)) settingsSeen.delete(id);
    for (const [key, answer] of answers) {
      const inUse = [...plans.values()].some((entry) => entry.key === key);
      if (!inUse && now - answer.at >= PLAN_REUSE_MS) answers.delete(key);
    }
    if (windowIds.length > 0) startWatch();
    else endWatch();
    const reading = stopWatch !== null && !(positionFailure && NO_POSITION.has(positionFailure));
    store.setLocationIds(reading ? windowIds : []);
    if (native) native.plan(nativeNotices());
  }

  /**
   * The notification each reminder should have: at S with the "Get moving" texts; none for a cancelled ride. S is
   * provisional while the position is pending or the ride status has not been loaded in this run.
   */
  function nativeNotices(): NativeNotice[] {
    const notices: NativeNotice[] = [];
    for (const reminder of store.reminders) {
      const state = store.states[reminder.id];
      if (!state || state.cancelled) continue;
      const texts = reminderTexts(reminder, state, 'getMoving');
      const key = statusKey(reminder);
      notices.push({
        reminderId: reminder.id,
        at: state.setOff,
        title: texts.title,
        body: texts.body,
        loud: reminder.loudAlarm,
        path: reminderPath(reminder),
        notified: state.notified || store.isNotified(reminder),
        provisional: state.walkReason === 'pending' || (key !== null && !statuses.get(key)?.status),
      });
    }
    return notices;
  }

  /** Marks the reminders whose native notification was delivered as notified, without a second notice. */
  async function markDelivered(ids: readonly string[]): Promise<void> {
    await Promise.all(
      ids.map(async (id) => {
        const reminder = store.reminders.find((entry) => entry.id === id);
        if (!reminder || store.isNotified(reminder)) return;
        await store.markNotified(id);
        const current = store.states[id];
        if (current) store.setState(id, { ...current, notified: true });
      }),
    );
  }

  /** Native: reconciles the scheduled notifications, then checks; no check runs before it ends. */
  function reconcile(): void {
    if (!native || stopped) return;
    ready = false;
    if (reconciling) return;
    reconciling = true;
    const reminders = store.reminders.map((reminder) => ({ id: reminder.id, path: reminderPath(reminder) }));
    void native
      .reconcile(reminders)
      .then(markDelivered)
      .catch(() => undefined)
      .finally(() => {
        reconciling = false;
        if (stopped) return;
        ready = active;
        if (ready) check();
      });
  }

  /** Native: the scheduled "Get moving" notification of a reminder arrived. */
  function onReceived(id: string): void {
    const reminder = store.reminders.find((entry) => entry.id === id);
    if (!reminder || store.isNotified(reminder)) return;
    const state = store.states[id];
    // In the foreground the notice runs as in the browser (a loud alarm's banner and sound); the notification is it.
    if (ready && visible() && state) deliver(reminder, state, 'getMoving');
    else void markDelivered([id]);
  }

  /** Native: in the foreground the engine reconciles and runs; in the background it reads no position. */
  function onActive(foreground: boolean): void {
    active = foreground;
    if (foreground) {
      reconcile();
      return;
    }
    ready = false;
    endWatch();
    store.setLocationIds([]);
  }

  const stopTimer = clock.every(CHECK_INTERVAL_MS, check);
  const onVisible = (): void => {
    if (native) onActive(visible());
    else if (visible()) check();
  };
  const events = ['pageshow', 'focus'] as const;
  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', check);
    for (const name of events) window.addEventListener(name, check);
  }
  const stopWatching = watch(
    () => store.reminders,
    () => check(),
  );
  const stopNative = native?.start({ onReceived, onActive }) ?? null;
  if (native) reconcile();
  else check();

  onScopeDispose(() => {
    stopped = true;
    stopTimer();
    stopWatching();
    stopNative?.();
    endWatch();
    store.setLocationIds([]);
    if (typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('resume', check);
      for (const name of events) window.removeEventListener(name, check);
    }
  });

  return { check };
}
