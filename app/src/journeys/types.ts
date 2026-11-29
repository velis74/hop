import type { Operator, Stop, TransportMode } from '../api/hopwatch-api';

/** The device value that holds the journeys. */
export const JOURNEYS_KEY = 'hopwatch.journeys';
/** The storage format this version of the app reads and writes. */
export const JOURNEYS_VERSION = 1;
export const MAX_JOURNEYS = 20;
/** Main and alternative stays of one journey together. */
export const MAX_STAYS = 30;
export const MAX_ALTERNATIVES = 10;
export const MAX_UNCLASSIFIED = 20;
export const MAX_JOURNEY_NAME_LENGTH = 60;
export const MAX_STAY_NAME_LENGTH = 80;
export const MAX_NIGHTS = 365;
export const MAX_SIGHTS_LENGTH = 2000;
export const MAX_TRANSPORT_DESCRIPTION_LENGTH = 200;
/** Points kept per leg; a longer path is reduced when the connection is stored. */
export const MAX_GEOMETRY_POINTS = 50;
/** Decimals of a stored geometry coordinate. */
export const GEOMETRY_DECIMALS = 5;
export const DEFAULT_CURRENCY = 'EUR';

/** `point` is a map point or typed coordinates. */
export type StayKind = 'stop' | 'place' | 'address' | 'point';

/** A stop as `/api/v1/stops` gives it, kept with a stay. */
export type StayStop = Stop;

export interface Stay {
  id: string;
  /** 1–80 characters. */
  name: string;
  kind: StayKind;
  lat: number;
  lon: number;
  /** IANA zone in which the stay's times are shown; absent: the device zone. */
  timeZone?: string;
  /** The stop used to plan from and to the stay: the stay itself for `stop`, else the nearest stop found, or null. */
  stop: StayStop | null;
  /** ISO 8601 with offset, or null. */
  arrival: string | null;
  departure: string | null;
  /** Integer 0–365. */
  nights: number;
  /** At most 2000 characters. */
  sights: string;
}

/** A stop of a stored leg. */
export interface JourneyLegStop {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
  /** IANA zone of the stop; null when unknown. */
  timeZone: string | null;
  /** The planner leg's platform, replaced by the trip status's platform when known. */
  platform: string | null;
}

export interface RidePlan {
  departure: string | null;
  arrival: string | null;
  /** Decimal point, at most two decimals (`"12.40"`), or null. */
  price: string | null;
}

export interface RideRealisation {
  used: boolean;
  /** `used` was set by the user; automatic updates leave it. */
  usedByUser: boolean;
  paid: boolean;
  pricePaid: string | null;
  hasTicket: boolean;
  missed: boolean;
  /** Actual times, ISO 8601 or null. */
  departure: string | null;
  arrival: string | null;
  departureByUser: boolean;
  arrivalByUser: boolean;
  cancelled: boolean;
  notInTimetable: boolean;
}

export interface RideLeg {
  kind: 'ride';
  /** Unique among the rides of a journey. */
  id: string;
  tripId: string;
  mode: TransportMode;
  line: string | null;
  headsign: string | null;
  operator: Operator | null;
  from: JourneyLegStop;
  to: JourneyLegStop;
  /** Timetable times, ISO 8601 with the stop's offset. */
  scheduledDeparture: string;
  scheduledArrival: string;
  ticketUrl: string | null;
  /** At most 50 `[lat, lon]` points rounded to 5 decimals; empty for unclassified connections. */
  geometry: [number, number][];
  plan: RidePlan;
  realisation: RideRealisation;
}

export interface WalkLeg {
  kind: 'walk';
  from: JourneyLegStop;
  to: JourneyLegStop;
  distanceM: number | null;
  minutes: number;
}

export type ConnectionLeg = RideLeg | WalkLeg;

export interface ConnectionTransport {
  kind: 'connection';
  legs: ConnectionLeg[];
}

export interface WalkTransport {
  kind: 'walk' | 'hike';
  description: string | null;
  departure: string | null;
  arrival: string | null;
}

export interface OtherTransport {
  kind: 'other';
  /** 1–200 characters. */
  description: string;
  departure: string;
  arrival: string;
}

export type SectionTransport = ConnectionTransport | WalkTransport | OtherTransport;

export interface Section {
  id: string;
  fromStayId: string;
  toStayId: string;
  transport: SectionTransport | null;
}

/** A route that leaves the main route at `fromStayId` and rejoins it at `toStayId`; its name is derived. */
export interface Alternative {
  id: string;
  fromStayId: string;
  toStayId: string;
  /** Its own stays between `from` and `to`; none skips the main stays between them. */
  stays: Stay[];
  /** Chain `from → stays… → to`. */
  sections: Section[];
}

export interface UnclassifiedConnection {
  id: string;
  legs: ConnectionLeg[];
}

export interface Journey {
  id: string;
  name: string;
  /** Three upper-case letters. */
  currency: string;
  /** ISO 8601 of the last start, or null. */
  startedAt: string | null;
  endedAt: string | null;
  reportOpened: boolean;
  /** The main stays in route order. */
  stays: Stay[];
  /** One section per consecutive pair of main stays, in route order. */
  sections: Section[];
  alternatives: Alternative[];
  unclassified: UnclassifiedConnection[];
}

export interface StoredJourneys {
  version: number;
  activeJourneyId: string | null;
  journeys: Journey[];
}

/** The main route or one alternative of a journey. */
export type RouteRef = { kind: 'main' } | { kind: 'alternative'; alternativeId: string };
