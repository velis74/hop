import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { type Leg, type LegStop, TRANSPORT_MODES, type TransportMode } from '../api/hopwatch-api';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { usableZone, zonedIso } from '../journeys/model';
import type { JourneyLegStop, RideLeg } from '../journeys/types';
import { removalTime } from '../reminders/schedule';
import {
  ALARM_SOUNDS,
  type AlarmSound,
  type Reminder,
  type ReminderSettings,
  type ReminderSource,
  type ReminderState,
  type ReminderStop,
} from '../reminders/types';

export const REMINDERS_KEY = 'hopwatch.reminders';
export const REMINDER_DEFAULTS_KEY = 'hopwatch.reminderDefaults';
/** Notified ids of read-only reminders with their removal times (ms), shared by the tabs. */
export const REMINDER_CLAIMS_KEY = 'hopwatch.reminderClaims';
/** The storage format this version of the app reads and writes. */
export const REMINDERS_VERSION = 1;
export const MAX_REMINDERS = 20;
/** Name of the Web Lock and of the `BroadcastChannel` that keep two tabs from notifying the same reminder. */
export const REMINDERS_CHANNEL = 'hopwatch.reminders';
export const MAX_MINUTES_BEFORE = 60;
export const MAX_RESERVE_PERCENT = 100;

export const DEFAULT_REMINDER_SETTINGS: Readonly<ReminderSettings> = Object.freeze({
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: false,
  loudAlarm: false,
  sound: 'chime',
});

export interface StoredReminders {
  version: number;
  reminders: Reminder[];
}

export interface StoredReminderDefaults {
  version: number;
  settings: ReminderSettings;
}

/** What `save` takes: a reminder without its id and notification time; `id` updates that reminder. */
export interface ReminderInput extends ReminderSettings {
  id?: string;
  source: ReminderSource;
  tripId: string;
  mode: TransportMode;
  line: string | null;
  boarding: ReminderStop;
  scheduledDeparture: string;
}

export type SaveReminderResult = 'saved' | 'full' | 'readOnly' | 'noRoom';
export type ReminderDefaultsResult = 'saved' | 'readOnly' | 'noRoom';

/** A message on the `BroadcastChannel` of {@link REMINDERS_CHANNEL}. */
export interface ReminderChannelMessage {
  type: 'notified';
  id: string;
}

/** The boarding stop of a reminder from a planner leg's stop or a stored journey leg's stop. */
export function reminderStopOfLeg(stop: LegStop | JourneyLegStop): ReminderStop {
  const zone = 'timeZone' in stop ? stop.timeZone : stop.time_zone;
  return {
    id: stop.id || null,
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    timeZone: usableZone(zone) ?? null,
  };
}

/** The reminder of a route card's connection, for its first ride `leg` (9.1). */
export function routeReminderInput(routeId: string, leg: Leg, settings: ReminderSettings): ReminderInput {
  if (leg.mode === 'walk' || !leg.trip_id) throw new Error('A route reminder needs a ride with a trip id.');
  return {
    source: { kind: 'route', routeId },
    tripId: leg.trip_id,
    mode: leg.mode,
    line: leg.line,
    boarding: reminderStopOfLeg(leg.from),
    scheduledDeparture: zonedIso(leg.from.scheduled, leg.from.time_zone),
    ...settingsOf(settings),
  };
}

