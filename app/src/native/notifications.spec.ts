import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NativeNotice } from './notifications';

interface FakeNotification {
  id: number;
  title: string;
  body: string;
  extra?: unknown;
  schedule?: { at: Date; allowWhileIdle: boolean };
  [key: string]: unknown;
}

type Listener = (payload: unknown) => void;

const fake = vi.hoisted(() => {
  const state = {
    scheduled: new Map<number, FakeNotification>(),
    delivered: new Map<number, FakeNotification>(),
    display: 'granted' as string,
    requestAnswer: 'granted' as string,
    exact: 'granted' as string,
    exactAfterChange: 'granted' as string,
    warning: undefined as { code: string; message: string } | undefined,
    scheduleError: null as Error | null,
    listeners: {} as Record<string, Listener>,
  };
  const api = {
    schedule: vi.fn(async ({ notifications }: { notifications: FakeNotification[] }) => {
      if (state.scheduleError) throw state.scheduleError;
      for (const notification of notifications) {
        if (notification.schedule) state.scheduled.set(notification.id, notification);
        else state.delivered.set(notification.id, notification);
      }
      return {
        notifications: notifications.map((notification) => ({ id: notification.id })),
        ...(state.warning ? { warning: state.warning } : {}),
      };
    }),
    cancel: vi.fn(async ({ notifications }: { notifications: { id: number }[] }) => {
      for (const { id } of notifications) state.scheduled.delete(id);
    }),
    getAll: vi.fn(async () => ({ notifications: [...state.scheduled.values()] })),
    getDeliveredNotifications: vi.fn(async () => ({ notifications: [...state.delivered.values()] })),
    checkPermissions: vi.fn(async () => ({ display: state.display })),
    requestPermissions: vi.fn(async () => {
      state.display = state.requestAnswer;
      return { display: state.requestAnswer };
    }),
    checkExactNotificationSetting: vi.fn(async () => ({ exact_alarm: state.exact })),
    changeExactNotificationSetting: vi.fn(async () => {
      state.exact = state.exactAfterChange;
      return { exact_alarm: state.exact };
    }),
    createChannel: vi.fn(async () => undefined),
    addListener: vi.fn(async (event: string, listener: Listener) => {
      state.listeners[event] = listener;
      return { remove: vi.fn(async () => undefined) };
    }),
  };
  return {
    state,
    api,
    factory: vi.fn(),
    appFactory: vi.fn(),
    ensureAlarmChannel: vi.fn(async () => undefined),
  };
});

vi.mock('@capacitor/local-notifications', () => {
  fake.factory();
  return { LocalNotifications: fake.api };
});
vi.mock('@capacitor/app', () => {
  fake.appFactory();
  return { App: { addListener: fake.api.addListener } };
});
vi.mock('./hopwatch-alarm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hopwatch-alarm')>()),
  ensureAlarmChannel: fake.ensureAlarmChannel,
}));

const KEY = 'hopwatch.nativeNotifications';
/** 08:00 UTC on 1 December 2026. */
const NOW = Date.parse('2026-12-01T08:00:00Z');
const S = '2026-12-01T08:20:00.000Z';

function stubBridge(platform: 'android' | 'ios'): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
}

async function load(): Promise<typeof import('./notifications')> {
  vi.resetModules();
  return import('./notifications');
}

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) await flushPromises();
}

function notice(overrides: Partial<NativeNotice> = {}): NativeNotice {
  return {
    reminderId: 'm1',
    at: S,
    title: 'Time to get moving',
    body: 'Train LPV 2418 from Ljubljana departs at 09:30.',
    loud: false,
    path: '/',
    ...overrides,
  };
}

function stored(): {
  nextId: number;
  records: Record<string, { id: number; at: string; title: string; body: string; loud: boolean; exact: boolean }>;
} {
  return JSON.parse(window.localStorage.getItem(KEY) ?? 'null');
}

