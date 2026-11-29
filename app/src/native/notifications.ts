import { readonly, type Ref, ref, watch } from 'vue';

import { readDeviceValue, writeDeviceValue } from '../device-storage';
import i18n from '../i18n';

import { ALARM_CHANNEL_ID, ensureAlarmChannel, IOS_SOUND, REMINDER_CHANNEL_ID } from './hopwatch-alarm';
import { isNative, nativePlatform } from './platform';

/** Device storage key of the scheduled "Get moving" notifications and the id counter. */
export const NATIVE_NOTIFICATIONS_KEY = 'hopwatch.nativeNotifications';
/** The storage format this version of the app reads and writes. */
export const NATIVE_NOTIFICATIONS_VERSION = 1;
/** The largest notification id; the counter wraps to 1 after it. */
export const MAX_NOTIFICATION_ID = 2 ** 31 - 1;
/** How long after S the scheduled notification may take to arrive before the notice is posted at once. */
export const DELIVERY_GRACE_MS = 5000;
/** A notification that could not be scheduled is tried again with the same values after this long. */
export const RETRY_MS = 60 * 1000;

export type NativeNoticeKind = 'getMoving' | 'cancelled';

/** The `extra` of every notification of the app. */
export interface NativeNotificationExtra {
  reminderId: string;
  /** The page the notification opens. */
  path: string;
  kind: NativeNoticeKind;
}

/** The "Get moving" notification a reminder should have, as the engine computed it last. */
export interface NativeNotice {
  reminderId: string;
  /** S, ISO 8601. */
  at: string;
  title: string;
  body: string;
  loud: boolean;
  path: string;
  /** The reminder has notified: nothing is scheduled for it, a recorded notification stays. */
  notified?: boolean;
  /** S is computed without the position or the ride status yet: a recorded notification stays as it is. */
  provisional?: boolean;
}

/** A notification scheduled for a reminder. */
export interface NativeNotificationRecord {
  id: number;
  /** S, ISO 8601. */
  at: string;
  title: string;
  body: string;
  loud: boolean;
  /** Scheduled as an exact alarm (always true on iOS). */
  exact: boolean;
}

interface StoredNotifications {
  version: number;
  nextId: number;
  records: Record<string, NativeNotificationRecord>;
}

/** The notification permission: granted, denied, or not decided yet. */
export type NativePermission = 'granted' | 'denied' | 'prompt';

/* ---- The local notifications plugin (the part the app uses) ---- */

type PermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';

interface NotificationSchema {
  id: number;
  title: string;
  body: string;
  largeBody?: string;
  schedule?: { at: Date; allowWhileIdle: boolean };
  extra: NativeNotificationExtra;
  foreground: boolean;
  channelId?: string;
  isExactNotification?: boolean;
  sound?: string;
  interruptionLevel?: 'active' | 'timeSensitive';
}

interface ListedNotification {
  id: number;
  extra?: unknown;
}

interface ListenerHandle {
  remove(): Promise<void>;
}

interface LocalNotificationsApi {
  schedule(options: {
    notifications: NotificationSchema[];
  }): Promise<{ notifications: { id: number }[]; warning?: { code: string; message: string } }>;
  cancel(options: { notifications: { id: number }[] }): Promise<void>;
  getAll(options: { state: 'SCHEDULED' }): Promise<{ notifications: ListedNotification[] }>;
  getDeliveredNotifications(): Promise<{ notifications: ListedNotification[] }>;
  checkPermissions(): Promise<{ display: PermissionState }>;
  requestPermissions(): Promise<{ display: PermissionState }>;
  checkExactNotificationSetting(): Promise<{ exact_alarm: PermissionState }>;
  changeExactNotificationSetting(): Promise<{ exact_alarm: PermissionState }>;
  createChannel(channel: {
    id: string;
    name: string;
    description: string;
    importance: 4;
    visibility: 0;
    vibration: boolean;
  }): Promise<void>;
  addListener(
    event: 'localNotificationReceived',
    listener: (notification: ListedNotification) => void,
  ): Promise<ListenerHandle>;
  addListener(
    event: 'localNotificationActionPerformed',
    listener: (action: { notification: ListedNotification }) => void,
  ): Promise<ListenerHandle>;
}

