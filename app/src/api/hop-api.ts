import axios from 'axios';

import { apiBaseUrl } from '../native/platform';

/** The axios instance for the hop! API: `/api/v1` on the web, on the configured server when native. */
export const api = axios.create({ baseURL: apiBaseUrl(), withCredentials: true });

export type TransportMode = 'rail' | 'bus' | 'tram' | 'other';
export const TRANSPORT_MODES: readonly TransportMode[] = ['rail', 'bus', 'tram', 'other'];
export type DelaySource = 'official' | 'riders' | 'estimate';

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Modes of the services calling at the stop; empty when unknown. */
  modes: TransportMode[];
  /** IANA time zone of the stop; absent on a stop kept on the device without one. */
  time_zone?: string;
}

export interface NearbyStop extends Stop {
  distance_m: number;
  /** The place the vehicles leaving the stop head towards; null when not known. */
  direction: string | null;
}

/** A transport operator: the company that runs a trip. */
export interface Operator {
  id: string;
  name: string;
  url: string | null;
}

export interface Departure {
  trip_id: string;
  stop_id: string;
  stop_name: string;
  mode: TransportMode;
  line: string;
  headsign: string;
  /** Null when the timetable names no operator. */
  operator: Operator | null;
  scheduled_departure: string;
  expected_departure: string | null;
  /** IANA time zone of the stop; the times are shown as local time in it. */
  time_zone: string;
  delay_minutes: number | null;
  delay_source: DelaySource | null;
  platform: string | null;
  next_stops: string[];
  /** The ride is cancelled or no longer calls at the stop; true only with `includeCancelled`. */
  cancelled: boolean;
}

/** Selection of `departures()` beyond the stops and the window. */
export interface DeparturesOptions {
  /** Start of the window, ISO 8601 with an offset; now when omitted. May lie in the past. */
  start?: string;
  /** Only this line or train, ignoring case and spaces; digits only also match the line's last word. */
  line?: string;
  /** Also cancelled departures (with `cancelled` true), counted by their scheduled departure. */
  includeCancelled?: boolean;
}

export interface LegStop {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
  scheduled: string;
  expected: string | null;
  /** IANA time zone of the stop; the times are shown as local time in it. */
  time_zone: string;
  platform: string | null;
}

export interface Leg {
  mode: TransportMode | 'walk';
  line: string | null;
  headsign: string | null;
  /** Null for a walk and when the timetable names no operator. */
  operator: Operator | null;
  trip_id: string | null;
  from: LegStop;
  to: LegStop;
  delay_minutes: number | null;
  delay_source: DelaySource | null;
  intermediate_stops: string[];
  /** The leg's path as `[lat, lon]` points. */
  geometry: [number, number][];
  distance_m: number | null;
  ticket_url: string | null;
}

export interface Itinerary {
  id: string;
  scheduled_departure: string;
  expected_departure: string | null;
  scheduled_arrival: string;
  expected_arrival: string | null;
  duration_minutes: number;
  transfers: number;
  legs: Leg[];
}

export interface Journeys {
  /** The itineraries in order of departure; walking-only connections are in `walk`. */
  itineraries: Itinerary[];
  /** The walking-only connection between the places, up to 60 minutes; null (or absent) when it is too far to walk. */
  walk?: Itinerary | null;
  earlier_cursor: string | null;
  later_cursor: string | null;
}

export interface JourneyQuery {
  /** The stop to start at; or give `fromLat` and `fromLon` instead. */
  fromStopId?: string;
  /** The position to start at (WGS 84), when there is no `fromStopId`. */
  fromLat?: number;
  fromLon?: number;
  toStopId: string;
  /** ISO 8601 with an offset; the server takes the current time when it is missing. */
  time?: string;
  /** `time` is the latest arrival instead of the departure. */
  arriveBy?: boolean;
  pageCursor?: string;
  /** The most transfers a journey may have, 0 to {@link MAX_TRANSFERS_LIMIT}; any number when omitted. */
  maxTransfers?: number;
}

/** The highest `maxTransfers` the API accepts. */
export const MAX_TRANSFERS_LIMIT = 14;

export interface TripStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Null at the first stop. */
  scheduled_arrival: string | null;
  expected_arrival: string | null;
  /** Null at the last stop. */
  scheduled_departure: string | null;
  expected_departure: string | null;
  /** IANA time zone of the stop; the times are shown as local time in it. */
  time_zone: string;
  delay_minutes: number | null;
  delay_source: DelaySource | null;
  platform: string | null;
  cancelled: boolean;
  /** The vehicle has left (or, at the last stop, reached) the stop. */
  passed: boolean;
}