function seedRecords(records: Record<string, unknown>, nextId = 1): void {
  window.localStorage.setItem(KEY, JSON.stringify({ version: 1, nextId, records }));
}

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 1, at: S, title: notice().title, body: notice().body, loud: false, exact: true, ...overrides };
}

function pluginCalls(): number {
  return fake.api.schedule.mock.calls.length + fake.api.cancel.mock.calls.length;
}

function scheduled(index = 0): FakeNotification {
  return fake.api.schedule.mock.calls[index][0].notifications[0];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Object.assign(fake.state, {
    display: 'granted',
    requestAnswer: 'granted',
    exact: 'granted',
    exactAfterChange: 'granted',
    warning: undefined,
    scheduleError: null,
    listeners: {},
  });
  fake.state.scheduled.clear();
  fake.state.delivered.clear();
  for (const mock of Object.values(fake.api)) mock.mockClear();
  fake.factory.mockClear();
  fake.appFactory.mockClear();
  fake.ensureAlarmChannel.mockClear();
});

afterEach(() => vi.useRealTimers());

describe('on the web', () => {
  it('imports no plugin and does nothing', async () => {
    const native = await load();
    native.planNativeReminders([notice()]);
    expect(await native.reconcileNativeReminders([{ id: 'm1', path: '/' }])).toEqual([]);
    expect(await native.postNativeNotice(notice(), 'cancelled')).toBe(false);
    await native.requestNativeNotificationPermission();
    native.startNativeReminders({ onReceived: vi.fn(), onActive: vi.fn() })();
    native.addNativeTapListener(vi.fn());
    await settle();
    expect(fake.factory).not.toHaveBeenCalled();
    expect(fake.appFactory).not.toHaveBeenCalled();
  });
});