interface AppApi {
  addListener(event: 'appStateChange', listener: (state: { isActive: boolean }) => void): Promise<ListenerHandle>;
}

// Wrapped in an object: a plugin proxy answers every property, `then` included, so a promise must not resolve to it.
let notificationsPlugin: Promise<{ api: LocalNotificationsApi }> | undefined;
let appPlugin: Promise<{ api: AppApi }> | undefined;

function plugin(): Promise<{ api: LocalNotificationsApi }> {
  notificationsPlugin ??= import('@capacitor/local-notifications').then(({ LocalNotifications }) => ({
    api: LocalNotifications as unknown as LocalNotificationsApi,
  }));
  return notificationsPlugin;
}

function app(): Promise<{ api: AppApi }> {
  appPlugin ??= import('@capacitor/app').then(({ App }) => ({ api: App as unknown as AppApi }));
  return appPlugin;
}

/* ---- State ---- */

const permission = ref<NativePermission | null>(null);
/** The notification permission as last read; null before the first read and on the web. */
export const nativeNotificationPermission: Readonly<Ref<NativePermission | null>> = readonly(permission);

const exactAlarms = ref<boolean | null>(null);
/** Android: whether exact alarms are allowed, as last read; null before the first read and on iOS and the web. */
export const nativeExactAlarms: Readonly<Ref<boolean | null>> = readonly(exactAlarms);

const failed = ref<readonly string[]>([]);
/** Ids of the reminders whose notification could not be scheduled. */
export const nativeScheduleFailed: Readonly<Ref<readonly string[]>> = readonly(failed);

/** Reminders whose notification arrived (`localNotificationReceived`) during this run of the app. */
const received = new Set<string>();
const receivedWaiters = new Map<string, Set<() => void>>();
/** The last attempt to schedule a reminder's notification that did not produce one: its values and time. */
const attempts = new Map<string, { key: string; at: number }>();
let reconciledOnce = false;
let lastPlan: NativeNotice[] | null = null;

function setPermission(state: PermissionState): void {
  const next: NativePermission = state === 'granted' || state === 'denied' ? state : 'prompt';
  if (permission.value !== next) attempts.clear();
  permission.value = next;
}

function setExact(granted: boolean): void {
  if (exactAlarms.value !== granted) attempts.clear();
  exactAlarms.value = granted;
}

function setFailed(reminderId: string, value: boolean): void {
  const has = failed.value.includes(reminderId);
  if (value && !has) failed.value = [...failed.value, reminderId];
  else if (!value && has) failed.value = failed.value.filter((id) => id !== reminderId);
}

function markReceived(reminderId: string): void {
  received.add(reminderId);
  for (const wake of receivedWaiters.get(reminderId) ?? []) wake();
  receivedWaiters.delete(reminderId);
}

/* ---- Stored records ---- */

function validRecord(value: unknown): value is NativeNotificationRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    Number.isInteger(record.id) &&
    (record.id as number) >= 1 &&
    (record.id as number) <= MAX_NOTIFICATION_ID &&
    typeof record.at === 'string' &&
    !Number.isNaN(Date.parse(record.at)) &&
    typeof record.title === 'string' &&
    typeof record.body === 'string' &&
    typeof record.loud === 'boolean' &&
    typeof record.exact === 'boolean'
  );
}

/** The stored records; a missing or malformed value reads as none, a malformed record is dropped. */
export function readNativeNotifications(): StoredNotifications {
  let value: unknown;
  try {
    value = JSON.parse(readDeviceValue(NATIVE_NOTIFICATIONS_KEY) ?? 'null');
  } catch {
    value = null;
  }
  const stored: StoredNotifications = { version: NATIVE_NOTIFICATIONS_VERSION, nextId: 1, records: {} };
  if (!value || typeof value !== 'object') return stored;
  const entry = value as Record<string, unknown>;
  if (
    Number.isInteger(entry.nextId) &&
    (entry.nextId as number) >= 1 &&
    (entry.nextId as number) <= MAX_NOTIFICATION_ID
  )
    stored.nextId = entry.nextId as number;
  if (entry.records && typeof entry.records === 'object') {
    for (const [reminderId, record] of Object.entries(entry.records)) {
      if (validRecord(record)) stored.records[reminderId] = { ...record };
    }
  }
  return stored;
}

