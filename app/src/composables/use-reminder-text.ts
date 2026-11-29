import { useI18n } from 'vue-i18n';

import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import { locationWindowStart, reserveMinutes } from '../reminders/schedule';
import type { Reminder, ReminderState, ReminderStop } from '../reminders/types';

import { knownZone } from './time-zone';
import { formatJourneyTime } from './use-journey-text';

/** The ride a bell is for: its source, trip, boarding stop and scheduled departure there. */
export type ReminderRide = Pick<Reminder, 'source' | 'tripId' | 'mode' | 'line' | 'boarding' | 'scheduledDeparture'>;

/** The signed minutes of a delay as the app writes them: "+4", "−2", "0". */
export function signedMinutes(minutes: number): string {
  if (minutes > 0) return `+${minutes}`;
  if (minutes < 0) return `−${-minutes}`;
  return '0';
}

/** Texts of the "Get moving" bell and dialog in the interface language. */
export function useReminderText() {
  const { t, locale } = useI18n();

  /** `iso` in the stop's zone: "08:30", or "Tue 1 Dec 08:30" when that is not today there. */
  function time(iso: string, stop: Pick<ReminderStop, 'timeZone'>): string {
    return formatJourneyTime(LOCALE_TAGS[locale.value as SupportedLocale], iso, knownZone(stop.timeZone));
  }

  /** The bell's accessible name for the ride `ride` from `stop` at the scheduled departure. */
  function bellName(ride: string, stop: ReminderStop, scheduledDeparture: string): string {
    return t('reminders.bell.name', { ride, stop: stop.name, time: time(scheduledDeparture, stop) });
  }

  /** The bell's status text; null without a reminder. */
  function bellStatus(reminder: Reminder | null | undefined, state: ReminderState | undefined): string | null {
    if (!reminder) return null;
    if (state?.notified || reminder.notifiedAt) return t('reminders.bell.notified');
    if (!state || state.walkReason === 'pending') return t('reminders.bell.on');
    const setOff = time(state.setOff, reminder.boarding);
    return state.walkReason === 'tooFar'
      ? t('reminders.bell.setOffTooFar', { time: setOff })
      : t('reminders.bell.setOff', { time: setOff });
  }

  /** The dialog's ride line; with a known delay other than 0 the expected time and the delay. */
  function rideLine(
    ride: string,
    stop: ReminderStop,
    scheduledDeparture: string,
    state: ReminderState | undefined,
  ): string {
    const delay = state?.delayMinutes ?? null;
    if (state && delay !== null && delay !== 0) {
      return t('reminders.dialog.rideDelayed', {
        ride,
        stop: stop.name,
        time: time(state.expectedDeparture, stop),
        delay: signedMinutes(delay),
      });
    }
    return t('reminders.dialog.ride', { ride, stop: stop.name, time: time(scheduledDeparture, stop) });
  }

  /** The status paragraphs of an existing reminder in the dialog. */
  function statusLines(reminder: Reminder, state: ReminderState | undefined): string[] {
    if (!state || state.walkReason === 'pending') return [t('reminders.status.pending')];
    const setOff = time(state.setOff, reminder.boarding);
    const before = reminder.minutesBefore;
    const noWalk = t('reminders.status.noWalk', { time: setOff, before });
    switch (state.walkReason) {
      case 'planned':
      case 'estimated': {
        const walk = state.walkMinutes ?? 0;
        return [
          t(`reminders.status.${state.walkReason === 'planned' ? 'walk' : 'estimated'}`, {
            time: setOff,
            walk,
            reserve: reserveMinutes(walk, reminder),
            before,
          }),
        ];
      }
      case 'atStop':
        return [t('reminders.status.atStop', { time: setOff, before })];
      case 'waiting': {
        const start = new Date(locationWindowStart(state.expectedDeparture, reminder));
        return [noWalk, t('reminders.status.waiting', { time: time(start.toISOString(), reminder.boarding) })];
      }
      default:
        return [noWalk, t(`reminders.status.${state.walkReason}`)];
    }
  }

  return { time, bellName, bellStatus, rideLine, statusLines };
}