describe('scheduling at S', () => {
  it('schedules one notification on Android with id, extra, texts, channel and exactness', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice({ path: '/journeys/j1' })]);
    await settle();

    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    expect(scheduled()).toEqual({
      id: 1,
      title: 'Time to get moving',
      body: 'Train LPV 2418 from Ljubljana departs at 09:30.',
      largeBody: 'Train LPV 2418 from Ljubljana departs at 09:30.',
      extra: { reminderId: 'm1', path: '/journeys/j1', kind: 'getMoving' },
      schedule: { at: new Date(S), allowWhileIdle: true },
      foreground: true,
      channelId: 'hopwatch-reminders',
      isExactNotification: true,
    });
    const order = (mock: { mock: { invocationCallOrder: number[] } }): number => mock.mock.invocationCallOrder[0];
    expect(order(fake.api.checkPermissions)).toBeLessThan(order(fake.api.schedule));
    expect(order(fake.api.checkExactNotificationSetting)).toBeLessThan(order(fake.api.schedule));
    expect(order(fake.api.createChannel)).toBeLessThan(order(fake.api.schedule));
    expect(stored().records.m1).toEqual({ ...record(), exact: true });
    expect(fake.api.changeExactNotificationSetting).not.toHaveBeenCalled();
  });

  it('puts a loud alarm on the alarm channel', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice({ loud: true })]);
    await settle();
    expect(scheduled().channelId).toBe('hopwatch-alarm');
  });

  it('creates both channels in the current language before scheduling', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.createChannel).toHaveBeenCalledWith({
      id: 'hopwatch-reminders',
      name: 'Get moving reminders',
      description: 'When to set off for a ride.',
      importance: 4,
      visibility: 0,
      vibration: true,
    });
    expect(fake.ensureAlarmChannel).toHaveBeenCalledWith({
      name: 'Get moving loud alarms',
      description: 'Reminders with the loud alarm, at alarm volume.',
    });
    expect(fake.ensureAlarmChannel.mock.invocationCallOrder[0]).toBeLessThan(
      fake.api.schedule.mock.invocationCallOrder[0],
    );
  });

  it('uses the bundled sound and the interruption level on iOS, without the exact-alarm setting', async () => {
    stubBridge('ios');
    const native = await load();
    native.planNativeReminders([notice(), notice({ reminderId: 'm2', loud: true })]);
    await settle();

    expect(scheduled(0)).toMatchObject({ sound: 'hopwatch-alert.wav', interruptionLevel: 'active', foreground: true });
    expect(scheduled(1)).toMatchObject({ sound: 'hopwatch-alert.wav', interruptionLevel: 'timeSensitive' });
    expect(scheduled(0)).not.toHaveProperty('isExactNotification');
    expect(scheduled(0)).not.toHaveProperty('channelId');
    expect(fake.api.checkExactNotificationSetting).not.toHaveBeenCalled();
    expect(fake.api.changeExactNotificationSetting).not.toHaveBeenCalled();
    expect(fake.api.createChannel).not.toHaveBeenCalled();
  });

  it('makes no plugin call while the values equal the record', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    const calls = pluginCalls();
    native.planNativeReminders([notice()]);
    native.planNativeReminders([notice()]);
    await settle();
    expect(pluginCalls()).toBe(calls);
  });

  it('makes no plugin call after a restart while the values equal the persisted record', async () => {
    stubBridge('ios');
    seedRecords({ m1: record() }, 2);
    fake.state.scheduled.set(1, {
      id: 1,
      title: 'x',
      body: 'y',
      extra: { reminderId: 'm1', path: '/', kind: 'getMoving' },
    });
    const native = await load();
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    native.planNativeReminders([notice()]);
    await settle();
    expect(pluginCalls()).toBe(0);
  });

  it('keeps the recorded notification for a provisional S, and schedules one only without a record', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice({ provisional: true })]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    const calls = pluginCalls();
    native.planNativeReminders([notice({ at: '2026-12-01T08:25:00.000Z', provisional: true })]);
    await settle();
    expect(pluginCalls()).toBe(calls);
    expect(stored().records.m1.at).toBe(S);
  });

  it('replaces the notification when S, the title or the body change', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    native.planNativeReminders([notice({ at: '2026-12-01T08:25:00.000Z' })]);
    await settle();

    expect(fake.api.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: 1 }] });
    expect(scheduled(1)).toMatchObject({ id: 1, schedule: { at: new Date('2026-12-01T08:25:00.000Z') } });

    native.planNativeReminders([notice({ at: '2026-12-01T08:25:00.000Z', body: 'Delayed.' })]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(3);
    expect(scheduled(2).body).toBe('Delayed.');
    expect(stored().records.m1.body).toBe('Delayed.');
  });

  it('applies the last plan only when several come while the plugin is busy', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice({ body: 'first' })]);
    native.planNativeReminders([notice({ body: 'second' })]);
    native.planNativeReminders([notice({ body: 'third' })]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    expect(scheduled().body).toBe('third');
  });

  it('cancels the notification of a reminder that leaves the plan', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    native.planNativeReminders([]);
    await settle();
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    expect(stored().records).toEqual({});
  });

  it('leaves the notification to fire when S passes, also once the reminder notified', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    vi.setSystemTime(Date.parse(S) + 1000);
    native.planNativeReminders([notice()]);
    native.planNativeReminders([notice({ notified: true })]);
    await settle();
    expect(fake.api.cancel).not.toHaveBeenCalled();
    expect(stored().records.m1.id).toBe(1);
  });

  it('cancels a pending notification when S moves into the past, and schedules nothing for a past S', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    native.planNativeReminders([
      notice({ at: '2026-12-01T07:59:00.000Z' }),
      notice({ reminderId: 'm2', at: '2026-12-01T07:00:00Z' }),
    ]);
    await settle();
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    expect(stored().records).toEqual({});
  });
});

