import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReminderRide } from '../composables/use-reminder-text';
import { unlockAudio } from '../reminders/alarm-sound';
import { requestNotificationPermission } from '../reminders/notify';
import type { Reminder, ReminderState } from '../reminders/types';
import { useReminderBannersStore } from '../stores/reminder-banners';
import { REMINDER_DEFAULTS_KEY, REMINDERS_KEY, useRemindersStore } from '../stores/reminders';
import { flushPromises, mountApp } from '../test-utils';

import ReminderBell from './reminder-bell.vue';

vi.mock('../reminders/alarm-sound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../reminders/alarm-sound')>()),
  unlockAudio: vi.fn(),
}));
const native = vi.hoisted(() => ({
  exact: null as { value: boolean | null } | null,
  failed: null as { value: readonly string[] } | null,
  permission: null as { value: 'granted' | 'denied' | 'prompt' | null } | null,
  allowExact: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
  setClockAlarm: vi.fn(async (): Promise<'set' | 'noClockApp' | 'failed'> => 'set'),
}));

vi.mock('../native/notifications', async (importOriginal) => {
  const { ref } = await import('vue');
  native.exact = ref<boolean | null>(null);
  native.failed = ref<readonly string[]>([]);
  native.permission = ref<'granted' | 'denied' | 'prompt' | null>(null);
  return {
    ...(await importOriginal<typeof import('../native/notifications')>()),
    nativeExactAlarms: native.exact,
    nativeScheduleFailed: native.failed,
    nativeNotificationPermission: native.permission,
    allowExactAlarms: native.allowExact,
    refreshNativeStatus: native.refresh,
  };
});
vi.mock('../native/hopwatch-alarm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../native/hopwatch-alarm')>()),
  setClockAlarm: native.setClockAlarm,
}));
vi.mock('../reminders/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../reminders/notify')>()),
  requestNotificationPermission: vi.fn(),
}));

/** 07:50 in Ljubljana. */
const NOW = '2026-12-01T07:50:00+01:00';
const BOARDING = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  timeZone: 'Europe/Ljubljana',
};
const RIDE: ReminderRide = {
  source: { kind: 'route', routeId: 'R6' },
  tripId: 'e2e-lpv-2418',
  mode: 'rail',
  line: 'LPV 2418',
  boarding: BOARDING,
  scheduledDeparture: '2026-12-01T08:30:00+01:00',
};

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: 'reminder-1',
    ...RIDE,
    minutesBefore: 3,
    reservePercent: 20,
    useLocation: false,
    loudAlarm: false,
    sound: 'chime',
    notifiedAt: null,
    ...overrides,
  };
}

function state(overrides: Partial<ReminderState> = {}): ReminderState {
  return {
    expectedDeparture: '2026-12-01T08:30:00+01:00',
    delayMinutes: 0,
    platform: '2',
    walkMinutes: 6,
    walkReason: 'planned',
    setOff: '2026-12-01T07:19:00Z',
    cancelled: false,
    notified: false,
    ...overrides,
  };
}

function seed(reminders: Reminder[], version = 1): void {
  window.localStorage.setItem(REMINDERS_KEY, JSON.stringify({ version, reminders }));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await wait(10);
    await flushPromises();
  }
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.v-overlay--active[role="dialog"]');
}

