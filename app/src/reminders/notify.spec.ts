import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type FakeAudio, FakeAudioContext, installFakeAudio } from './test-audio';
import type { Reminder, ReminderState } from './types';

const native = vi.hoisted(() => ({
  permission: null as { value: 'granted' | 'denied' | 'prompt' | null } | null,
  confirm: vi.fn(async (): Promise<'scheduled' | 'posted' | 'failed'> => 'scheduled'),
  post: vi.fn(async (): Promise<boolean> => true),
  request: vi.fn(async () => undefined),
}));

vi.mock('../native/notifications', async () => {
  const { ref } = await import('vue');
  const permission = ref<'granted' | 'denied' | 'prompt' | null>(null);
  native.permission = permission;
  return {
    nativeNotificationPermission: permission,
    confirmNativeNotice: native.confirm,
    postNativeNotice: native.post,
    requestNativeNotificationPermission: native.request,
  };
});

const REMINDER: Reminder = {
  id: 'r1',
  source: { kind: 'route', routeId: 'R6' },
  tripId: 'e2e-lpv-2418',
  mode: 'rail',
  line: 'LPV 2418',
  boarding: {
    id: 'ijpp_1122804',
    name: 'Ljubljana',
    lat: 46.058509,
    lon: 14.512924,
    timeZone: 'Europe/Ljubljana',
  },
  scheduledDeparture: '2026-12-01T08:30:00+01:00',
  notifiedAt: null,
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: true,
  loudAlarm: false,
  sound: 'chime',
};

const STATE: ReminderState = {
  expectedDeparture: '2026-12-01T08:34:00+01:00',
  delayMinutes: 4,
  platform: '2',
  walkMinutes: 6,
  walkReason: 'planned',
  setOff: '2026-12-01T07:23:00Z',
  cancelled: false,
  notified: false,
};

const ON_TIME: ReminderState = {
  ...STATE,
  expectedDeparture: REMINDER.scheduledDeparture,
  delayMinutes: 0,
  platform: null,
  walkMinutes: null,
  walkReason: 'locationOff',
};

/** Runs the pending promise callbacks; the fake timers also stop the timers `flushPromises` uses. */
async function flushPromises(): Promise<void> {
  for (let round = 0; round < 10; round += 1) await Promise.resolve();
}

const BODY = 'Train LPV 2418 leaves Ljubljana at 08:34 (+4 min), platform 2. 6 min to the stop.';

class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static instances: FakeNotification[] = [];
  static constructed = 0;
  static throws = false;
  static answer: NotificationPermission = 'granted';
  static requestPermission = vi.fn(() => {
    FakeNotification.permission = FakeNotification.answer;
    return Promise.resolve(FakeNotification.answer);
  });

  onclick: (() => void) | null = null;
  closed = 0;

  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.constructed += 1;
    if (FakeNotification.throws) throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.');
    FakeNotification.instances.push(this);
  }

  close(): void {
    this.closed += 1;
  }
}

function installNotification(permission: NotificationPermission): void {
  FakeNotification.permission = permission;
  FakeNotification.instances = [];
  FakeNotification.constructed = 0;
  FakeNotification.throws = false;
  FakeNotification.answer = 'granted';
  FakeNotification.requestPermission.mockClear();
  vi.stubGlobal('Notification', FakeNotification);
}

/** Fresh modules, as on a new page load, with a new pinia and the interface in English. */
async function load() {
  vi.resetModules();
  setActivePinia(createPinia());
  const i18n = (await import('../i18n')).default;
  i18n.global.locale.value = 'en';
  const notify = await import('./notify');
  const sound = await import('./alarm-sound');
  const banners = (await import('../stores/reminder-banners')).useReminderBannersStore();
  return { notify, sound, banners };
}

