import { nativePlatform } from './platform';

/** Android channel of the normal "Get moving" notifications. */
export const REMINDER_CHANNEL_ID = 'hopwatch-reminders';
/** Android channel of the loud alarm: alarm sound and alarm volume. */
export const ALARM_CHANNEL_ID = 'hopwatch-alarm';
/** The notification sound bundled with the iOS app. */
export const IOS_SOUND = 'hopwatch-alert.wav';

/** What `setClockAlarm` did: the clock app took the alarm, no app can take it, or the request failed. */
export type ClockAlarmResult = 'set' | 'noClockApp' | 'failed';

/** The local Android plugin `HopwatchAlarm` in `android/app`. */
interface HopwatchAlarmPlugin {
  setClockAlarm(options: { hour: number; minutes: number; message: string }): Promise<{ result: 'set' | 'noClockApp' }>;
  ensureAlarmChannel(options: { id: string; name: string; description: string }): Promise<void>;
}

// Wrapped in an object: a plugin proxy answers every property, `then` included, so a promise must not resolve to it.
let plugin: Promise<{ alarm: HopwatchAlarmPlugin }> | undefined;

function hopwatchAlarm(): Promise<{ alarm: HopwatchAlarmPlugin }> {
  plugin ??= import('@capacitor/core').then(({ registerPlugin }) => ({
    alarm: registerPlugin<HopwatchAlarmPlugin>('HopwatchAlarm'),
  }));
  return plugin;
}

/** True only on Android, where the clock app can take an alarm. Imports nothing. */
export function clockAlarmAvailable(): boolean {
  return nativePlatform() === 'android';
}

/**
 * Opens the clock app with an alarm at the device-local hour and minute of `at` (seconds are dropped, so the alarm
 * can ring up to 59 s early). Never rejects.
 */
export async function setClockAlarm({ at, message }: { at: Date; message: string }): Promise<ClockAlarmResult> {
  if (!clockAlarmAvailable()) return 'failed';
  try {
    const { result } = await (
      await hopwatchAlarm()
    ).alarm.setClockAlarm({
      hour: at.getHours(),
      minutes: at.getMinutes(),
      message,
    });
    return result === 'set' || result === 'noClockApp' ? result : 'failed';
  } catch {
    return 'failed';
  }
}

/** Android: creates the loud alarm channel or renames it. iOS and web: does nothing. */
export async function ensureAlarmChannel({ name, description }: { name: string; description: string }): Promise<void> {
  if (nativePlatform() !== 'android') return;
  await (await hopwatchAlarm()).alarm.ensureAlarmChannel({ id: ALARM_CHANNEL_ID, name, description });
}