describe('notification ids', () => {
  it('come from the counter and skip ids in use', async () => {
    stubBridge('android');
    seedRecords({ other: record({ id: 2 }) }, 2);
    const native = await load();
    native.planNativeReminders([notice({ reminderId: 'other' }), notice()]);
    await settle();
    expect(scheduled().id).toBe(3);
    expect(stored().nextId).toBe(4);
  });

  it('wrap after the largest id', async () => {
    stubBridge('android');
    seedRecords({}, 2 ** 31 - 1);
    const native = await load();
    native.planNativeReminders([notice(), notice({ reminderId: 'm2' })]);
    await settle();
    expect(scheduled(0).id).toBe(2 ** 31 - 1);
    expect(scheduled(1).id).toBe(1);
  });

  it('give a posted "Ride cancelled" notice its own id and kind', async () => {
    stubBridge('android');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(await native.postNativeNotice({ ...notice(), title: 'Ride cancelled', body: 'b' }, 'cancelled')).toBe(true);
    const posted = scheduled(1);
    expect(posted).toMatchObject({ id: 2, title: 'Ride cancelled', extra: { reminderId: 'm1', kind: 'cancelled' } });
    expect(posted).not.toHaveProperty('schedule');
    expect(posted.channelId).toBe('hopwatch-reminders');
  });
});

describe('notification permission', () => {
  it('schedules nothing and asks for nothing while it is not decided', async () => {
    stubBridge('android');
    fake.state.display = 'prompt';
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.checkPermissions).toHaveBeenCalled();
    expect(fake.api.schedule).not.toHaveBeenCalled();
    expect(fake.api.requestPermissions).not.toHaveBeenCalled();
    expect(native.nativeNotificationPermission.value).toBe('prompt');

    fake.state.display = 'prompt-with-rationale';
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.schedule).not.toHaveBeenCalled();
    expect(fake.api.requestPermissions).not.toHaveBeenCalled();
  });

  it('schedules nothing when it is denied', async () => {
    stubBridge('ios');
    fake.state.display = 'denied';
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.schedule).not.toHaveBeenCalled();
    expect(native.nativeNotificationPermission.value).toBe('denied');
    expect(native.nativeScheduleFailed.value).toEqual([]);
  });

  it('is asked for only when not decided, and scheduling follows the answer', async () => {
    stubBridge('android');
    fake.state.display = 'prompt';
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();

    await native.requestNativeNotificationPermission();
    expect(fake.api.requestPermissions).toHaveBeenCalledTimes(1);
    expect(native.nativeNotificationPermission.value).toBe('granted');
    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);

    await native.requestNativeNotificationPermission();
    expect(fake.api.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('records a denial as the answer', async () => {
    stubBridge('ios');
    fake.state.display = 'prompt';
    fake.state.requestAnswer = 'denied';
    const native = await load();
    await native.requestNativeNotificationPermission();
    expect(native.nativeNotificationPermission.value).toBe('denied');
  });
});

describe('exact alarms (Android)', () => {
  it('schedules inexact when exact alarms are not allowed, and never opens the settings', async () => {
    stubBridge('android');
    fake.state.exact = 'denied';
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(scheduled().isExactNotification).toBe(false);
    expect(stored().records.m1.exact).toBe(false);
    expect(native.nativeExactAlarms.value).toBe(false);
    expect(fake.api.changeExactNotificationSetting).not.toHaveBeenCalled();
  });

  it('counts a schedule warning as inexact', async () => {
    stubBridge('android');
    fake.state.warning = { code: 'OS-PLUG-LNOT-0013', message: 'inexact' };
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(stored().records.m1.exact).toBe(false);
    expect(native.nativeExactAlarms.value).toBe(false);
  });

  it('"Allow exact alarms" opens the setting and schedules again with the new exactness', async () => {
    stubBridge('android');
    fake.state.exact = 'denied';
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();

    await native.allowExactAlarms();
    await settle();
    expect(fake.api.changeExactNotificationSetting).toHaveBeenCalledTimes(1);
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    expect(scheduled(1)).toMatchObject({ id: 1, isExactNotification: true });
    expect(stored().records.m1.exact).toBe(true);
  });

  it('does nothing on iOS', async () => {
    stubBridge('ios');
    const native = await load();
    await native.allowExactAlarms();
    await native.refreshNativeStatus();
    expect(fake.api.changeExactNotificationSetting).not.toHaveBeenCalled();
    expect(fake.api.checkExactNotificationSetting).not.toHaveBeenCalled();
    expect(native.nativeExactAlarms.value).toBeNull();
  });
});