/** The reminder of a ride of a journey (9.2). */
export function journeyReminderInput(journeyId: string, ride: RideLeg, settings: ReminderSettings): ReminderInput {
  return {
    source: { kind: 'journey', journeyId, rideId: ride.id },
    tripId: ride.tripId,
    mode: ride.mode,
    line: ride.line,
    boarding: reminderStopOfLeg(ride.from),
    scheduledDeparture: ride.scheduledDeparture,
    ...settingsOf(settings),
  };
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function stringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function parsableTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** Whether `value` is a valid "Minutes before": an integer 0–60. */
export function validMinutesBefore(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_MINUTES_BEFORE;
}

/** Whether `value` is a valid reserve percentage: an integer 0–100. */
export function validReservePercent(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_RESERVE_PERCENT;
}

function validSound(value: unknown): value is AlarmSound {
  return (ALARM_SOUNDS as readonly unknown[]).includes(value);
}

function toSource(value: unknown): ReminderSource | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  if (source.kind === 'route' && nonEmptyString(source.routeId)) return { kind: 'route', routeId: source.routeId };
  if (source.kind === 'journey' && nonEmptyString(source.journeyId) && nonEmptyString(source.rideId)) {
    return {
      kind: 'journey',
      journeyId: source.journeyId,
      rideId: source.rideId,
    };
  }
  return null;
}

function toStop(value: unknown): ReminderStop | null {
  if (!value || typeof value !== 'object') return null;
  const stop = value as Record<string, unknown>;
  if (
    !(stop.id === null || nonEmptyString(stop.id)) ||
    typeof stop.name !== 'string' ||
    !finiteNumber(stop.lat) ||
    !finiteNumber(stop.lon) ||
    !(stop.timeZone === null || nonEmptyString(stop.timeZone))
  ) {
    return null;
  }
  return {
    id: stop.id,
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    timeZone: stop.timeZone,
  };
}

function toReminder(value: unknown): Reminder | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  const source = toSource(entry.source);
  const boarding = toStop(entry.boarding);
  if (
    !source ||
    !boarding ||
    !nonEmptyString(entry.id) ||
    !nonEmptyString(entry.tripId) ||
    !(TRANSPORT_MODES as readonly unknown[]).includes(entry.mode) ||
    !stringOrNull(entry.line) ||
    !parsableTime(entry.scheduledDeparture) ||
    !(entry.notifiedAt === null || parsableTime(entry.notifiedAt)) ||
    !validMinutesBefore(entry.minutesBefore) ||
    !validReservePercent(entry.reservePercent) ||
    typeof entry.useLocation !== 'boolean' ||
    typeof entry.loudAlarm !== 'boolean' ||
    !validSound(entry.sound)
  ) {
    return null;
  }
  return {
    id: entry.id,
    source,
    tripId: entry.tripId,
    mode: entry.mode as TransportMode,
    line: entry.line,
    boarding,
    scheduledDeparture: entry.scheduledDeparture,
    notifiedAt: entry.notifiedAt,
    minutesBefore: entry.minutesBefore,
    reservePercent: entry.reservePercent,
    useLocation: entry.useLocation,
    loudAlarm: entry.loudAlarm,
    sound: entry.sound,
  };
}