describe('notify', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-01T07:23:00Z') });
    audio = installFakeAudio();
    installNotification('granted');
    vi.spyOn(Document.prototype, 'visibilityState', 'get').mockReturnValue('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('texts', () => {
    it('names the ride, the expected departure with the delay, the platform and the walk', async () => {
      const { notify } = await load();
      const texts = notify.reminderTexts(REMINDER, STATE, 'getMoving');
      expect(texts).toEqual({
        title: 'Time to get moving',
        body: BODY,
        banner: `Time to get moving: ${BODY}`,
        label: 'Get moving: Train LPV 2418 from Ljubljana',
      });
    });

    it('leaves out an unknown delay, an unknown platform and an unknown walk, and writes no "on time"', async () => {
      const { notify } = await load();
      expect(notify.reminderTexts(REMINDER, ON_TIME, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at 08:30.',
      );
      expect(notify.reminderTexts(REMINDER, { ...ON_TIME, delayMinutes: null }, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at 08:30.',
      );
      const atStop = {
        ...ON_TIME,
        walkMinutes: 0,
        walkReason: 'atStop' as const,
      };
      expect(notify.reminderTexts(REMINDER, atStop, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at 08:30.',
      );
    });

    it('writes an early departure with a minus, an estimated walk and a walk too far', async () => {
      const { notify } = await load();
      const early = {
        ...STATE,
        expectedDeparture: '2026-12-01T08:28:00+01:00',
        delayMinutes: -2,
        platform: null,
        walkMinutes: 8,
        walkReason: 'estimated' as const,
      };
      expect(notify.reminderTexts(REMINDER, early, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at 08:28 (−2 min). 8 min to the stop.',
      );
      const tooFar = { ...ON_TIME, walkReason: 'tooFar' as const };
      expect(notify.reminderTexts(REMINDER, tooFar, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at 08:30. Too far to walk to the stop.',
      );
    });

    it('puts the date in front of a departure that is not today at the stop', async () => {
      vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
      const { notify } = await load();
      expect(notify.reminderTexts(REMINDER, ON_TIME, 'getMoving').body).toBe(
        'Train LPV 2418 leaves Ljubljana at Tue 1 Dec 08:30.',
      );
    });

    it('names a ride without a line by its mode', async () => {
      const { notify } = await load();
      const source = { kind: 'route', routeId: 'R6' } as const;
      expect(notify.reminderRide({ mode: 'bus', line: null, source })).toBe('Bus');
      expect(notify.reminderRide({ mode: 'bus', line: '6', source })).toBe('Bus 6');
    });

    it('names a ride as the list of its bell does: the route card or the journey', async () => {
      const { notify } = await load();
      const journey = {
        kind: 'journey',
        journeyId: 'j1',
        rideId: 'r2',
      } as const;
      expect(
        notify.reminderRide({
          mode: 'other',
          line: '12',
          source: { kind: 'route', routeId: 'R6' },
        }),
      ).toBe('Service 12');
      expect(notify.reminderRide({ mode: 'other', line: '12', source: journey })).toBe('Ride 12');
      expect(notify.reminderRide({ mode: 'other', line: null, source: journey })).toBe('Ride');
    });

    it('says a cancellation and a missed set-off at the scheduled departure', async () => {
      const { notify } = await load();
      const cancelled = notify.reminderTexts(REMINDER, { ...STATE, cancelled: true }, 'cancelled');
      expect(cancelled.title).toBe('Ride cancelled');
      expect(cancelled.body).toBe('Train LPV 2418 from Ljubljana at 08:30 is cancelled.');
      expect(cancelled.banner).toBe('Ride cancelled: Train LPV 2418 from Ljubljana at 08:30 is cancelled.');
      expect(notify.reminderTexts(REMINDER, STATE, 'missed').banner).toBe(
        'You missed the set-off time for Train LPV 2418 from Ljubljana at 08:30.',
      );
    });

    it('uses the interface language', async () => {
      const { notify } = await load();
      const i18n = (await import('../i18n')).default;
      i18n.global.locale.value = 'sl';
      const texts = notify.reminderTexts(REMINDER, STATE, 'getMoving');
      expect(texts.title).not.toBe('Time to get moving');
      expect(texts.body).toContain('Ljubljana');
      expect(texts.body).toContain('08:34');
    });

    it("names a train's platform as a track and a bus's as a platform", async () => {
      const { notify } = await load();
      const i18n = (await import('../i18n')).default;
      i18n.global.locale.value = 'sl';
      expect(notify.reminderTexts(REMINDER, STATE, 'getMoving').body).toContain(', tir 2.');
      const bus = { ...REMINDER, mode: 'bus' as const, line: '6' };
      expect(notify.reminderTexts(bus, STATE, 'getMoving').body).toContain(', peron 2.');
    });
  });

  describe('channel', () => {
    it('is the system notification while permission is granted or not yet asked, else blocked', async () => {
      expect((await load()).notify.notificationChannel.value).toBe('system');
      installNotification('default');
      expect((await load()).notify.notificationChannel.value).toBe('system');
      installNotification('denied');
      expect((await load()).notify.notificationChannel.value).toBe('blocked');
      vi.stubGlobal('Notification', undefined);
      expect((await load()).notify.notificationChannel.value).toBe('blocked');
    });

    it('asks for the permission synchronously only while it is not decided, and follows the answer', async () => {
      installNotification('default');
      FakeNotification.answer = 'denied';
      const { notify } = await load();

      notify.requestNotificationPermission();
      expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
      expect(notify.notificationChannel.value).toBe('system');
      await flushPromises();
      expect(notify.notificationChannel.value).toBe('blocked');

      notify.requestNotificationPermission();
      expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
    });

    it('does nothing without the Notification API', async () => {
      vi.stubGlobal('Notification', undefined);
      const { notify } = await load();
      expect(() => notify.requestNotificationPermission()).not.toThrow();
    });
  });

  describe('delivery', () => {
    it('shows a system notification without a banner or sound, and announces it on a visible page', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();

      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('system');

      expect(FakeNotification.instances).toHaveLength(1);
      const [shown] = FakeNotification.instances;
      expect(shown.title).toBe('Time to get moving');
      expect(shown.options).toEqual({
        body: BODY,
        tag: 'hop-reminder-r1',
        requireInteraction: false,
      });
      expect(banners.banners).toEqual([]);
      expect(audio.starts).toEqual([]);
      await flushPromises();
      expect(banners.announcement).toBe(`Time to get moving. ${BODY}`);
    });

    it('does not announce a system notification while the page is hidden', async () => {
      vi.spyOn(Document.prototype, 'visibilityState', 'get').mockReturnValue('hidden');
      const { notify, banners } = await load();
      notify.notifyReminder(REMINDER, STATE, 'getMoving');
      await flushPromises();
      expect(banners.announcement).toBe('');
    });

    it('with a loud alarm also shows the banner with "Stop alarm" and repeats the sound', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();

      expect(notify.notifyReminder({ ...REMINDER, loudAlarm: true }, STATE, 'getMoving')).toBe('system');

      expect(FakeNotification.instances[0].options.requireInteraction).toBe(true);
      expect(banners.banners).toHaveLength(1);
      expect(banners.banners[0]).toMatchObject({
        reminderId: 'r1',
        kind: 'getMoving',
        alarming: true,
      });
      expect(audio.starts).toHaveLength(2);
      vi.advanceTimersByTime(3000);
      expect(audio.starts).toHaveLength(4);

      vi.advanceTimersByTime(57_000);
      expect(banners.banners[0].alarming).toBe(false);
      expect(banners.banners[0].stop).toBeNull();
    });

    it('opens the reminder page, closes the notification and stops the alarm on a click', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();
      const navigate = vi.fn();
      notify.setNotificationNavigator(navigate);
      const focus = vi.spyOn(window, 'focus').mockImplementation(() => undefined);

      notify.notifyReminder({ ...REMINDER, loudAlarm: true }, STATE, 'getMoving');
      FakeNotification.instances[0].onclick!();

      expect(focus).toHaveBeenCalled();
      expect(FakeNotification.instances[0].closed).toBe(1);
      expect(navigate).toHaveBeenCalledWith('/');
      expect(banners.banners[0].alarming).toBe(false);
      vi.advanceTimersByTime(9000);
      expect(audio.starts).toHaveLength(2);

      const journey: Reminder = {
        ...REMINDER,
        id: 'r2',
        source: { kind: 'journey', journeyId: 'j 1', rideId: 'leg-1' },
      };
      notify.notifyReminder(journey, STATE, 'getMoving');
      FakeNotification.instances[1].onclick!();
      expect(navigate).toHaveBeenLastCalledWith('/journeys/j%201');
    });

    it('shows a banner with one play of the sound while the permission is not granted', async () => {
      installNotification('default');
      const { notify, sound, banners } = await load();
      sound.unlockAudio();

      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('banner');

      expect(FakeNotification.constructed).toBe(0);
      expect(banners.banners).toEqual([
        expect.objectContaining({
          reminderId: 'r1',
          kind: 'getMoving',
          text: `Time to get moving: ${BODY}`,
          label: 'Get moving: Train LPV 2418 from Ljubljana',
          soundBlocked: false,
          alarming: false,
        }),
      ]);
      expect(audio.starts).toHaveLength(2);
      vi.advanceTimersByTime(10_000);
      expect(audio.starts).toHaveLength(2);
      await flushPromises();
      expect(banners.alertText).toBe(`Time to get moving: ${BODY}`);
      expect(banners.announcement).toBe('');
    });

    it('lists a newer banner first', async () => {
      installNotification('denied');
      const { notify, banners } = await load();
      notify.notifyReminder(REMINDER, STATE, 'getMoving');
      notify.notifyReminder({ ...REMINDER, id: 'r2' }, STATE, 'getMoving');
      expect(banners.banners.map((banner) => banner.reminderId)).toEqual(['r2', 'r1']);
      expect(new Set(banners.banners.map((banner) => banner.id)).size).toBe(2);
    });

    it('falls back to the banner for the page load when the browser refuses to create a notification', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();
      FakeNotification.throws = true;

      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('banner');
      expect(notify.notificationChannel.value).toBe('pageOnly');
      expect(banners.banners).toHaveLength(1);
      expect(audio.starts).toHaveLength(2);

      notify.notifyReminder({ ...REMINDER, id: 'r2' }, STATE, 'getMoving');
      expect(FakeNotification.constructed).toBe(1);
      notify.requestNotificationPermission();
      expect(notify.notificationChannel.value).toBe('pageOnly');
    });

    it('marks the banner while the browser blocks the sound and plays it once the audio is allowed', async () => {
      installNotification('denied');
      FakeAudioContext.resumeStarts = false;
      const { notify, sound, banners } = await load();
      sound.unlockAudio();

      notify.notifyReminder({ ...REMINDER, loudAlarm: true }, STATE, 'getMoving');
      expect(banners.banners[0].soundBlocked).toBe(true);
      expect(banners.banners[0].alarming).toBe(false);
      expect(audio.starts).toEqual([]);

      vi.advanceTimersByTime(30_000);
      audio.contexts[0].run();
      await flushPromises();
      expect(banners.banners[0].soundBlocked).toBe(false);
      expect(banners.banners[0].alarming).toBe(true);
      expect(audio.starts).toHaveLength(2);
      // The 60 s of the loud alarm count from when it started.
      vi.advanceTimersByTime(57_000);
      expect(audio.starts).toHaveLength(40);
    });

    it('does not start a blocked sound of a dismissed banner', async () => {
      installNotification('denied');
      FakeAudioContext.resumeStarts = false;
      const { notify, sound, banners } = await load();
      sound.unlockAudio();
      notify.notifyReminder(REMINDER, STATE, 'getMoving');

      banners.dismiss(banners.banners[0].id);
      audio.contexts[0].run();
      await flushPromises();
      expect(audio.starts).toEqual([]);
    });

    it('creates the audio context for a banner on a new page load, without resuming it', async () => {
      installNotification('denied');
      const { notify, banners } = await load();
      notify.notifyReminder(REMINDER, STATE, 'getMoving');
      expect(audio.contexts).toHaveLength(1);
      expect(audio.resumes).toBe(0);
      expect(banners.banners[0].soundBlocked).toBe(true);
    });

    it('plays at once when the browser lets a new context run without a gesture', async () => {
      installNotification('denied');
      vi.stubGlobal(
        'AudioContext',
        class extends FakeAudioContext {
          constructor() {
            super();
            this.state = 'running';
          }
        },
      );
      const { notify, banners } = await load();
      notify.notifyReminder(REMINDER, STATE, 'getMoving');
      expect(banners.banners[0].soundBlocked).toBe(false);
      expect(audio.starts).toHaveLength(2);
    });

    it('shows a missed set-off as a banner only, without sound', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();

      expect(notify.notifyReminder({ ...REMINDER, loudAlarm: true }, STATE, 'missed')).toBe('banner');
      expect(FakeNotification.constructed).toBe(0);
      expect(banners.banners[0]).toMatchObject({
        kind: 'missed',
        text: 'You missed the set-off time for Train LPV 2418 from Ljubljana at 08:30.',
        alarming: false,
        soundBlocked: false,
      });
      expect(audio.starts).toEqual([]);
    });

    it('notifies a cancellation once, without a loud alarm', async () => {
      const { notify, sound, banners } = await load();
      sound.unlockAudio();
      const loud = { ...REMINDER, loudAlarm: true };

      expect(notify.notifyReminder(loud, { ...STATE, cancelled: true }, 'cancelled')).toBe('system');
      expect(FakeNotification.instances[0].title).toBe('Ride cancelled');
      expect(FakeNotification.instances[0].options.requireInteraction).toBe(false);
      expect(banners.banners).toEqual([]);
      expect(audio.starts).toEqual([]);

      installNotification('denied');
      const reloaded = await load();
      reloaded.sound.unlockAudio();
      expect(reloaded.notify.notifyReminder(loud, { ...STATE, cancelled: true }, 'cancelled')).toBe('banner');
      expect(reloaded.banners.banners[0]).toMatchObject({
        kind: 'cancelled',
        text: 'Ride cancelled: Train LPV 2418 from Ljubljana at 08:30 is cancelled.',
        alarming: false,
      });
      expect(audio.starts).toHaveLength(2);
      vi.advanceTimersByTime(10_000);
      expect(audio.starts).toHaveLength(2);
    });
  });

  describe('in the native app', () => {
    beforeEach(() => {
      vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
      native.confirm.mockClear().mockResolvedValue('scheduled');
      native.post.mockClear().mockResolvedValue(true);
      native.request.mockClear();
    });

    async function loadNative(permission: 'granted' | 'denied' | 'prompt' | null) {
      const loaded = await load();
      native.permission!.value = permission;
      await flushPromises();
      return loaded;
    }

    it('leaves a due "Get moving" notice to the scheduled notification, from S on', async () => {
      const { notify, banners } = await loadNative('granted');

      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('system');
      expect(native.confirm).toHaveBeenCalledWith(
        { reminderId: 'r1', title: 'Time to get moving', body: BODY, loud: false, path: '/' },
        Date.parse(STATE.setOff),
      );
      expect(FakeNotification.constructed).toBe(0);
      await flushPromises();
      expect(banners.banners).toEqual([]);
    });

    it('posts a cancellation at once as a notification of its own kind', async () => {
      const { notify } = await loadNative('granted');
      const journey: Reminder = { ...REMINDER, source: { kind: 'journey', journeyId: 'j 1', rideId: 'r2' } };
      notify.notifyReminder(journey, { ...STATE, cancelled: true }, 'cancelled');
      expect(native.post).toHaveBeenCalledWith(
        expect.objectContaining({ reminderId: 'r1', title: 'Ride cancelled', path: '/journeys/j%201' }),
        'cancelled',
      );
    });

    it('runs the loud alarm in the app beside the notification', async () => {
      const { notify, sound, banners } = await loadNative('granted');
      sound.unlockAudio();
      expect(notify.notifyReminder({ ...REMINDER, loudAlarm: true }, STATE, 'getMoving')).toBe('system');
      expect(native.confirm).toHaveBeenCalledWith(expect.objectContaining({ loud: true }), expect.any(Number));
      expect(banners.banners[0]).toMatchObject({ kind: 'getMoving', alarming: true });
    });

    it('shows a banner when the notice could not be posted', async () => {
      native.confirm.mockResolvedValue('failed');
      const { notify, banners } = await loadNative('granted');
      notify.notifyReminder(REMINDER, STATE, 'getMoving');
      await flushPromises();
      expect(banners.banners[0]).toMatchObject({ kind: 'getMoving', text: `Time to get moving: ${BODY}` });
    });

    it('shows banners while the app may not post notifications', async () => {
      const { notify, banners } = await loadNative('denied');
      expect(notify.notificationChannel.value).toBe('blocked');
      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('banner');
      expect(native.confirm).not.toHaveBeenCalled();
      expect(banners.banners).toHaveLength(1);

      native.permission!.value = 'prompt';
      await flushPromises();
      expect(notify.notificationChannel.value).toBe('system');
      expect(notify.notifyReminder(REMINDER, STATE, 'getMoving')).toBe('banner');
      expect(native.confirm).not.toHaveBeenCalled();
    });

    it('shows a missed set-off as a banner only', async () => {
      const { notify } = await loadNative('granted');
      expect(notify.notifyReminder(REMINDER, STATE, 'missed')).toBe('banner');
      expect(native.confirm).not.toHaveBeenCalled();
      expect(native.post).not.toHaveBeenCalled();
    });

    it("asks for the app's permission instead of the browser's", async () => {
      const { notify } = await loadNative('prompt');
      installNotification('default');
      notify.requestNotificationPermission();
      expect(native.request).toHaveBeenCalledTimes(1);
      expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    });
  });
});
