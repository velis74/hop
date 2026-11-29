import type { TransportMode } from '../api/hopwatch-api';

export const ALARM_SOUNDS = ['chime', 'bell', 'beeps'] as const;
export type AlarmSound = (typeof ALARM_SOUNDS)[number];

/** The settings of a reminder; also the defaults for new reminders. */
export interface ReminderSettings {
  /** Minutes to be at the stop before the departure, an integer 0–60. */
  minutesBefore: number;
  /** Reserve time as a percentage of the time to the stop, an integer 0–100. */
  reservePercent: number;
  useLocation: boolean;
  loudAlarm: boolean;
  sound: AlarmSound;
}

export type ReminderSource =
  { kind: 'route'; routeId: string } | { kind: 'journey'; journeyId: string; rideId: string };

/** The boarding stop of a reminder; `timeZone` null = the browser's zone. */
export interface ReminderStop {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
  timeZone: string | null;
}

/** A "Get moving" reminder for one ride, kept on the device. */
export interface Reminder extends ReminderSettings {
  /** `crypto.randomUUID()`. */
  id: string;
  source: ReminderSource;
  tripId: string;
  mode: TransportMode;
  line: string | null;
  boarding: ReminderStop;
  /** ISO 8601 with the stop's offset. */
  scheduledDeparture: string;
  /** ISO 8601 UTC; set once, when the reminder has notified. */
  notifiedAt: string | null;
}

/** Where the time to the stop comes from, or why it is not known. */
export type WalkReason =
  'planned' | 'estimated' | 'atStop' | 'noLocation' | 'locationOff' | 'tooFar' | 'pending' | 'waiting';

/** Live values of a reminder; kept in memory, never stored. */
export interface ReminderState {
  /** The expected departure at the boarding stop, ISO 8601 with the stop's offset. */
  expectedDeparture: string;
  /** Expected minus scheduled departure; null when no status is known. */
  delayMinutes: number | null;
  /** From the ride status; null when not known. */
  platform: string | null;
  /** Walking minutes to the stop; null when not known. */
  walkMinutes: number | null;
  walkReason: WalkReason;
  /** The set-off moment, ISO 8601 UTC. */
  setOff: string;
  cancelled: boolean;
  /** `notifiedAt` is set, or the reminder notified during this page load. */
  notified: boolean;
}

export type ReminderNoticeKind = 'getMoving' | 'cancelled' | 'missed';