function button(name: string): HTMLButtonElement | undefined {
  return [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
}

/** The input labelled `label` in the dialog. */
function input(label: string): HTMLInputElement {
  const found = [...(dialog()?.querySelectorAll<HTMLLabelElement>('label[for]') ?? [])].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  const id = found?.getAttribute('for');
  const element = id ? document.getElementById(id) : null;
  if (!(element instanceof HTMLInputElement)) throw new Error(`No input "${label}"`);
  return element;
}

/** Types `value` into the focused input, as the user does. */
function type(element: HTMLInputElement, value: string): void {
  element.focus();
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function describedTexts(element: HTMLElement): string[] {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '');
}

async function openDialog(ride: ReminderRide = RIDE) {
  const mounted = await mountApp(ReminderBell, { props: { ride, rideName: 'Train LPV 2418' } });
  await flushPromises();
  const bell = mounted.wrapper.get('button').element as HTMLButtonElement;
  bell.focus();
  bell.click();
  await settle();
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  // The stores of this app: a pending timer of an earlier test's dialog that calls a store action makes that test's
  // pinia the active one.
  return {
    ...mounted,
    bell,
    store: useRemindersStore(mounted.pinia),
    banners: useReminderBannersStore(mounted.pinia),
  };
}

describe('ReminderDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    vi.mocked(unlockAudio).mockClear();
    vi.mocked(requestNotificationPermission).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('is titled and described by the ride, opens with the defaults and focuses "Remind me"', async () => {
    await openDialog();
    const root = dialog()!;
    const title = document.getElementById(root.getAttribute('aria-labelledby')!)!;
    expect(title.tagName).toBe('H2');
    expect(title.textContent?.trim()).toBe('Get moving reminder');
    expect(describedTexts(root)).toEqual(['Train LPV 2418 from Ljubljana at 08:30']);

    const remindMe = input('Remind me');
    expect(remindMe.checked).toBe(true);
    await vi.waitFor(() => expect(document.activeElement).toBe(remindMe));
    expect(input('Minutes before').value).toBe('3');
    expect(input('Reserve time (% of the time to the stop)').value).toBe('20');
    expect(input('Use my location').checked).toBe(false);
    expect(input('Loud alarm').checked).toBe(false);
    expect(root.textContent).toContain('Chime');
  });

  it('starts a new reminder from the stored defaults', async () => {
    window.localStorage.setItem(
      REMINDER_DEFAULTS_KEY,
      JSON.stringify({
        version: 1,
        minutesBefore: 5,
        reservePercent: 50,
        useLocation: true,
        loudAlarm: true,
        sound: 'beeps',
      }),
    );
    await openDialog();
    expect(input('Minutes before').value).toBe('5');
    expect(input('Reserve time (% of the time to the stop)').value).toBe('50');
    expect(input('Use my location').checked).toBe(true);
    expect(input('Loud alarm').checked).toBe(true);
    expect(dialog()!.textContent).toContain('Beeps');
  });

  it('has "Cancel" and "Save" and no clock app action, and says reminders work only while open', async () => {
    await openDialog();
    expect(button('Cancel')).toBeDefined();
    expect(button('Save')).toBeDefined();
    expect(button('Play sound')).toBeDefined();
    expect(dialog()!.textContent).not.toContain('clock app');
    expect(dialog()!.textContent).toContain('Reminders work only while Hopwatch is open in this browser.');
  });

  it('disables the settings, without hiding them, while "Remind me" is unchecked', async () => {
    await openDialog();
    input('Remind me').click();
    await settle();
    expect(input('Minutes before').disabled).toBe(true);
    expect(input('Reserve time (% of the time to the stop)').disabled).toBe(true);
    expect(input('Use my location').disabled).toBe(true);
    expect(input('Loud alarm').disabled).toBe(true);
    input('Remind me').click();
    await settle();
    expect(input('Minutes before').disabled).toBe(false);
  });

  it('saves a new reminder, closes, returns focus to the bell and announces it after 500 ms', async () => {
    const { bell, store, banners } = await openDialog();
    input('Use my location').click();
    await settle();
    button('Save')!.click();
    await settle();

    expect(unlockAudio).toHaveBeenCalledTimes(1);
    expect(requestNotificationPermission).toHaveBeenCalledTimes(1);
    expect(store.reminders).toHaveLength(1);
    expect(store.reminders[0]).toMatchObject({
      ...RIDE,
      minutesBefore: 3,
      reservePercent: 20,
      useLocation: true,
      loudAlarm: false,
      sound: 'chime',
      notifiedAt: null,
    });
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(bell));
    expect(banners.announcement).toBe('');
    await wait(550);
    await flushPromises();
    expect(banners.announcement).toBe('Reminder on for Train LPV 2418 from Ljubljana.');
  });

  it('removes an existing reminder when saved with "Remind me" unchecked', async () => {
    seed([reminder()]);
    const { store, banners } = await openDialog();
    input('Remind me').click();
    await settle();
    button('Save')!.click();
    await settle();
    expect(requestNotificationPermission).not.toHaveBeenCalled();
    expect(unlockAudio).toHaveBeenCalledTimes(1);
    expect(store.reminders).toHaveLength(0);
    await wait(550);
    await flushPromises();
    expect(banners.announcement).toBe('Reminder off for Train LPV 2418 from Ljubljana.');
  });

  it('does nothing for a new reminder saved with "Remind me" unchecked', async () => {
    const { store, banners } = await openDialog();
    input('Remind me').click();
    await settle();
    button('Save')!.click();
    await settle();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(store.reminders).toHaveLength(0);
    await wait(550);
    expect(banners.announcement).toBe('');
  });

  it('keeps the dialog open on an invalid value and focuses the first invalid field with its error', async () => {
    const { store } = await openDialog();
    type(input('Minutes before'), '');
    type(input('Reserve time (% of the time to the stop)'), '2.5');
    await settle();
    button('Save')!.click();
    await settle();
    expect(dialog()).not.toBeNull();
    expect(store.reminders).toHaveLength(0);
    expect(dialog()!.textContent).toContain('Enter a whole number from 0 to 60.');
    expect(dialog()!.textContent).toContain('Enter a whole number from 0 to 100.');
    await vi.waitFor(() => expect(document.activeElement).toBe(input('Minutes before')));
  });

  it('rejects a value out of range', async () => {
    await openDialog();
    type(input('Minutes before'), '61');
    await settle();
    button('Save')!.click();
    await settle();
    expect(dialog()!.textContent).toContain('Enter a whole number from 0 to 60.');
    await vi.waitFor(() => expect(document.activeElement).toBe(input('Minutes before')));
  });

  it('closes on "Cancel" and on Escape without a change, focus back on the bell', async () => {
    seed([reminder()]);
    const { bell, store } = await openDialog();
    type(input('Minutes before'), '10');
    await settle();
    button('Cancel')!.click();
    await settle();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(bell));
    expect(store.reminders[0].minutesBefore).toBe(3);

    bell.click();
    await settle();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(input('Minutes before').value).toBe('3');
    input('Minutes before').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(bell));
    expect(store.reminders[0].minutesBefore).toBe(3);
  });

  it('prefills an existing reminder and shows its status line in the description', async () => {
    seed([reminder({ minutesBefore: 3, reservePercent: 20, useLocation: true, sound: 'bell' })]);
    const { store } = await openDialog();
    store.setState('reminder-1', state());
    await settle();
    expect(input('Use my location').checked).toBe(true);
    expect(dialog()!.textContent).toContain('Bell');
    expect(describedTexts(dialog()!)).toEqual([
      'Train LPV 2418 from Ljubljana at 08:30',
      'Set off at 08:19: 6 min to the stop, 2 min reserve, 3 min before.',
    ]);
  });

  it('shows every status of the time to the stop', async () => {
    seed([reminder()]);
    const { store } = await openDialog();
    const lines = async (value: Partial<ReminderState>): Promise<string[]> => {
      store.setState('reminder-1', state(value));
      await settle();
      return describedTexts(dialog()!).slice(1);
    };
    expect(await lines({ walkReason: 'estimated', walkMinutes: 8, setOff: '2026-12-01T07:17:00Z' })).toEqual([
      'Set off at 08:17: about 8 min to the stop, 2 min reserve, 3 min before.',
    ]);
    expect(await lines({ walkReason: 'atStop', walkMinutes: 0, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Set off at 08:27: you are at the stop, 3 min before the departure.',
    ]);
    expect(await lines({ walkReason: 'pending', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Working out the time to the stop…',
    ]);
    expect(await lines({ walkReason: 'waiting', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Set off at 08:27: 3 min before the departure.',
      'Your location is used from 06:27 to work out the time to the stop.',
    ]);
    expect(await lines({ walkReason: 'locationOff', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Set off at 08:27: 3 min before the departure.',
      'Your location is off for this reminder.',
    ]);
    expect(await lines({ walkReason: 'noLocation', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Set off at 08:27: 3 min before the departure.',
      'Your location is not available.',
    ]);
    expect(await lines({ walkReason: 'tooFar', walkMinutes: null, setOff: '2026-12-01T07:27:00Z' })).toEqual([
      'Set off at 08:27: 3 min before the departure.',
      'Too far to walk to the stop.',
    ]);
  });

  it('names the expected time and the delay of a delayed ride', async () => {
    seed([reminder()]);
    const { store } = await openDialog();
    store.setState(
      'reminder-1',
      state({ expectedDeparture: '2026-12-01T08:34:00+01:00', delayMinutes: 4, setOff: '2026-12-01T07:23:00Z' }),
    );
    await settle();
    expect(describedTexts(dialog()!)[0]).toBe('Train LPV 2418 from Ljubljana at 08:34 (+4 min)');
    store.setState(
      'reminder-1',
      state({ expectedDeparture: '2026-12-01T08:28:00+01:00', delayMinutes: -2, setOff: '2026-12-01T07:17:00Z' }),
    );
    await settle();
    expect(describedTexts(dialog()!)[0]).toBe('Train LPV 2418 from Ljubljana at 08:28 (−2 min)');
  });

  it('keeps an update of the same departure notified', async () => {
    seed([reminder({ notifiedAt: '2026-12-01T07:19:00Z' })]);
    const { store } = await openDialog();
    type(input('Minutes before'), '5');
    await settle();
    button('Save')!.click();
    await settle();
    expect(store.reminders).toHaveLength(1);
    expect(store.reminders[0]).toMatchObject({
      id: 'reminder-1',
      minutesBefore: 5,
      notifiedAt: '2026-12-01T07:19:00Z',
    });
  });

  it('stays open with an alert when 20 reminders are stored', async () => {
    seed(
      Array.from({ length: 20 }, (_, index) =>
        reminder({ id: `reminder-${index}`, tripId: `trip-${index}`, source: { kind: 'route', routeId: 'R1' } }),
      ),
    );
    const { store } = await openDialog();
    button('Save')!.click();
    await settle();
    expect(dialog()).not.toBeNull();
    expect(store.reminders).toHaveLength(20);
    const alert = dialog()!.querySelector('p[role="alert"]');
    expect(alert?.textContent?.trim()).toBe('You have 20 reminders, the most Hopwatch keeps. Turn one off first.');
  });

  it('disables "Save" and says so for reminders of a newer version', async () => {
    seed([reminder()], 2);
    await openDialog();
    expect(button('Save')!.disabled).toBe(true);
    expect(dialog()!.textContent).toContain(
      'These reminders were saved by a newer version of Hopwatch and cannot be changed here.',
    );
  });

  it('shows the location notice while the position watch runs', async () => {
    seed([reminder({ useLocation: true })]);
    const { store } = await openDialog();
    store.setLocationIds(['reminder-1']);
    await settle();
    await vi.waitFor(() => expect(dialog()!.textContent).toContain('Hopwatch is using your location for 1 reminder.'));
    button('Stop using my location')!.click();
    await settle();
    expect(store.reminders[0].useLocation).toBe(false);
    await vi.waitFor(() => expect(input('Use my location').checked).toBe(false));
  });

  it('is in Slovenian with the Slovenian names', async () => {
    const mounted = await mountApp(ReminderBell, { props: { ride: RIDE, rideName: 'Vlak LPV 2418' }, locale: 'sl' });
    await flushPromises();
    const bell = mounted.wrapper.get('button').element as HTMLButtonElement;
    expect(bell.getAttribute('aria-label')).toBe('Opomnik za odhod: Vlak LPV 2418, Ljubljana, ob 08:30');
    bell.click();
    await settle();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(document.getElementById(dialog()!.getAttribute('aria-labelledby')!)?.textContent?.trim()).toBe(
      'Opomnik za odhod',
    );
    expect(button('Shrani')).toBeDefined();
  });

  describe('in the native app', () => {
    function stubNative(platform: 'android' | 'ios'): void {
      vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
    }

    beforeEach(() => {
      native.exact!.value = null;
      native.failed!.value = [];
      native.permission!.value = 'granted';
      native.allowExact.mockClear();
      native.refresh.mockClear();
      native.setClockAlarm.mockClear().mockResolvedValue('set');
    });

    it('says reminders come while closed, with the Android loud alarm hint, and reads the status', async () => {
      stubNative('android');
      await openDialog();
      const text = dialog()!.textContent!;
      expect(text).toContain('Reminders come as notifications also while Hopwatch is closed or in the background.');
      expect(text).not.toContain('Reminders work only while Hopwatch is open in this browser.');
      expect(text).toContain('The notification sounds once at alarm volume, also when the ringer is silent.');
      expect(native.refresh).toHaveBeenCalled();
    });

    it('has the iOS loud alarm hint', async () => {
      stubNative('ios');
      await openDialog();
      expect(dialog()!.textContent).toContain('The notification is time-sensitive and can come through a Focus.');
    });

    it('says when notifications are off', async () => {
      stubNative('ios');
      native.permission!.value = 'denied';
      await openDialog();
      await settle();
      expect(dialog()!.textContent).toContain('Notifications are off for Hopwatch.');
    });

    it('says reminders can come late without exact alarms, with "Allow exact alarms" below', async () => {
      stubNative('android');
      native.exact!.value = false;
      await openDialog();
      await settle();
      const notice = dialog()!.querySelector('[data-reminder-inexact]')!;
      expect(notice.textContent).toContain('a reminder can come late, up to about an hour');
      expect(notice.nextElementSibling?.textContent?.trim()).toBe('Allow exact alarms');
      button('Allow exact alarms')!.click();
      expect(native.allowExact).toHaveBeenCalledTimes(1);
    });

    it("says when the reminder's notification could not be scheduled", async () => {
      stubNative('android');
      seed([reminder()]);
      native.failed!.value = ['reminder-1'];
      await openDialog();
      await settle();
      expect(dialog()!.textContent).toContain('This reminder could not be scheduled on the phone.');
    });

    describe('"Set the alarm in the clock app instead"', () => {
      const CLOCK = 'Set the alarm in the clock app instead';

      it('is offered on Android for a saved reminder that is on, with S less than 24 hours ahead', async () => {
        stubNative('android');
        seed([reminder()]);
        const { store } = await openDialog();
        store.setState('reminder-1', state());
        await settle();
        expect(button(CLOCK)).toBeDefined();
        expect(dialog()!.textContent).toContain("The clock app's alarm does not follow delays.");

        input('Remind me').click();
        await settle();
        expect(button(CLOCK)).toBeUndefined();
      });

      it('is not offered for a new reminder', async () => {
        stubNative('android');
        await openDialog();
        expect(button(CLOCK)).toBeUndefined();
      });

      it('is not offered for a past S or one a day away', async () => {
        stubNative('android');
        seed([reminder()]);
        const { store } = await openDialog();
        store.setState('reminder-1', state({ setOff: '2026-12-01T06:40:00Z' }));
        await settle();
        expect(button(CLOCK)).toBeUndefined();
        store.setState('reminder-1', state({ setOff: '2026-12-02T06:50:00Z' }));
        await settle();
        expect(button(CLOCK)).toBeUndefined();
      });

      it.each(['ios', 'web'] as const)('is not offered on %s', async (platform) => {
        if (platform === 'ios') stubNative('ios');
        seed([reminder()]);
        const { store } = await openDialog();
        store.setState('reminder-1', state());
        await settle();
        expect(button(CLOCK)).toBeUndefined();
      });

      it('sets the clock alarm at S with the message and announces the time set', async () => {
        stubNative('android');
        seed([reminder()]);
        const { store, banners } = await openDialog();
        store.setState('reminder-1', state());
        await settle();
        button(CLOCK)!.click();
        await settle();

        expect(native.setClockAlarm).toHaveBeenCalledWith({
          at: new Date('2026-12-01T07:19:00Z'),
          message: 'Get moving: Train LPV 2418 from Ljubljana',
        });
        const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(
          new Date('2026-12-01T07:19:00Z'),
        );
        expect(banners.announcement).toBe(`Alarm set for ${time} in the clock app.`);
        expect(store.reminders).toHaveLength(1);
      });

      it.each(['noClockApp', 'failed'] as const)('shows an alert when the result is %s', async (result) => {
        stubNative('android');
        native.setClockAlarm.mockResolvedValue(result);
        seed([reminder()]);
        const { store } = await openDialog();
        store.setState('reminder-1', state());
        await settle();
        button(CLOCK)!.click();
        await settle();
        const alert = dialog()!.querySelector('[data-reminder-clock-failed]')!;
        expect(alert.getAttribute('role')).toBe('alert');
        expect(alert.textContent?.trim()).toBe('No clock app could set the alarm.');
      });
    });
  });
});
