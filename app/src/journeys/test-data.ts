import type { RideStatus, TripStop } from '../api/hopwatch-api';

import { defaultRealisation } from './model';
import type {
  Alternative,
  ConnectionLeg,
  Journey,
  JourneyLegStop,
  RideLeg,
  Section,
  SectionTransport,
  Stay,
  StoredJourneys,
  WalkLeg,
} from './types';

/** Test data of the journey specs: the fixture stops and builders of stored journeys. */

export const ZONE = 'Europe/Ljubljana';

export const PLACES = {
  ljubljana: { id: 'ijpp_1122804', name: 'Ljubljana', lat: 46.05851, lon: 14.51292 },
  kranj: { id: 'ijpp_1122811', name: 'Kranj', lat: 46.23614, lon: 14.35536 },
  radovljica: { id: 'ijpp_1122813', name: 'Radovljica', lat: 46.3442, lon: 14.1745 },
  lesce: { id: 'ijpp_1122816', name: 'Lesce-Bled', lat: 46.35993, lon: 14.15745 },
  bled: { id: 'ijpp_1123395', name: 'Bled', lat: 46.3688, lon: 14.1141 },
  munchen: { id: 'ijpp_INTL-8000261', name: 'München Hbf', lat: 48.1402, lon: 11.5586 },
} as const;

export type PlaceName = keyof typeof PLACES;

/** A stop stay at a fixture stop; `id` defaults to the place's name. */
export function stay(place: PlaceName, overrides: Partial<Stay> = {}): Stay {
  const { id, name, lat, lon } = PLACES[place];
  return {
    id: place,
    name,
    kind: 'stop',
    lat,
    lon,
    timeZone: ZONE,
    stop: { id, name, lat, lon, modes: ['rail'], time_zone: ZONE },
    arrival: null,
    departure: null,
    nights: 0,
    sights: '',
    ...overrides,
  };
}

export function legStop(place: PlaceName, overrides: Partial<JourneyLegStop> = {}): JourneyLegStop {
  const { id, name, lat, lon } = PLACES[place];
  return { id, name, lat, lon, timeZone: ZONE, platform: null, ...overrides };
}

/** Local time on 1 December 2026 in Ljubljana ("08:05"), or a full ISO 8601 time. */
export function at(time: string): string {
  return time.includes('T') ? time : `2026-12-01T${time}:00+01:00`;
}

export function ride(
  id: string,
  from: PlaceName,
  to: PlaceName,
  departure: string,
  arrival: string,
  overrides: Partial<RideLeg> = {},
): RideLeg {
  return {
    kind: 'ride',
    id,
    tripId: `trip-${id}`,
    mode: 'rail',
    line: `LPV ${id}`,
    headsign: PLACES[to].name,
    operator: null,
    from: legStop(from),
    to: legStop(to),
    scheduledDeparture: at(departure),
    scheduledArrival: at(arrival),
    ticketUrl: null,
    geometry: [],
    plan: { departure: at(departure), arrival: at(arrival), price: null },
    realisation: defaultRealisation(),
    ...overrides,
  };
}

export function walk(from: PlaceName, to: PlaceName, minutes: number): WalkLeg {
  return { kind: 'walk', from: legStop(from), to: legStop(to), distanceM: minutes * 70, minutes };
}

export function connection(...legs: ConnectionLeg[]): SectionTransport {
  return { kind: 'connection', legs };
}

export function section(from: string, to: string, transport: SectionTransport | null = null): Section {
  return { id: `${from}-${to}`, fromStayId: from, toStayId: to, transport };
}

/**
 * A journey through `stays` with one section per pair; `transports` holds the transport of each section in order
 * (missing: none).
 */
export function journey(
  stays: Stay[],
  transports: (SectionTransport | null)[] = [],
  overrides: Partial<Journey> = {},
): Journey {
  return {
    id: 'j1',
    name: 'Test journey',
    currency: 'EUR',
    startedAt: null,
    endedAt: null,
    reportOpened: false,
    stays,
    sections: stays.slice(1).map((entry, index) => section(stays[index].id, entry.id, transports[index] ?? null)),
    alternatives: [],
    unclassified: [],
    ...overrides,
  };
}