function writeStored(stored: StoredNotifications): void {
  writeDeviceValue(NATIVE_NOTIFICATIONS_KEY, JSON.stringify(stored));
}

/** The next id of the counter that no record uses; advances the counter. */
function nextId(stored: StoredNotifications): number {
  const used = new Set(Object.values(stored.records).map((record) => record.id));
  let id = stored.nextId;
  while (used.has(id)) id = id >= MAX_NOTIFICATION_ID ? 1 : id + 1;
  stored.nextId = id >= MAX_NOTIFICATION_ID ? 1 : id + 1;
  return id;
}

/* ---- Plugin calls, one at a time ---- */

let queue: Promise<unknown> = Promise.resolve();

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

let channels: Promise<boolean> | null = null;

function channelText(key: string): string {
  return (i18n.global.t as (key: string) => string)(key);
}

/**
 * Android: creates both channels in the current language, once per run and language; false when that failed (a
 * notification on a missing channel does not come). iOS: true.
 */
function ensureChannels(api: LocalNotificationsApi): Promise<boolean> {
  if (nativePlatform() !== 'android') return Promise.resolve(true);
  channels ??= (async () => {
    await api.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: channelText('reminders.channels.reminders'),
      description: channelText('reminders.channels.remindersDescription'),
      importance: 4,
      visibility: 0,
      vibration: true,
    });
    await ensureAlarmChannel({
      name: channelText('reminders.channels.alarm'),
      description: channelText('reminders.channels.alarmDescription'),
    });
    return true;
  })().catch(() => {
    channels = null;
    return false;
  });
  return channels;
}

function idsOf(list: { notifications: ListedNotification[] }): Set<number> {
  return new Set(list.notifications.map((notification) => notification.id));
}

function extraOf(notification: ListedNotification): Partial<NativeNotificationExtra> {
  const extra = notification.extra;
  return extra && typeof extra === 'object' ? (extra as Partial<NativeNotificationExtra>) : {};
}

async function scheduledIds(api: LocalNotificationsApi): Promise<Set<number>> {
  return idsOf(await api.getAll({ state: 'SCHEDULED' }));
}

/** Android: the ids of the notifications visible on the notifications screen; none when they cannot be read. */
async function deliveredIds(api: LocalNotificationsApi): Promise<Set<number>> {
  try {
    return idsOf(await api.getDeliveredNotifications());
  } catch {
    return new Set();
  }
}

/**
 * Whether a reminder's notification at or before now arrived: on Android it arrived during this run or is on the
 * notifications screen, on iOS it is no longer pending.
 */
function arrived(
  reminderId: string,
  record: NativeNotificationRecord,
  scheduled: Set<number>,
  delivered: Set<number>,
): boolean {
  if (nativePlatform() === 'android') return received.has(reminderId) || delivered.has(record.id);
  return !scheduled.has(record.id);
}

async function cancelId(api: LocalNotificationsApi, id: number): Promise<void> {
  try {
    await api.cancel({ notifications: [{ id }] });
  } catch {
    // A notification that no longer exists.
  }
}

/** Android: whether exact alarms are allowed, read immediately before a schedule call; undefined elsewhere. */
async function exactBeforeSchedule(api: LocalNotificationsApi): Promise<boolean | undefined> {
  if (nativePlatform() !== 'android') return undefined;
  try {
    const granted = (await api.checkExactNotificationSetting()).exact_alarm === 'granted';
    setExact(granted);
    return granted;
  } catch {
    return false;
  }
}

interface NotificationContent {
  title: string;
  body: string;
  loud: boolean;
  extra: NativeNotificationExtra;
  /** Scheduled for this time; posted at once without it. */
  at?: Date;
}