function parseJson(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The reminders of a stored value. Malformed entries, repeated ids and entries after the 20th are dropped; a value
 * that is not JSON or not an object with an array `reminders` reads as no reminders.
 */
export function parseReminders(raw: string | null): StoredReminders {
  const value = parseJson(raw);
  if (!value || !Array.isArray(value.reminders)) return { version: REMINDERS_VERSION, reminders: [] };
  const version = finiteNumber(value.version) ? value.version : REMINDERS_VERSION;
  const reminders: Reminder[] = [];
  for (const entry of value.reminders) {
    const reminder = toReminder(entry);
    if (!reminder || reminders.some((other) => other.id === reminder.id)) continue;
    reminders.push(reminder);
    if (reminders.length === MAX_REMINDERS) break;
  }
  return { version, reminders };
}

/** The defaults of a stored value; a missing or malformed value, and each malformed field, reads as the default. */
export function parseReminderDefaults(raw: string | null): StoredReminderDefaults {
  const value = parseJson(raw) ?? {};
  const settings: ReminderSettings = {
    minutesBefore: validMinutesBefore(value.minutesBefore)
      ? value.minutesBefore
      : DEFAULT_REMINDER_SETTINGS.minutesBefore,
    reservePercent: validReservePercent(value.reservePercent)
      ? value.reservePercent
      : DEFAULT_REMINDER_SETTINGS.reservePercent,
    useLocation: typeof value.useLocation === 'boolean' ? value.useLocation : DEFAULT_REMINDER_SETTINGS.useLocation,
    loudAlarm: typeof value.loudAlarm === 'boolean' ? value.loudAlarm : DEFAULT_REMINDER_SETTINGS.loudAlarm,
    sound: validSound(value.sound) ? value.sound : DEFAULT_REMINDER_SETTINGS.sound,
  };
  return {
    version: finiteNumber(value.version) ? value.version : REMINDERS_VERSION,
    settings,
  };
}

function settingsOf(value: ReminderSettings): ReminderSettings {
  return {
    minutesBefore: value.minutesBefore,
    reservePercent: value.reservePercent,
    useLocation: value.useLocation,
    loudAlarm: value.loudAlarm,
    sound: value.sound,
  };
}

function sameStop(a: ReminderStop, b: ReminderStop): boolean {
  return a.id === b.id && a.name === b.name && a.lat === b.lat && a.lon === b.lon;
}

function sameTime(a: string, b: string): boolean {
  return Date.parse(a) === Date.parse(b);
}

/** Whether `reminder` is the one of `input`: the same id, else the same route connection or journey ride. */
function matches(reminder: Reminder, input: ReminderInput): boolean {
  if (input.id) return reminder.id === input.id;
  const { source } = input;
  if (source.kind === 'route') {
    return (
      reminder.source.kind === 'route' &&
      reminder.source.routeId === source.routeId &&
      reminder.tripId === input.tripId &&
      sameTime(reminder.scheduledDeparture, input.scheduledDeparture)
    );
  }
  return (
    reminder.source.kind === 'journey' &&
    reminder.source.journeyId === source.journeyId &&
    reminder.source.rideId === source.rideId
  );
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

type WriteOutcome = 'written' | 'memory' | 'noRoom';

/**
 * The "Get moving" reminders and their defaults, kept on the device, and their live states (kept in memory). Every
 * change reads the stored value again, applies the change and writes the result; a change in another tab reloads it.
 */
export const useRemindersStore = defineStore('reminders', () => {
  /** The values while device storage is unavailable; they then last for the page load. */
  let memory: StoredReminders | null = null;
  let defaultsMemory: StoredReminderDefaults | null = null;
  /** Ids of reminders that notified in this page load, here or in another tab. */
  const notifiedHere = new Set<string>();
  /** Ids of read-only reminders removed during this page load (a read-only value is never written). */
  const hidden = new Set<string>();

  function read(): StoredReminders {
    const raw = readDeviceValue(REMINDERS_KEY);
    const value = raw === null && memory ? memory : parseReminders(raw);
    if (hidden.size === 0) return value;
    return {
      ...value,
      reminders: value.reminders.filter((reminder) => !hidden.has(reminder.id)),
    };
  }

  function readDefaults(): StoredReminderDefaults {
    const raw = readDeviceValue(REMINDER_DEFAULTS_KEY);
    return raw === null && defaultsMemory ? defaultsMemory : parseReminderDefaults(raw);
  }

  const stored = ref<StoredReminders>(read());
  const storedDefaults = ref<StoredReminderDefaults>(readDefaults());
  /** Live values of the reminders by id, written by the reminder engine. */
  const states = ref<Record<string, ReminderState>>({});
  /** Ids of the reminders the position watch runs for, written by the reminder engine. */
  const locationIds = ref<string[]>([]);

  const reminders = computed(() => stored.value.reminders);
  const defaults = computed(() => storedDefaults.value.settings);
  /** The reminders were written by a newer version of the app; they are shown and notified, never written. */
  const readOnly = computed(() => stored.value.version > REMINDERS_VERSION);
  /** The defaults were written by a newer version of the app; they are shown and never written. */
  const defaultsReadOnly = computed(() => storedDefaults.value.version > REMINDERS_VERSION);
  /** Number of reminders the position watch runs for. */
  const locationInUse = computed(() => locationIds.value.length);

  function reload(): void {
    stored.value = read();
    storedDefaults.value = readDefaults();
  }

  function write<T>(key: string, value: T, setMemory: (value: T | null) => void): WriteOutcome {
    const text = JSON.stringify(value);
    const previous = readDeviceValue(key);
    const outcome = writeDeviceValue(key, text);
    if (outcome === 'written' && readDeviceValue(key) === text) {
      setMemory(null);
      return 'written';
    }
    // A stored previous value or a quota error means the storage works and has no room.
    if (previous !== null || outcome === 'full') {
      if (previous !== null && readDeviceValue(key) !== previous) writeDeviceValue(key, previous);
      return 'noRoom';
    }
    setMemory(value);
    return 'memory';
  }

  /** Applies `apply` to the reminders stored now and writes the result; null when the value is read-only. */
  function change(apply: (current: Reminder[]) => Reminder[] | null): WriteOutcome | 'unchanged' | null {
    const current = read();
    stored.value = current;
    if (current.version > REMINDERS_VERSION) return null;
    const next = apply(current.reminders);
    if (!next) return 'unchanged';
    const value: StoredReminders = {
      version: REMINDERS_VERSION,
      reminders: next,
    };
    const outcome = write(REMINDERS_KEY, value, (kept) => (memory = kept));
    if (outcome !== 'noRoom') stored.value = value;
    return outcome;
  }

  function forgetState(ids: Iterable<string>): void {
    const next = { ...states.value };
    let changed = false;
    for (const id of ids) {
      if (id in next) {
        delete next[id];
        changed = true;
      }
    }
    if (changed) states.value = next;
  }

  /** Removes the reminders for which `drop` is true; a read-only value only hides them for this page load. */
  function removeWhere(drop: (reminder: Reminder) => boolean): boolean {
    const ids = read()
      .reminders.filter(drop)
      .map((reminder) => reminder.id);
    if (ids.length === 0) return false;
    if (readOnly.value) {
      for (const id of ids) hidden.add(id);
      stored.value = read();
      forgetState(ids);
      return true;
    }
    const outcome = change((current) => current.filter((reminder) => !ids.includes(reminder.id)));
    if (outcome === 'written' || outcome === 'memory') forgetState(ids);
    return outcome === 'written' || outcome === 'memory';
  }

  /** The reminder of a route card's connection: route, trip and scheduled departure. */
  function forRoute(routeId: string, tripId: string, scheduledDeparture: string): Reminder | null {
    return (
      stored.value.reminders.find(
        (reminder) =>
          reminder.source.kind === 'route' &&
          reminder.source.routeId === routeId &&
          reminder.tripId === tripId &&
          sameTime(reminder.scheduledDeparture, scheduledDeparture),
      ) ?? null
    );
  }

  /** The reminder of a ride of a journey. */
  function forRide(journeyId: string, rideId: string): Reminder | null {
    return (
      stored.value.reminders.find(
        (reminder) =>
          reminder.source.kind === 'journey' &&
          reminder.source.journeyId === journeyId &&
          reminder.source.rideId === rideId,
      ) ?? null
    );
  }

  /**
   * Stores a new reminder, or updates the one of the same connection or ride (or of `input.id`). An update keeps
   * `notifiedAt` only when the scheduled departure and the boarding stop are unchanged.
   */
  function save(input: ReminderInput): SaveReminderResult {
    let result: SaveReminderResult = 'saved';
    let resetId: string | null = null;
    const outcome = change((current) => {
      const index = current.findIndex((reminder) => matches(reminder, input));
      const existing = index >= 0 ? current[index] : null;
      if (!existing && current.length >= MAX_REMINDERS) {
        result = 'full';
        return null;
      }
      const keepNotified =
        !!existing &&
        sameTime(existing.scheduledDeparture, input.scheduledDeparture) &&
        sameStop(existing.boarding, input.boarding);
      const reminder: Reminder = {
        id: existing?.id ?? newId(),
        source: { ...input.source },
        tripId: input.tripId,
        mode: input.mode,
        line: input.line,
        boarding: { ...input.boarding },
        scheduledDeparture: input.scheduledDeparture,
        notifiedAt: keepNotified ? (existing?.notifiedAt ?? null) : null,
        ...settingsOf(input),
      };
      if (existing && !keepNotified) resetId = existing.id;
      if (!existing) return [...current, reminder];
      return current.map((entry, position) => (position === index ? reminder : entry));
    });
    if (outcome === null) return 'readOnly';
    if (outcome === 'noRoom') return 'noRoom';
    if (resetId) {
      notifiedHere.delete(resetId);
      forgetState([resetId]);
    }
    return result;
  }

  function remove(id: string): boolean {
    return removeWhere((reminder) => reminder.id === id);
  }

  /** Removes the reminders of a route of My routes. */
  function removeForRoute(routeId: string): boolean {
    return removeWhere((reminder) => reminder.source.kind === 'route' && reminder.source.routeId === routeId);
  }

  /** Removes the reminders of a journey, except those of the rides in `keepRideIds`. */
  function removeForJourney(journeyId: string, keepRideIds?: Iterable<string>): boolean {
    const keep = new Set(keepRideIds ?? []);
    return removeWhere(
      (reminder) =>
        reminder.source.kind === 'journey' &&
        reminder.source.journeyId === journeyId &&
        !keep.has(reminder.source.rideId),
    );
  }

  /**
   * Follows a changed scheduled departure or boarding stop of a journey ride; a change resets `notifiedAt`. False when
   * nothing changed.
   */
  function updateForRide(
    journeyId: string,
    rideId: string,
    ride: { scheduledDeparture: string; boarding: ReminderStop },
  ): boolean {
    let resetId: string | null = null;
    const outcome = change((current) => {
      const index = current.findIndex(
        (reminder) =>
          reminder.source.kind === 'journey' &&
          reminder.source.journeyId === journeyId &&
          reminder.source.rideId === rideId,
      );
      if (index < 0) return null;
      const existing = current[index];
      if (
        sameTime(existing.scheduledDeparture, ride.scheduledDeparture) &&
        sameStop(existing.boarding, ride.boarding)
      ) {
        return null;
      }
      resetId = existing.id;
      const updated: Reminder = {
        ...existing,
        scheduledDeparture: ride.scheduledDeparture,
        boarding: { ...ride.boarding },
        notifiedAt: null,
      };
      return current.map((entry, position) => (position === index ? updated : entry));
    });
    if (resetId && (outcome === 'written' || outcome === 'memory')) {
      notifiedHere.delete(resetId);
      forgetState([resetId]);
      return true;
    }
    return false;
  }

  /** "Stop using my location": "Use my location" off on every reminder. False for a read-only value. */
  function stopUsingLocation(): boolean {
    const outcome = change((current) =>
      current.some((reminder) => reminder.useLocation)
        ? current.map((reminder) => ({ ...reminder, useLocation: false }))
        : null,
    );
    return outcome !== null && outcome !== 'noRoom';
  }

  /** Stores the defaults for new reminders. */
  function setDefaults(settings: ReminderSettings): ReminderDefaultsResult {
    const current = readDefaults();
    storedDefaults.value = current;
    if (current.version > REMINDERS_VERSION) return 'readOnly';
    const next: StoredReminderDefaults = {
      version: REMINDERS_VERSION,
      settings: settingsOf(settings),
    };
    const value = { version: REMINDERS_VERSION, ...next.settings };
    const outcome = write(REMINDER_DEFAULTS_KEY, value, (kept) => (defaultsMemory = kept ? next : null));
    if (outcome === 'noRoom') return 'noRoom';
    storedDefaults.value = next;
    return 'saved';
  }

  /** Whether the reminder notified: `notifiedAt` is set, or it notified in this page load (here or another tab). */
  function isNotified(reminder: Reminder): boolean {
    return reminder.notifiedAt !== null || notifiedHere.has(reminder.id);
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(REMINDERS_CHANNEL);
      channel.onmessage = (event: MessageEvent<ReminderChannelMessage>) => {
        if (event.data?.type !== 'notified' || typeof event.data.id !== 'string') return;
        notifiedHere.add(event.data.id);
        const state = states.value[event.data.id];
        if (state)
          states.value = {
            ...states.value,
            [event.data.id]: { ...state, notified: true },
          };
      };
    } catch {
      channel = null;
    }
  }

  /** The unexpired notified ids of read-only reminders, by removal time. */
  function readClaims(now: number): Record<string, number> {
    let value: unknown;
    try {
      value = JSON.parse(readDeviceValue(REMINDER_CLAIMS_KEY) ?? 'null');
    } catch {
      value = null;
    }
    const claims: Record<string, number> = {};
    if (value && typeof value === 'object') {
      for (const [id, until] of Object.entries(value)) if (finiteNumber(until) && until > now) claims[id] = until;
    }
    return claims;
  }

  function claim(id: string): boolean {
    const current = read();
    stored.value = current;
    const reminder = current.reminders.find((entry) => entry.id === id);
    if (!reminder || isNotified(reminder)) return false;
    if (current.version <= REMINDERS_VERSION) {
      notifiedHere.add(id);
      const notifiedAt = new Date().toISOString();
      change((reminders) => reminders.map((entry) => (entry.id === id ? { ...entry, notifiedAt } : entry)));
    } else {
      // A read-only value is never written: the claim goes to its own key, read by the next tab inside the lock.
      const now = Date.now();
      const claims = readClaims(now);
      notifiedHere.add(id);
      if (id in claims) return false;
      writeDeviceValue(
        REMINDER_CLAIMS_KEY,
        JSON.stringify({
          ...claims,
          [id]: removalTime(reminder.scheduledDeparture),
        }),
      );
    }
    channel?.postMessage({
      type: 'notified',
      id,
    } satisfies ReminderChannelMessage);
    return true;
  }

  /**
   * Claims the notification of the reminder `id` for this tab, inside the Web Lock when the browser has it: true when
   * neither this nor another tab has notified it; it then counts as notified everywhere.
   */
  async function markNotified(id: string): Promise<boolean> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks?.request) return locks.request(REMINDERS_CHANNEL, () => claim(id));
    return claim(id);
  }

  /** Removes the reminders whose departure plus an hour has passed by the scheduled departure. */
  function removeExpired(now: number = Date.now()): boolean {
    return removeWhere((reminder) => now >= removalTime(reminder.scheduledDeparture));
  }

  function setLocationIds(ids: string[]): void {
    if (ids.length !== locationIds.value.length || ids.some((id, index) => locationIds.value[index] !== id)) {
      locationIds.value = ids;
    }
  }

  function setState(id: string, state: ReminderState | null): void {
    if (state === null) forgetState([id]);
    else states.value = { ...states.value, [id]: state };
  }

  removeExpired();

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === REMINDERS_KEY || event.key === REMINDER_DEFAULTS_KEY) reload();
    });
  }

  return {
    stored,
    reminders,
    defaults,
    readOnly,
    defaultsReadOnly,
    states,
    locationInUse,
    forRoute,
    forRide,
    reload,
    save,
    remove,
    removeForRoute,
    removeForJourney,
    updateForRide,
    stopUsingLocation,
    setDefaults,
    markNotified,
    isNotified,
    removeExpired,
    setLocationIds,
    setState,
  };
});