/** One ride of a vehicle with every stop in order. */
export interface Trip {
  trip_id: string;
  mode: TransportMode;
  line: string;
  headsign: string;
  operator: Operator | null;
  cancelled: boolean;
  /** Null when unknown. */
  bikes_allowed: boolean | null;
  /** Null when unknown. */
  wheelchair_accessible: boolean | null;
  ticket_url: string | null;
  /** The ride's path as `[lat, lon]` points. */
  geometry: [number, number][];
  stops: TripStop[];
}

export type RideState = 'upcoming' | 'departed' | 'arrived' | 'cancelled';

/** The state of one ride between a boarding and an exit stop. */
export interface RideStatus {
  /** The requested trip id. */
  trip_id: string;
  state: RideState;
  /** The whole ride is cancelled. */
  cancelled: boolean;
  /** Real-time data covers the ride; false once it has arrived. */
  real_time: boolean;
  ticket_url: string | null;
  boarding: TripStop;
  exit: TripStop;
}

export interface RideStatusQuery {
  fromStopId: string;
  /** The ride's last stop when omitted. */
  toStopId?: string;
  /** Scheduled departure from `fromStopId`, ISO 8601 with an offset; picks the call when the ride calls there twice. */
  at?: string;
}

export interface Account {
  id: number;
  email: string;
  display_name: string;
}

export async function nearbyStops(lat: number, lon: number, radiusM = 1000): Promise<NearbyStop[]> {
  const response = await api.get<NearbyStop[]>('/stops/nearby', { params: { lat, lon, radius_m: radiusM } });
  return response.data;
}

export async function searchStops(q: string): Promise<Stop[]> {
  const response = await api.get<Stop[]>('/stops', { params: { q } });
  return response.data;
}

/** The stop `id`; rejects with a 404 (`hop.stop_not_found`) for an unknown stop. */
export async function stop(id: string): Promise<Stop> {
  const response = await api.get<Stop>(`/stops/${encodeURIComponent(id)}`);
  return response.data;
}

/** Departures of all `stopIds` within `windowMinutes` from the start, merged and ordered by departure time. */
export async function departures(
  stopIds: string[],
  windowMinutes = 60,
  options: DeparturesOptions = {},
): Promise<Departure[]> {
  const params: Record<string, string | string[] | number | boolean> = {
    stop_id: stopIds,
    window_minutes: windowMinutes,
  };
  if (options.start) params.start = options.start;
  if (options.line) params.line = options.line;
  if (options.includeCancelled) params.include_cancelled = true;
  const response = await api.get<Departure[]>('/departures', {
    params,
    // A repeated key: `stop_id=a&stop_id=b`.
    paramsSerializer: { indexes: null },
  });
  return response.data;
}

export async function journeys(query: JourneyQuery): Promise<Journeys> {
  const params: Record<string, string | number | boolean> = { to_stop_id: query.toStopId };
  if (query.fromStopId) params.from_stop_id = query.fromStopId;
  else if (query.fromLat !== undefined && query.fromLon !== undefined) {
    params.from_lat = query.fromLat;
    params.from_lon = query.fromLon;
  }
  if (query.time) params.time = query.time;
  if (query.arriveBy) params.arrive_by = true;
  if (query.pageCursor) params.page_cursor = query.pageCursor;
  if (query.maxTransfers !== undefined) params.max_transfers = query.maxTransfers;
  const response = await api.get<Journeys>('/journeys', { params });
  return response.data;
}

export async function trip(tripId: string): Promise<Trip> {
  const response = await api.get<Trip>(`/trips/${encodeURIComponent(tripId)}`);
  return response.data;
}

/** The state of the ride `tripId` between the boarding and the exit stop of `query`. */
export async function tripStatus(tripId: string, query: RideStatusQuery): Promise<RideStatus> {
  const params: Record<string, string> = { from_stop_id: query.fromStopId };
  if (query.toStopId) params.to_stop_id = query.toStopId;
  if (query.at) params.at = query.at;
  const response = await api.get<RideStatus>(`/trips/${encodeURIComponent(tripId)}/status`, { params });
  return response.data;
}

/** An operator as a choice of a search field: `pk` is its id, `title` its name. */
export interface OperatorChoice {
  pk: string;
  title: string;
}

/** Operators whose name has a word starting with every word of `q`, or the operators `ids`, by name. */
export async function operatorChoices(params: { q?: string; ids?: string[] }): Promise<OperatorChoice[]> {
  const response = await api.get<OperatorChoice[]>('/operators/lookup', {
    params,
    // A repeated key: `ids=a&ids=b`.
    paramsSerializer: { indexes: null },
  });
  return response.data;
}

export async function accountMe(): Promise<Account> {
  const response = await api.get<Account>('/account/me');
  return response.data;
}