describe('schedule failure', () => {
  it('marks the reminder, rejects nothing and tries again on the next change or a minute later', async () => {
    stubBridge('android');
    fake.state.scheduleError = new Error('no');
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(native.nativeScheduleFailed.value).toEqual(['m1']);
    expect(stored().records).toEqual({});

    native.planNativeReminders([notice()]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);

    native.planNativeReminders([notice({ body: 'changed' })]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(2);

    fake.state.scheduleError = null;
    vi.setSystemTime(NOW + 60 * 1000);
    native.planNativeReminders([notice({ body: 'changed' })]);
    await settle();
    expect(fake.api.schedule).toHaveBeenCalledTimes(3);
    expect(native.nativeScheduleFailed.value).toEqual([]);
    expect(stored().records.m1.body).toBe('changed');
  });

  it('counts a result without the notification as a failure', async () => {
    stubBridge('ios');
    fake.api.schedule.mockResolvedValueOnce({ notifications: [] });
    const native = await load();
    native.planNativeReminders([notice()]);
    await settle();
    expect(native.nativeScheduleFailed.value).toEqual(['m1']);
  });
});

describe('reconcileNativeReminders', () => {
  const pending = (id: number, extra: unknown): FakeNotification => ({ id, title: 't', body: 'b', extra });

  it('creates the channels first, cancels orphans and leaves other notifications alone', async () => {
    stubBridge('android');
    seedRecords({ gone: record({ id: 1 }), m1: record({ id: 2 }) }, 5);
    fake.state.scheduled.set(1, pending(1, { reminderId: 'gone', path: '/', kind: 'getMoving' }));
    fake.state.scheduled.set(2, pending(2, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    fake.state.scheduled.set(3, pending(3, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    fake.state.scheduled.set(4, pending(4, { reminderId: 'm1', path: '/', kind: 'cancelled' }));
    fake.state.scheduled.set(9, pending(9, undefined));
    const native = await load();

    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);

    expect(fake.api.createChannel.mock.invocationCallOrder[0]).toBeLessThan(
      fake.api.getAll.mock.invocationCallOrder[0],
    );
    const cancelled = fake.api.cancel.mock.calls.map(([options]) => options.notifications[0].id);
    expect(cancelled).toContain(1);
    expect(cancelled).toContain(3);
    expect(cancelled).not.toContain(4);
    expect(cancelled).not.toContain(9);
    expect(Object.keys(stored().records)).toEqual(['m1']);
  });

  it('schedules a recorded notification again that is not pending (iOS)', async () => {
    stubBridge('ios');
    seedRecords({ m1: record({ id: 7 }) }, 8);
    const native = await load();
    await native.reconcileNativeReminders([{ id: 'm1', path: '/journeys/j1' }]);
    expect(scheduled()).toMatchObject({
      id: 7,
      schedule: { at: new Date(S), allowWhileIdle: true },
      extra: { reminderId: 'm1', path: '/journeys/j1', kind: 'getMoving' },
    });
  });

  it('arms every future notification again on the first start on Android, not on a resume', async () => {
    stubBridge('android');
    seedRecords({ m1: record({ id: 7 }) }, 8);
    fake.state.scheduled.set(7, pending(7, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    const native = await load();
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    expect(scheduled().id).toBe(7);
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
  });

  it('schedules again a notification whose exactness no longer matches', async () => {
    stubBridge('android');
    seedRecords({ m1: record({ id: 7, exact: true }) }, 8);
    fake.state.scheduled.set(7, pending(7, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    const native = await load();
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    fake.state.exact = 'denied';
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    expect(fake.api.schedule).toHaveBeenCalledTimes(2);
    expect(scheduled(1).isExactNotification).toBe(false);
    expect(stored().records.m1.exact).toBe(false);
  });

  it('drops the records while the permission is not granted', async () => {
    stubBridge('ios');
    seedRecords({ m1: record({ id: 7 }) }, 8);
    fake.state.scheduled.set(7, pending(7, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    fake.state.display = 'denied';
    const native = await load();
    await native.reconcileNativeReminders([{ id: 'm1', path: '/' }]);
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }] });
    expect(stored().records).toEqual({});
  });

  it('reports a notification on the notifications screen as delivered on Android, drops one that is not', async () => {
    stubBridge('android');
    vi.setSystemTime(Date.parse(S) + 60 * 1000);
    seedRecords({ m1: record({ id: 1 }), m2: record({ id: 2 }) }, 3);
    fake.state.delivered.set(1, pending(1, { reminderId: 'm1', path: '/', kind: 'getMoving' }));
    // Force-stopped, or swiped away: past S, not on the notifications screen.
    const native = await load();
    expect(
      await native.reconcileNativeReminders([
        { id: 'm1', path: '/' },
        { id: 'm2', path: '/' },
      ]),
    ).toEqual(['m1']);
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 2 }] });
    expect(Object.keys(stored().records)).toEqual(['m1']);
  });

  it('reports a notification that arrived during this run as delivered on Android', async () => {
    stubBridge('android');
    seedRecords({ m1: record({ id: 1 }) }, 2);
    const native = await load();
    native.startNativeReminders({ onReceived: vi.fn(), onActive: vi.fn() });
    await settle();
    vi.setSystemTime(Date.parse(S) + 60 * 1000);
    fake.state.listeners.localNotificationReceived({
      id: 1,
      extra: { reminderId: 'm1', path: '/', kind: 'getMoving' },
    });
    expect(await native.reconcileNativeReminders([{ id: 'm1', path: '/' }])).toEqual(['m1']);
  });

  it('reports nothing as delivered while the permission is not granted', async () => {
    stubBridge('ios');
    vi.setSystemTime(Date.parse(S) + 60 * 1000);
    seedRecords({ m1: record({ id: 1 }) }, 2);
    fake.state.display = 'denied';
    const native = await load();
    expect(await native.reconcileNativeReminders([{ id: 'm1', path: '/' }])).toEqual([]);
    expect(stored().records).toEqual({});
  });

  it('reports a notification that is no longer pending as delivered on iOS', async () => {
    stubBridge('ios');
    vi.setSystemTime(Date.parse(S) + 60 * 1000);
    seedRecords({ m1: record({ id: 1 }), m2: record({ id: 2, at: '2026-12-01T09:00:00Z' }) }, 3);
    fake.state.scheduled.set(2, pending(2, { reminderId: 'm2', path: '/', kind: 'getMoving' }));
    const native = await load();
    expect(
      await native.reconcileNativeReminders([
        { id: 'm1', path: '/' },
        { id: 'm2', path: '/' },
      ]),
    ).toEqual(['m1']);
  });
});

describe('confirmNativeNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
  });

  const content = { reminderId: 'm1', title: 'Time to get moving', body: 'b', loud: false, path: '/' };

  async function scheduleAt(native: typeof import('./notifications')): Promise<void> {
    native.planNativeReminders([notice()]);
    await settle();
    vi.setSystemTime(Date.parse(S));
  }

  it('posts nothing when the scheduled notification arrives within the 5 s grace', async () => {
    stubBridge('android');
    const native = await load();
    native.startNativeReminders({ onReceived: vi.fn(), onActive: vi.fn() });
    await scheduleAt(native);
    const result = native.confirmNativeNotice(content, Date.parse(S));
    await vi.advanceTimersByTimeAsync(2000);
    fake.state.listeners.localNotificationReceived({
      id: 1,
      extra: { reminderId: 'm1', path: '/', kind: 'getMoving' },
    });
    expect(await result).toBe('scheduled');
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
  });

  it('posts nothing when the notification is on the notifications screen (Android)', async () => {
    stubBridge('android');
    const native = await load();
    await scheduleAt(native);
    fake.state.delivered.set(1, fake.state.scheduled.get(1)!);
    fake.state.scheduled.delete(1);
    const result = native.confirmNativeNotice(content, Date.parse(S));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('scheduled');
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
  });

  it('posts the notice after the grace when no notification is pending or delivered', async () => {
    stubBridge('android');
    const native = await load();
    await scheduleAt(native);
    fake.state.scheduled.delete(1);
    const result = native.confirmNativeNotice(content, Date.parse(S));
    await vi.advanceTimersByTimeAsync(4900);
    expect(fake.api.schedule).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toBe('posted');
    expect(scheduled(1)).toMatchObject({ title: 'Time to get moving', extra: { reminderId: 'm1', kind: 'getMoving' } });
    expect(scheduled(1)).not.toHaveProperty('schedule');
  });

  it('replaces a notification still pending after the grace by one posted at once', async () => {
    stubBridge('android');
    fake.state.exact = 'denied';
    const native = await load();
    await scheduleAt(native);
    const result = native.confirmNativeNotice(content, Date.parse(S));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('posted');
    expect(fake.api.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    expect(scheduled(1)).toMatchObject({ id: 1 });
  });

  it('posts at once without a record', async () => {
    stubBridge('ios');
    const native = await load();
    expect(await native.confirmNativeNotice(content, NOW - 60 * 1000)).toBe('posted');
  });

  it('posts at once without a record, without waiting for the grace', async () => {
    stubBridge('android');
    const native = await load();
    expect(await native.confirmNativeNotice(content, NOW)).toBe('posted');
  });

  it('counts a notification no longer pending as delivered on iOS', async () => {
    stubBridge('ios');
    const native = await load();
    await scheduleAt(native);
    fake.state.scheduled.delete(1);
    const result = native.confirmNativeNotice(content, Date.parse(S));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('scheduled');
  });
});

