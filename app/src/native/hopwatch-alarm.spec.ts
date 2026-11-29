import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  setClockAlarm: vi.fn(),
  ensureAlarmChannel: vi.fn(),
  registerPlugin: vi.fn(),
  coreFactory: vi.fn(),
}));

vi.mock('@capacitor/core', () => {
  native.coreFactory();
  return { registerPlugin: native.registerPlugin };
});

function stubBridge(platform: 'android' | 'ios'): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
}

async function load(): Promise<typeof import('./hopwatch-alarm')> {
  vi.resetModules();
  return import('./hopwatch-alarm');
}

beforeEach(() => {
  native.setClockAlarm.mockReset();
  native.ensureAlarmChannel.mockReset().mockResolvedValue(undefined);
  native.coreFactory.mockReset();
  // A plugin proxy answers every property, `then` included, as Capacitor's does.
  native.registerPlugin.mockReset().mockImplementation(
    () =>
      new Proxy(
        {},
        {
          get: (_, prop) =>
            prop === 'setClockAlarm'
              ? native.setClockAlarm
              : prop === 'ensureAlarmChannel'
                ? native.ensureAlarmChannel
                : () => new Promise(() => undefined),
        },
      ),
  );
});

describe('constants', () => {
  it('name the channels and the iOS sound', async () => {
    const alarm = await load();
    expect(alarm.REMINDER_CHANNEL_ID).toBe('hopwatch-reminders');
    expect(alarm.ALARM_CHANNEL_ID).toBe('hopwatch-alarm');
    expect(alarm.IOS_SOUND).toBe('hopwatch-alert.wav');
  });
});

describe('clockAlarmAvailable', () => {
  it('is false on the web and imports nothing', async () => {
    const alarm = await load();
    expect(alarm.clockAlarmAvailable()).toBe(false);
    expect(native.coreFactory).not.toHaveBeenCalled();
  });

  it('is false on iOS', async () => {
    stubBridge('ios');
    expect((await load()).clockAlarmAvailable()).toBe(false);
  });

  it('is true on Android and imports nothing', async () => {
    stubBridge('android');
    const alarm = await load();
    expect(alarm.clockAlarmAvailable()).toBe(true);
    expect(native.coreFactory).not.toHaveBeenCalled();
  });
});

describe('setClockAlarm', () => {
  it('passes the device-local hour and minute of the time and the message', async () => {
    stubBridge('android');
    native.setClockAlarm.mockResolvedValue({ result: 'set' });
    const alarm = await load();

    const result = await alarm.setClockAlarm({ at: new Date(2026, 10, 29, 7, 42, 55), message: 'Get moving' });

    expect(result).toBe('set');
    expect(native.registerPlugin).toHaveBeenCalledWith('HopwatchAlarm');
    expect(native.setClockAlarm).toHaveBeenCalledWith({ hour: 7, minutes: 42, message: 'Get moving' });
  });

  it('reports that no clock app can take the alarm', async () => {
    stubBridge('android');
    native.setClockAlarm.mockResolvedValue({ result: 'noClockApp' });
    const alarm = await load();
    expect(await alarm.setClockAlarm({ at: new Date(), message: 'x' })).toBe('noClockApp');
  });

  it('reports a failure instead of rejecting', async () => {
    stubBridge('android');
    native.setClockAlarm.mockRejectedValue(new Error('ActivityNotFound'));
    const alarm = await load();
    expect(await alarm.setClockAlarm({ at: new Date(), message: 'x' })).toBe('failed');
  });

  it('reports a failure on an unknown result', async () => {
    stubBridge('android');
    native.setClockAlarm.mockResolvedValue({ result: 'other' });
    const alarm = await load();
    expect(await alarm.setClockAlarm({ at: new Date(), message: 'x' })).toBe('failed');
  });

  it('does nothing on iOS and on the web', async () => {
    let alarm = await load();
    expect(await alarm.setClockAlarm({ at: new Date(), message: 'x' })).toBe('failed');
    stubBridge('ios');
    alarm = await load();
    expect(await alarm.setClockAlarm({ at: new Date(), message: 'x' })).toBe('failed');
    expect(native.coreFactory).not.toHaveBeenCalled();
    expect(native.setClockAlarm).not.toHaveBeenCalled();
  });

  it('registers the plugin once', async () => {
    stubBridge('android');
    native.setClockAlarm.mockResolvedValue({ result: 'set' });
    const alarm = await load();
    await alarm.setClockAlarm({ at: new Date(), message: 'x' });
    await alarm.setClockAlarm({ at: new Date(), message: 'y' });
    expect(native.registerPlugin).toHaveBeenCalledTimes(1);
  });
});

describe('ensureAlarmChannel', () => {
  it('creates the alarm channel on Android', async () => {
    stubBridge('android');
    const alarm = await load();

    await alarm.ensureAlarmChannel({ name: 'Loud alarms', description: 'At alarm volume.' });

    expect(native.ensureAlarmChannel).toHaveBeenCalledWith({
      id: 'hopwatch-alarm',
      name: 'Loud alarms',
      description: 'At alarm volume.',
    });
  });

  it('passes a failure on', async () => {
    stubBridge('android');
    native.ensureAlarmChannel.mockRejectedValue(new Error('no'));
    const alarm = await load();
    await expect(alarm.ensureAlarmChannel({ name: 'a', description: 'b' })).rejects.toThrow('no');
  });

  it('does nothing on iOS and on the web', async () => {
    let alarm = await load();
    await alarm.ensureAlarmChannel({ name: 'a', description: 'b' });
    stubBridge('ios');
    alarm = await load();
    await alarm.ensureAlarmChannel({ name: 'a', description: 'b' });
    expect(native.coreFactory).not.toHaveBeenCalled();
    expect(native.ensureAlarmChannel).not.toHaveBeenCalled();
  });
});