function schema(id: number, content: NotificationContent, exact: boolean | undefined): NotificationSchema {
  const base: NotificationSchema = {
    id,
    title: content.title,
    body: content.body,
    extra: content.extra,
    foreground: true,
    ...(content.at ? { schedule: { at: content.at, allowWhileIdle: true } } : {}),
  };
  if (nativePlatform() === 'ios')
    return { ...base, sound: IOS_SOUND, interruptionLevel: content.loud ? 'timeSensitive' : 'active' };
  return {
    ...base,
    largeBody: content.body,
    channelId: content.loud ? ALARM_CHANNEL_ID : REMINDER_CHANNEL_ID,
    isExactNotification: exact === true,
  };
}

type ScheduleOutcome = { exact: boolean } | 'notGranted' | 'failed';

/** Checks the permission (and on Android the exact alarms), then schedules or posts one notification. */
async function scheduleOne(
  api: LocalNotificationsApi,
  id: number,
  content: NotificationContent,
): Promise<ScheduleOutcome> {
  try {
    const status = await api.checkPermissions();
    setPermission(status.display);
    if (status.display !== 'granted') return 'notGranted';
  } catch {
    return 'failed';
  }
  if (!(await ensureChannels(api))) return 'failed';
  const exact = await exactBeforeSchedule(api);
  try {
    const result = await api.schedule({ notifications: [schema(id, content, exact)] });
    if (!result.notifications.some((notification) => notification.id === id)) return 'failed';
    if (exact && result.warning) setExact(false);
    return { exact: nativePlatform() === 'ios' || (exact === true && !result.warning) };
  } catch {
    return 'failed';
  }
}

function sameValues(record: NativeNotificationRecord, notice: NativeNotice): boolean {
  return (
    Date.parse(record.at) === Date.parse(notice.at) &&
    record.title === notice.title &&
    record.body === notice.body &&
    record.loud === notice.loud
  );
}

function noticeKey(notice: NativeNotice): string {
  return `${Date.parse(notice.at)}|${notice.title}|${notice.body}|${notice.loud}`;
}

/** Whether a record's exactness differs from what Android allows now. */
function exactnessChanged(record: NativeNotificationRecord): boolean {
  return nativePlatform() === 'android' && exactAlarms.value !== null && record.exact !== exactAlarms.value;
}

/** Schedules `notice` for its reminder in place of `previous`, and records the result. */
async function replace(
  api: LocalNotificationsApi,
  stored: StoredNotifications,
  notice: NativeNotice,
  previous: NativeNotificationRecord | undefined,
): Promise<void> {
  if (previous) await cancelId(api, previous.id);
  delete stored.records[notice.reminderId];
  const id = previous?.id ?? nextId(stored);
  const outcome = await scheduleOne(api, id, {
    title: notice.title,
    body: notice.body,
    loud: notice.loud,
    extra: { reminderId: notice.reminderId, path: notice.path, kind: 'getMoving' },
    at: new Date(Date.parse(notice.at)),
  });
  if (typeof outcome === 'object') {
    stored.records[notice.reminderId] = {
      id,
      at: notice.at,
      title: notice.title,
      body: notice.body,
      loud: notice.loud,
      exact: outcome.exact,
    };
    attempts.delete(notice.reminderId);
    received.delete(notice.reminderId);
  } else {
    attempts.set(notice.reminderId, { key: noticeKey(notice), at: Date.now() });
  }
  setFailed(notice.reminderId, outcome === 'failed');
  writeStored(stored);
}

