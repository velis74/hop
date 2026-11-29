import { useI18n } from 'vue-i18n';

import { LOCALE_TAGS, type SupportedLocale } from '../i18n';
import type { LineUpProblem, ZonedTime } from '../journeys/model';
import { stayZone, usableZone } from '../journeys/model';
import type { ConnectionLeg, JourneyLegStop, RideLeg, Stay, WalkLeg } from '../journeys/types';

import { formatTime } from './use-time-format';

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(tag: string, zone: string | undefined): Intl.DateTimeFormat {
  const key = `${tag}|${zone ?? ''}`;
  let found = dateFormatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
    if (zone) dateFormatters.set(key, found);
  }
  return found;
}

/** The calendar day of `instant` in `zone` (else the device's zone), as `YYYY-MM-DD`. */
export function calendarDay(instant: Date, zone?: string): string {
  const key = zone ?? '';
  let found = dayFormatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone });
    if (zone) dayFormatters.set(key, found);
  }
  return found.format(instant);
}

/**
 * `iso` as local time in `zone` (else the device's zone) in the language `tag`: "05:12", or "Tue 1 Dec 05:12" when the
 * date there is not today's date there.
 */
export function formatJourneyTime(tag: string, iso: string, zone: string | undefined, now = new Date()): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return '';
  const time = formatTime(tag, instant, zone);
  if (calendarDay(instant, zone) === calendarDay(now, zone)) return time;
  return `${dateFormatter(tag, zone).format(instant)} ${time}`;
}

/**
 * The dates from `start` to `end` in the language `tag`, each date as the calendar date in its own zone: "1–3 Dec
 * 2026", "1 Dec 2026" for one day, "30 Nov – 2 Dec 2026".
 */
export function formatDateRange(tag: string, start: ZonedTime, end: ZonedTime): string {
  const day = (time: ZonedTime): Date => {
    const [year, month, date] = calendarDay(new Date(time.iso), time.zone).split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, date, 12));
  };
  const format = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const first = day(start);
  const last = day(end);
  return last.getTime() <= first.getTime() ? format.format(first) : format.formatRange(first, last);
}

/** The zone of a leg stop; undefined: the device's zone. */
export function legStopZone(stop: Pick<JourneyLegStop, 'timeZone'>): string | undefined {
  return usableZone(stop.timeZone);
}

/** Texts of the journey pages in the interface language. */
export function useJourneyText() {
  const { t, locale } = useI18n();
  const tag = (): string => LOCALE_TAGS[locale.value as SupportedLocale];

  /** A time with the day when it is not today, in `zone`. */
  function time(iso: string | null | undefined, zone: string | undefined): string {
    return iso ? formatJourneyTime(tag(), iso, zone) : '';
  }

  /** "Train LPV 2418", "Bus 400", "Ride 12" for mode other; the mode alone without a line. */
  function rideName(ride: Pick<RideLeg, 'mode' | 'line'>): string {
    return ride.line
      ? t(`journeyEditor.rideName.${ride.mode}`, { line: ride.line })
      : t(`journeyEditor.rideMode.${ride.mode}`);
  }

  /** "<ride name> to <headsign>", or the ride name without a headsign. */
  function rideTitle(ride: RideLeg): string {
    const name = rideName(ride);
    return ride.headsign ? t('journeyEditor.rideTo', { ride: name, headsign: ride.headsign }) : name;
  }

  /** "Walk 40 m, 1 min", or "Walk 1 min" without a distance. */
  function walkText(walk: WalkLeg): string {
    return walk.distanceM === null
      ? t('journeyEditor.walkMinutes', { minutes: walk.minutes })
      : t('journeyEditor.walkDistance', { distance: Math.round(walk.distanceM), minutes: walk.minutes });
  }

  /** "<from> to <to>". */
  function sectionName(from: Pick<Stay, 'name'>, to: Pick<Stay, 'name'>): string {
    return t('journeyEditor.sectionName', { from: from.name, to: to.name });
  }

  /** The text of a line-up problem of a section. */
  function problemText(problem: LineUpProblem): string {
    switch (problem.kind) {
      case 'gapStart':
        return t('journeyEditor.lineUp.gapStart', { stop: problem.stop, stay: problem.stay });
      case 'gapEnd':
        return t('journeyEditor.lineUp.gapEnd', { stop: problem.stop, stay: problem.stay });
      case 'overlap':
        return t('journeyEditor.lineUp.overlap', {
          departure: time(problem.departure.iso, problem.departure.zone),
          from: problem.previousFrom,
          arrival: time(problem.previousArrival.iso, problem.previousArrival.zone),
        });
      case 'lateArrival':
        return t('journeyEditor.lineUp.lateArrival', {
          arrival: time(problem.arrival.iso, problem.arrival.zone),
          stay: problem.stay,
          departure: time(problem.stayDeparture.iso, problem.stayDeparture.zone),
        });
    }
  }

  /** The planned departure and arrival of a connection, with its first boarding and last exit stop. */
  function connectionEnds(
    legs: readonly ConnectionLeg[],
  ): { departure: string; arrival: string; from: string; to: string } | null {
    const rides = legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
    const first = rides[0];
    const last = rides[rides.length - 1];
    if (!first || !last) return null;
    return {
      departure: time(first.plan.departure ?? first.scheduledDeparture, legStopZone(first.from)),
      arrival: time(last.plan.arrival ?? last.scheduledArrival, legStopZone(last.to)),
      from: first.from.name,
      to: last.to.name,
    };
  }

  return { t, tag, time, rideName, rideTitle, walkText, sectionName, problemText, connectionEnds, stayZone };
}