describe('events', () => {
  it('passes an arrived "Get moving" notification and the app state on', async () => {
    stubBridge('android');
    const native = await load();
    const onReceived = vi.fn();
    const onActive = vi.fn();
    const stop = native.startNativeReminders({ onReceived, onActive });
    await settle();

    fake.state.listeners.localNotificationReceived({
      id: 1,
      extra: { reminderId: 'm1', path: '/', kind: 'getMoving' },
    });
    fake.state.listeners.localNotificationReceived({
      id: 2,
      extra: { reminderId: 'm1', path: '/', kind: 'cancelled' },
    });
    fake.state.listeners.appStateChange({ isActive: false });
    expect(onReceived).toHaveBeenCalledTimes(1);
    expect(onReceived).toHaveBeenCalledWith('m1');
    expect(onActive).toHaveBeenCalledWith(false);

    stop();
    fake.state.listeners.appStateChange({ isActive: true });
    expect(onActive).toHaveBeenCalledTimes(1);
  });

  it('renames the channels when the language changes', async () => {
    stubBridge('android');
    const native = await load();
    const { default: i18n } = await import('../i18n');
    native.startNativeReminders({ onReceived: vi.fn(), onActive: vi.fn() });
    await native.reconcileNativeReminders([]);
    expect(fake.api.createChannel).toHaveBeenCalledTimes(1);

    i18n.global.locale.value = 'sl';
    await settle();
    expect(fake.api.createChannel).toHaveBeenCalledTimes(2);
    expect(fake.ensureAlarmChannel).toHaveBeenCalledTimes(2);
    i18n.global.locale.value = 'en';
  });

  it('passes the extra of a tapped notification on', async () => {
    stubBridge('ios');
    const native = await load();
    const onTap = vi.fn();
    native.addNativeTapListener(onTap);
    await settle();
    fake.state.listeners.localNotificationActionPerformed({
      actionId: 'tap',
      notification: { id: 1, extra: { reminderId: 'm1', path: '/journeys/j1', kind: 'getMoving' } },
    });
    expect(onTap).toHaveBeenCalledWith({ reminderId: 'm1', path: '/journeys/j1', kind: 'getMoving' });
  });
});