async function applyPlan(plan: NativeNotice[]): Promise<void> {
  const now = Date.now();
  const stored = readNativeNotifications();
  const wanted = new Map(plan.map((notice) => [notice.reminderId, notice]));
  let api: LocalNotificationsApi | null = null;
  const pluginApi = async (): Promise<LocalNotificationsApi> => (api ??= (await plugin()).api);

  for (const [reminderId, record] of Object.entries(stored.records)) {
    const notice = wanted.get(reminderId);
    // A notification at or before now is left to fire, unless S moved there from a later time (the engine notifies).
    const keep =
      !!notice &&
      (notice.notified ||
        Date.parse(notice.at) > now ||
        (Date.parse(record.at) <= now && Date.parse(notice.at) <= now));
    if (keep) continue;
    await cancelId(await pluginApi(), record.id);
    delete stored.records[reminderId];
    writeStored(stored);
  }
  for (const id of failed.value) if (!wanted.has(id)) setFailed(id, false);
  for (const id of attempts.keys()) if (!wanted.has(id)) attempts.delete(id);

  for (const notice of plan) {
    if (notice.notified || Date.parse(notice.at) <= now) continue;
    const record = stored.records[notice.reminderId];
    if (record && notice.provisional) continue;
    if (record && sameValues(record, notice) && !exactnessChanged(record)) continue;
    if (!record) {
      const attempt = attempts.get(notice.reminderId);
      if (attempt && attempt.key === noticeKey(notice) && now - attempt.at < RETRY_MS) continue;
    }
    await replace(await pluginApi(), stored, notice, record);
  }
}

let planQueued = false;
let pendingPlan: NativeNotice[] | null = null;

/**
 * Makes the scheduled notifications follow `notices`, the last computed state of every reminder that should have
 * one: a changed S, title or body replaces the notification, a reminder missing from `notices` loses its
 * notification, values equal to the record make no plugin call, a provisional notice is scheduled only when there is
 * no record. Calls run one at a time; the last plan wins.
 */
export function planNativeReminders(notices: NativeNotice[]): void {
  if (!isNative()) return;
  pendingPlan = notices;
  lastPlan = notices;
  if (planQueued) return;
  planQueued = true;
  void serial(async () => {
    planQueued = false;
    const plan = pendingPlan;
    pendingPlan = null;
    if (plan) await applyPlan(plan);
  }).catch(() => undefined);
}

/** A stored reminder and its page, as the reconciliation takes them. */
export interface NativeReminderRef {
  id: string;
  path: string;
}

/**
 * Brings the scheduled notifications in line with the stored reminders, after the channels exist: cancels the
 * notifications of reminders that are gone, schedules again the recorded ones that are not pending (on Android, on the
 * first run of the app every future one, since a force-stop or a revoked exact-alarm permission removes the alarms)
 * and those whose exactness changed. Returns the ids of reminders whose notification counts as delivered: on Android
 * it arrived during this run or is on the notifications screen, on iOS it is no longer pending. While the permission
 * is not granted no notification counts as delivered and the records are dropped. An Android notification at or
 * before now that did not arrive is cancelled and its record dropped.
 */
export function reconcileNativeReminders(reminders: readonly NativeReminderRef[]): Promise<string[]> {
  if (!isNative()) return Promise.resolve([]);
  return serial(async () => {
    const { api } = await plugin();
    await ensureChannels(api);
    let granted: boolean;
    try {
      const status = await api.checkPermissions();
      setPermission(status.display);
      granted = status.display === 'granted';
    } catch {
      granted = false;
    }
    const android = nativePlatform() === 'android';
    if (android) {
      try {
        setExact((await api.checkExactNotificationSetting()).exact_alarm === 'granted');
      } catch {
        // Unknown: the records keep their exactness.
      }
    }
    const firstRun = !reconciledOnce;
    reconciledOnce = true;
    attempts.clear();

    const scheduledList = await api.getAll({ state: 'SCHEDULED' });
    const scheduled = idsOf(scheduledList);
    const visible = android ? await deliveredIds(api) : new Set<number>();
    const stored = readNativeNotifications();
    const paths = new Map(reminders.map((reminder) => [reminder.id, reminder.path]));
    const known = new Set(paths.keys());
    const now = Date.now();
    const delivered: string[] = [];

    for (const [reminderId, record] of Object.entries(stored.records)) {
      if (!known.has(reminderId)) {
        await cancelId(api, record.id);
        delete stored.records[reminderId];
        continue;
      }
      if (!granted) {
        await cancelId(api, record.id);
        delete stored.records[reminderId];
        continue;
      }
      if (Date.parse(record.at) <= now) {
        if (arrived(reminderId, record, scheduled, visible)) {
          delivered.push(reminderId);
        } else if (android) {
          await cancelId(api, record.id);
          delete stored.records[reminderId];
        }
        continue;
      }
      const missing = !scheduled.has(record.id) || (android && firstRun) || exactnessChanged(record);
      if (!missing) continue;
      const outcome = await scheduleOne(api, record.id, {
        title: record.title,
        body: record.body,
        loud: record.loud,
        extra: { reminderId, path: paths.get(reminderId) ?? '/', kind: 'getMoving' },
        at: new Date(Date.parse(record.at)),
      });
      if (typeof outcome === 'object') stored.records[reminderId] = { ...record, exact: outcome.exact };
      else delete stored.records[reminderId];
      setFailed(reminderId, outcome === 'failed');
    }
    writeStored(stored);

    for (const notification of scheduledList.notifications) {
      const extra = extraOf(notification);
      if (extra.kind === 'cancelled' || typeof extra.reminderId !== 'string') continue;
      const record = stored.records[extra.reminderId];
      if (!known.has(extra.reminderId) || !record || record.id !== notification.id)
        await cancelId(api, notification.id);
    }
    return delivered;
  });
}

