import { readonly, type Ref, ref, watch } from 'vue';

import { knownZone } from '../composables/time-zone';
import { formatJourneyTime } from '../composables/use-journey-text';
import { signedMinutes } from '../composables/use-reminder-text';
import i18n, { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { type ReminderBanner, useReminderBannersStore } from '../stores/reminder-banners';

import { audioState, playSound, prepareAudio } from './alarm-sound';
import type { Reminder, ReminderNoticeKind, ReminderState } from './types';

/**
 * How reminders reach the user: `system` notifications (permission granted or still to be asked), `blocked` (no
 * Notification API or permission denied: in-page banners) or `pageOnly` (the browser refused to create a notification
 * during this page load: in-page banners).
 */
export type NotificationChannel = 'system' | 'blocked' | 'pageOnly';

const channel = ref<NotificationChannel>(currentChannel());
/** The page load's notification channel. */
export const notificationChannel: Readonly<Ref<NotificationChannel>> = readonly(channel);

function notificationApi(): typeof Notification | undefined {
  return (globalThis as { Notification?: typeof Notification }).Notification;
}

function currentChannel(): NotificationChannel {
  const api = notificationApi();
  return !api || api.permission === 'denied' ? 'blocked' : 'system';
}

function refreshChannel(): void {
  if (channel.value !== 'pageOnly') channel.value = currentChannel();
}

/**
 * Asks for the notification permission when it is not yet decided; the call is synchronous, so that it runs inside
 * the user gesture. The channel follows the answer.
 */
export function requestNotificationPermission(): void {
  const api = notificationApi();
  if (!api || api.permission !== 'default') {
    refreshChannel();
    return;
  }
  try {
    // Older Safari answers through the callback only.
    const answer = api.requestPermission(() => refreshChannel()) as Promise<NotificationPermission> | undefined;
    answer?.then(refreshChannel, refreshChannel);
  } catch {
    refreshChannel();
  }
}

let navigate: ((path: string) => void) | null = null;

/** Sets how a click on a system notification opens a page of the app. */
export function setNotificationNavigator(navigator: ((path: string) => void) | null): void {
  navigate = navigator;
}

/* ---- Texts ---- */

function t(key: string, params: Record<string, unknown> = {}): string {
  return (i18n.global.t as (key: string, params: Record<string, unknown>) => string)(key, params);
}

function languageTag(): string {
  return LOCALE_TAGS[i18n.global.locale.value as SupportedLocale];
}

/** `value` in the stop's zone: "08:30", or "Tue 1 Dec 08:30" when that is not today there. */
export function reminderTime(value: string, timeZone: string | null): string {
  return formatJourneyTime(languageTag(), value, knownZone(timeZone));
}

/**
 * The ride as the list of its bell names it: "Train LPV 2418", or the mode alone without a line; a journey ride as the
 * journey pages do ("Ride 12" for mode other), a route card's ride as the card does ("Service 12").
 */
export function reminderRide(reminder: Pick<Reminder, 'mode' | 'line' | 'source'>): string {
  if (reminder.source.kind === 'journey') {
    return reminder.line
      ? t(`journeyEditor.rideName.${reminder.mode}`, { line: reminder.line })
      : t(`journeyEditor.rideMode.${reminder.mode}`);
  }
  return t('journey.rideNoHeadsign', {
    mode: t(`departures.modes.${reminder.mode}`),
    line: reminder.line ?? '',
  }).trim();
}

export interface ReminderTexts {
  title: string;
  body: string;
  /** The text of an in-page banner. */
  banner: string;
  /** The accessible name of an in-page banner. */
  label: string;
}

/** The notification title and body, and the banner text and name, of a notice of `kind`. */
export function reminderTexts(reminder: Reminder, state: ReminderState, kind: ReminderNoticeKind): ReminderTexts {
  const ride = reminderRide(reminder);
  const stop = reminder.boarding.name;
  const zone = reminder.boarding.timeZone;
  const label = t('reminders.banner.label', { ride, stop });
  const scheduled = reminderTime(reminder.scheduledDeparture, zone);
  if (kind === 'missed') {
    const text = t('reminders.banner.missed', { ride, stop, time: scheduled });
    return { title: text, body: '', banner: text, label };
  }
  if (kind === 'cancelled') {
    const body = t('reminders.notification.cancelledBody', {
      ride,
      stop,
      time: scheduled,
    });
    return {
      title: t('reminders.notification.cancelledTitle'),
      body,
      banner: t('reminders.banner.cancelled', { body }),
      label,
    };
  }
  const time = reminderTime(state.expectedDeparture, zone);
  const delayed = state.delayMinutes !== null && state.delayMinutes !== 0;
  let body = delayed
    ? t('reminders.notification.departureDelayed', {
        ride,
        stop,
        time,
        delay: signedMinutes(state.delayMinutes!),
      })
    : t('reminders.notification.departure', { ride, stop, time });
  if (state.platform) body += `, ${t('reminders.notification.platform', { platform: state.platform })}`;
  body += '.';
  if ((state.walkReason === 'planned' || state.walkReason === 'estimated') && state.walkMinutes !== null)
    body += ` ${t('reminders.notification.walk', { walk: state.walkMinutes })}`;
  else if (state.walkReason === 'tooFar') body += ` ${t('reminders.status.tooFar')}`;
  return {
    title: t('reminders.notification.getMovingTitle'),
    body,
    banner: t('reminders.banner.getMoving', { body }),
    label,
  };
}

/* ---- Delivery ---- */

let sequence = 0;

/** The page of the reminder: the start page for a route, the journey's page for a journey. */
function reminderPath(reminder: Reminder): string {
  return reminder.source.kind === 'journey' ? `/journeys/${encodeURIComponent(reminder.source.journeyId)}` : '/';
}

/** Shows a system notification; null when there is no permission or the browser refuses to create one. */
function systemNotification(reminder: Reminder, texts: ReminderTexts, loud: boolean): Notification | null {
  refreshChannel();
  const api = notificationApi();
  if (channel.value !== 'system' || !api || api.permission !== 'granted') return null;
  let notification: Notification;
  try {
    notification = new api(texts.title, {
      body: texts.body,
      tag: `hopwatch-reminder-${reminder.id}`,
      requireInteraction: loud,
    });
  } catch {
    // Browsers that show notifications only from a service worker (Android) throw here.
    channel.value = 'pageOnly';
    return null;
  }
  notification.onclick = () => {
    window.focus();
    notification.close();
    useReminderBannersStore().stopAlarmsFor(reminder.id);
    navigate?.(reminderPath(reminder));
  };
  return notification;
}

/**
 * Plays the banner's sound, or, while the browser blocks audio, marks the banner and plays it once audio is allowed
 * (a loud alarm's 60 s counted from then).
 */
function soundBanner(banner: ReminderBanner, reminder: Reminder, repeat: boolean): void {
  const store = useReminderBannersStore();
  const start = (): void => {
    const current = store.banners.find((candidate) => candidate.id === banner.id);
    if (!current) return;
    current.soundBlocked = false;
    const stop = playSound(reminder.sound, {
      repeat,
      onEnd: () => {
        const ended = store.banners.find((candidate) => candidate.id === banner.id);
        if (ended && ended.stop === stopSound) {
          ended.stop = null;
          ended.alarming = false;
        }
      },
    });
    const stopSound = (): void => stop();
    current.stop = stopSound;
    current.alarming = repeat;
  };
  prepareAudio();
  if (audioState.value === 'running') {
    start();
    return;
  }
  if (audioState.value === 'unavailable') return;
  banner.soundBlocked = true;
  const unwatch = watch(audioState, (state) => {
    if (state !== 'running') return;
    unwatch();
    start();
  });
  banner.stop = unwatch;
}

/**
 * Delivers a notice of `reminder`: a system notification when the channel is `system` and the permission granted,
 * else an in-page banner; with a loud alarm also the banner and the repeating sound. A missed set-off is a banner
 * without sound; a cancellation never repeats. Returns the channel used.
 */
export function notifyReminder(
  reminder: Reminder,
  state: ReminderState,
  kind: ReminderNoticeKind,
): 'system' | 'banner' {
  const store = useReminderBannersStore();
  const texts = reminderTexts(reminder, state, kind);
  const loud = kind === 'getMoving' && reminder.loudAlarm;
  const notification = kind === 'missed' ? null : systemNotification(reminder, texts, loud);
  if (notification && document.visibilityState === 'visible')
    store.announce(
      t('reminders.announce.notification', {
        title: texts.title,
        body: texts.body,
      }),
    );
  if (notification && !loud) return 'system';

  sequence += 1;
  const banner = store.push({
    id: `${reminder.id}-${kind}-${sequence}`,
    reminderId: reminder.id,
    kind,
    text: texts.banner,
    label: texts.label,
  });
  if (kind !== 'missed') soundBanner(banner, reminder, loud);
  return notification ? 'system' : 'banner';
}
