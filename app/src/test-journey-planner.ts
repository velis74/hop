import type { Journey, Stay, StoredJourneys } from './journeys/types';
import { JOURNEYS_KEY } from './journeys/types';

/** Test data of the planner integration specs: a journey whose stays match the default test itinerary's ends. */

export function stopStay(id: string, name: string, lat: number, lon: number, overrides: Partial<Stay> = {}): Stay {
  return {
    id,
    name,
    kind: 'stop',
    lat,
    lon,
    timeZone: 'Europe/Ljubljana',
    stop: { id: `id:${name}`, name, lat, lon, modes: ['rail'], time_zone: 'Europe/Ljubljana' },
    arrival: null,
    departure: null,
    nights: 0,
    sights: '',
    ...overrides,
  };
}

/**
 * Ljubljana → Koper → Bled (a place without a stop), sections `x1`, `x2` without transport, and the alternative `a1`
 * from Ljubljana via Kranj to Bled (sections `x8`, `x9`).
 */
export function plannerJourney(overrides: Partial<Journey> = {}): Journey {
  return {
    id: 'j1',
    name: 'Coast and lakes',
    currency: 'EUR',
    startedAt: null,
    endedAt: null,
    reportOpened: false,
    stays: [
      stopStay('s1', 'Ljubljana', 46.0584, 14.5127, { departure: '2026-11-27T10:00:00+01:00' }),
      stopStay('s2', 'Koper', 45.548, 13.7302, { arrival: '2026-11-27T12:00:00+01:00' }),
      {
        ...stopStay('s3', 'Bled', 46.36917, 14.11361),
        kind: 'place',
        stop: null,
        arrival: '2026-11-28T11:00:00+01:00',
      },
    ],
    sections: [
      { id: 'x1', fromStayId: 's1', toStayId: 's2', transport: null },
      { id: 'x2', fromStayId: 's2', toStayId: 's3', transport: null },
    ],
    alternatives: [
      {
        id: 'a1',
        fromStayId: 's1',
        toStayId: 's3',
        stays: [stopStay('s9', 'Kranj', 46.23614, 14.35536)],
        sections: [
          { id: 'x8', fromStayId: 's1', toStayId: 's9', transport: null },
          { id: 'x9', fromStayId: 's9', toStayId: 's3', transport: null },
        ],
      },
    ],
    unclassified: [],
    ...overrides,
  };
}

/** Stores `journeys` as the app reads them on its next start. */
export function seedJourneys(journeys: Journey[], overrides: Partial<StoredJourneys> = {}): void {
  const value: StoredJourneys = { version: 1, activeJourneyId: null, journeys, ...overrides };
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify(value));
}

/** The journeys stored now. */
export function storedJourneys(): StoredJourneys {
  return JSON.parse(window.localStorage.getItem(JOURNEYS_KEY) ?? 'null');
}