/** What {@link postNativeNotice} and {@link confirmNativeNotice} take. */
export interface NativeNoticeContent {
  reminderId: string;
  title: string;
  body: string;
  loud: boolean;
  path: string;
}

async function postNow(content: NativeNoticeContent, kind: NativeNoticeKind, reuseId?: number): Promise<boolean> {
  const { api } = await plugin();
  const stored = readNativeNotifications();
  const id = reuseId ?? nextId(stored);
  if (reuseId === undefined) writeStored(stored);
  const outcome = await scheduleOne(api, id, {
    title: content.title,
    body: content.body,
    loud: content.loud,
    extra: { reminderId: content.reminderId, path: content.path, kind },
  });
  return typeof outcome === 'object';
}

/** Posts a notice as a notification at once, with its own id; false when it could not be posted. */
export function postNativeNotice(content: NativeNoticeContent, kind: NativeNoticeKind): Promise<boolean> {
  if (!isNative()) return Promise.resolve(false);
  return serial(() => postNow(content, kind)).catch(() => false);
}

function waitForReceived(reminderId: string, ms: number): Promise<void> {
  if (received.has(reminderId) || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      receivedWaiters.get(reminderId)?.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const waiters = receivedWaiters.get(reminderId) ?? new Set<() => void>();
    waiters.add(done);
    receivedWaiters.set(reminderId, waiters);
  });
}

/**
 * The "Get moving" notice of a reminder that is due: the scheduled notification is the notice. 5 s after S it counts
 * as arrived when it arrived during this run, is on the notifications screen (Android) or is no longer pending (iOS);
 * otherwise it is cancelled and the notice is posted at once with its id. Without a record the notice is posted at
 * once. `scheduled` = the scheduled notification is the notice, `posted`, or `failed` when nothing could be posted.
 */
export async function confirmNativeNotice(
  content: NativeNoticeContent,
  setOff: number,
): Promise<'scheduled' | 'posted' | 'failed'> {
  if (!isNative()) return 'failed';
  if (readNativeNotifications().records[content.reminderId]) {
    await waitForReceived(content.reminderId, setOff + DELIVERY_GRACE_MS - Date.now());
    if (received.has(content.reminderId)) return 'scheduled';
  }
  return serial(async (): Promise<'scheduled' | 'posted' | 'failed'> => {
    const record = readNativeNotifications().records[content.reminderId];
    let reuseId: number | undefined;
    if (record) {
      const { api } = await plugin();
      const scheduled = nativePlatform() === 'android' ? new Set<number>() : await scheduledIds(api);
      const visible = nativePlatform() === 'android' ? await deliveredIds(api) : new Set<number>();
      if (arrived(content.reminderId, record, scheduled, visible)) return 'scheduled';
      await cancelId(api, record.id);
      reuseId = record.id;
    }
    return (await postNow(content, 'getMoving', reuseId)) ? 'posted' : 'failed';
  }).catch(() => 'failed' as const);
}