export function alternative(
  id: string,
  from: string,
  to: string,
  stays: Stay[] = [],
  transports: (SectionTransport | null)[] = [],
): Alternative {
  const chain = [from, ...stays.map((entry) => entry.id), to];
  return {
    id,
    fromStayId: from,
    toStayId: to,
    stays,
    sections: chain.slice(1).map((entry, index) => ({
      id: `${id}:${chain[index]}-${entry}`,
      fromStayId: chain[index],
      toStayId: entry,
      transport: transports[index] ?? null,
    })),
  };
}

function statusStop(stop: JourneyLegStop, overrides: Partial<TripStop>): TripStop {
  return {
    id: stop.id ?? '',
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: null,
    expected_departure: null,
    time_zone: ZONE,
    delay_minutes: null,
    delay_source: null,
    platform: null,
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

/** A trip status of `leg`; `departure` and `arrival` are expected times ("10:12") or null. */
export function status(
  leg: RideLeg,
  options: {
    state?: RideStatus['state'];
    departure?: string | null;
    arrival?: string | null;
    cancelled?: boolean;
    passed?: boolean;
  } = {},
): RideStatus {
  return {
    trip_id: leg.tripId,
    state: options.state ?? 'upcoming',
    cancelled: options.cancelled ?? false,
    real_time: true,
    ticket_url: null,
    boarding: statusStop(leg.from, {
      scheduled_departure: leg.scheduledDeparture,
      expected_departure: options.departure ? at(options.departure) : null,
      passed: options.passed ?? false,
    }),
    exit: statusStop(leg.to, {
      scheduled_arrival: leg.scheduledArrival,
      expected_arrival: options.arrival ? at(options.arrival) : null,
    }),
  };
}

/** Milliseconds of a local time on 1 December 2026 in Ljubljana. */
export function ms(time: string): number {
  return Date.parse(at(time));
}

/** The example value of the storage format. */
export function exampleValue(): StoredJourneys {
  const ljubljanaStop = {
    id: 'ijpp_1122804',
    name: 'Ljubljana',
    lat: 46.05851,
    lon: 14.51292,
    modes: ['rail', 'bus'],
    time_zone: ZONE,
  } as const;
  const realisation = (paid: boolean) => ({ ...defaultRealisation(), paid });
  return {
    version: 1,
    activeJourneyId: null,
    journeys: [
      {
        id: 'j1',
        name: 'Ljubljana – Bled',
        currency: 'EUR',
        startedAt: null,
        endedAt: null,
        reportOpened: false,
        stays: [
          {
            id: 's1',
            name: 'Ljubljana',
            kind: 'stop',
            lat: 46.05851,
            lon: 14.51292,
            timeZone: ZONE,
            stop: { ...ljubljanaStop, modes: ['rail', 'bus'] },
            arrival: null,
            departure: '2026-12-01T08:00:00+01:00',
            nights: 0,
            sights: '',
          },
          {
            id: 's2',
            name: 'Kranj',
            kind: 'stop',
            lat: 46.23614,
            lon: 14.35536,
            timeZone: ZONE,
            stop: { id: 'ijpp_1122811', name: 'Kranj', lat: 46.23614, lon: 14.35536, modes: ['rail'], time_zone: ZONE },
            arrival: '2026-12-01T08:40:00+01:00',
            departure: '2026-12-02T09:00:00+01:00',
            nights: 1,
            sights: 'Old town',
          },
          {
            id: 's3',
            name: 'Lesce-Bled',
            kind: 'stop',
            lat: 46.35993,
            lon: 14.15745,
            timeZone: ZONE,
            stop: {
              id: 'ijpp_1122816',
              name: 'Lesce-Bled',
              lat: 46.35993,
              lon: 14.15745,
              modes: ['rail'],
              time_zone: ZONE,
            },
            arrival: null,
            departure: null,
            nights: 0,
            sights: '',
          },
          {
            id: 's4',
            name: 'Bled',
            kind: 'place',
            lat: 46.36917,
            lon: 14.11361,
            timeZone: ZONE,
            stop: { id: 'ijpp_1123395', name: 'Bled', lat: 46.3688, lon: 14.1141, modes: ['bus'], time_zone: ZONE },
            arrival: '2026-12-02T11:00:00+01:00',
            departure: null,
            nights: 0,
            sights: 'Lake',
          },
        ],
        sections: [
          {
            id: 'x1',
            fromStayId: 's1',
            toStayId: 's2',
            transport: {
              kind: 'connection',
              legs: [
                {
                  kind: 'walk',
                  from: {
                    id: 'ijpp_1122804',
                    name: 'Ljubljana',
                    lat: 46.05851,
                    lon: 14.51292,
                    timeZone: ZONE,
                    platform: null,
                  },
                  to: {
                    id: 'ijpp_1122804',
                    name: 'Ljubljana',
                    lat: 46.0586,
                    lon: 14.513,
                    timeZone: ZONE,
                    platform: '2',
                  },
                  distanceM: 40,
                  minutes: 1,
                },
                {
                  kind: 'ride',
                  id: 'r1',
                  tripId: 'e2e-trip-1',
                  mode: 'rail',
                  line: 'LPV 2418',
                  headsign: 'Jesenice',
                  operator: null,
                  from: {
                    id: 'ijpp_1122804',
                    name: 'Ljubljana',
                    lat: 46.0586,
                    lon: 14.513,
                    timeZone: ZONE,
                    platform: '2',
                  },
                  to: {
                    id: 'ijpp_1122811',
                    name: 'Kranj',
                    lat: 46.23614,
                    lon: 14.35536,
                    timeZone: ZONE,
                    platform: null,
                  },
                  scheduledDeparture: '2026-12-01T08:05:00+01:00',
                  scheduledArrival: '2026-12-01T08:35:00+01:00',
                  ticketUrl: null,
                  geometry: [
                    [46.0586, 14.513],
                    [46.23614, 14.35536],
                  ],
                  plan: { departure: '2026-12-01T08:05:00+01:00', arrival: '2026-12-01T08:35:00+01:00', price: '4.20' },
                  realisation: realisation(true),
                },
              ],
            },
          },
          { id: 'x2', fromStayId: 's2', toStayId: 's3', transport: null },
          {
            id: 'x3',
            fromStayId: 's3',
            toStayId: 's4',
            transport: { kind: 'walk', description: 'Along the Sava', departure: null, arrival: null },
          },
        ],
        alternatives: [
          {
            id: 'a1',
            fromStayId: 's1',
            toStayId: 's3',
            stays: [],
            sections: [
              {
                id: 'x9',
                fromStayId: 's1',
                toStayId: 's3',
                transport: {
                  kind: 'other',
                  description: 'Car share',
                  departure: '2026-12-01T09:00:00+01:00',
                  arrival: '2026-12-01T09:50:00+01:00',
                },
              },
            ],
          },
        ],
        unclassified: [
          {
            id: 'u1',
            legs: [
              {
                kind: 'ride',
                id: 'r9',
                tripId: 'e2e-trip-9',
                mode: 'bus',
                line: '400',
                headsign: 'Bled',
                operator: null,
                from: {
                  id: 'ijpp_1122816',
                  name: 'Lesce-Bled',
                  lat: 46.35993,
                  lon: 14.15745,
                  timeZone: ZONE,
                  platform: null,
                },
                to: { id: 'ijpp_1123395', name: 'Bled', lat: 46.3688, lon: 14.1141, timeZone: ZONE, platform: null },
                scheduledDeparture: '2026-12-02T10:30:00+01:00',
                scheduledArrival: '2026-12-02T10:42:00+01:00',
                ticketUrl: null,
                geometry: [],
                plan: { departure: '2026-12-02T10:30:00+01:00', arrival: '2026-12-02T10:42:00+01:00', price: null },
                realisation: realisation(false),
              },
            ],
          },
        ],
      },
    ],
  };
}