/* ---- Permissions ---- */

/** Reads the notification permission and, on Android, whether exact alarms are allowed; asks for nothing. */
export async function refreshNativeStatus(): Promise<void> {
  if (!isNative()) return;
  try {
    const { api } = await plugin();
    setPermission((await api.checkPermissions()).display);
    if (nativePlatform() === 'android') setExact((await api.checkExactNotificationSetting()).exact_alarm === 'granted');
  } catch {
    // The state stays as it was.
  }
}

/** Asks for the notification permission when it is not decided yet; the state follows the answer. */
export async function requestNativeNotificationPermission(): Promise<void> {
  if (!isNative()) return;
  try {
    const { api } = await plugin();
    const status = await api.checkPermissions();
    if (status.display === 'prompt' || status.display === 'prompt-with-rationale')
      setPermission((await api.requestPermissions()).display);
    else setPermission(status.display);
  } catch {
    // The state stays as it was.
  }
}

/**
 * Android: opens the system screen "Alarms & reminders"; when the user returns, the pending notifications are
 * scheduled again with the exactness now allowed.
 */
export async function allowExactAlarms(): Promise<void> {
  if (nativePlatform() !== 'android') return;
  try {
    const { api } = await plugin();
    setExact((await api.changeExactNotificationSetting()).exact_alarm === 'granted');
  } catch {
    return;
  }
  if (lastPlan) planNativeReminders(lastPlan);
}

/* ---- Events ---- */

/** What the app does with the events of the native shell while the reminders run. */
export interface NativeReminderEvents {
  /** The scheduled "Get moving" notification of the reminder arrived. */
  onReceived(reminderId: string): void;
  /** The app came to the foreground (true) or left it (false). */
  onActive(active: boolean): void;
}

/**
 * Listens for arrived notifications and the app's state, and renames the channels when the language changes.
 * Returns the function that stops it.
 */
export function startNativeReminders(events: NativeReminderEvents): () => void {
  if (!isNative()) return () => undefined;
  let stopped = false;
  const handles: Promise<ListenerHandle | null>[] = [
    plugin()
      .then(({ api }) =>
        api.addListener('localNotificationReceived', (notification) => {
          const extra = extraOf(notification);
          if (extra.kind !== 'getMoving' || typeof extra.reminderId !== 'string') return;
          markReceived(extra.reminderId);
          if (!stopped) events.onReceived(extra.reminderId);
        }),
      )
      .catch(() => null),
    app()
      .then(({ api }) =>
        api.addListener('appStateChange', (state) => {
          if (!stopped) events.onActive(state.isActive);
        }),
      )
      .catch(() => null),
  ];
  const stopLocale = watch(
    () => i18n.global.locale.value,
    () => {
      if (nativePlatform() !== 'android') return;
      channels = null;
      void serial(async () => ensureChannels((await plugin()).api)).catch(() => undefined);
    },
  );
  return () => {
    stopped = true;
    stopLocale();
    for (const handle of handles) void handle.then((listener) => listener?.remove()).catch(() => undefined);
  };
}

/**
 * Calls `onTap` with the `extra` of a tapped notification of the app, also of the tap that started the app (Android
 * keeps the event for a listener added after the start).
 */
export function addNativeTapListener(onTap: (extra: NativeNotificationExtra) => void): void {
  if (!isNative()) return;
  void plugin()
    .then(({ api }) =>
      api.addListener('localNotificationActionPerformed', (action) => {
        const extra = extraOf(action.notification);
        if (typeof extra.path !== 'string') return;
        onTap({
          reminderId: typeof extra.reminderId === 'string' ? extra.reminderId : '',
          path: extra.path,
          kind: extra.kind === 'cancelled' ? 'cancelled' : 'getMoving',
        });
      }),
    )
    .catch(() => undefined);
}
