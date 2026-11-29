import { describe, expect, it } from 'vitest';

import { HttpResponse, mockApi } from '../test-utils';

import { findNearestStop, parseCoordinates, reversePlaces, searchPlaces } from './places';

const BLED = {
  kind: 'place',
  id: 'node/862116228',
  name: 'Bled',
  area: 'Bled',
  lat: 46.3684,
  lon: 14.1101,
  time_zone: 'Europe/Ljubljana',
  modes: [],
};
const STOP = {
  id: 'ijpp_1123395',
  name: 'Bled',
  lat: 46.3713,
  lon: 14.107,
  modes: ['bus'],
  time_zone: 'Europe/Ljubljana',
};

describe('place search client', () => {
  it('searches places by name, biased towards a position when given', async () => {
    const requests = mockApi('get', '/places', [BLED]);

    await expect(searchPlaces('Bled')).resolves.toEqual([BLED]);
    await searchPlaces('Bled', { lat: 46.05, lon: 14.5 });

    expect(requests.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { q: 'Bled' },
      { q: 'Bled', lat: '46.05', lon: '14.5' },
    ]);
  });

  it('asks for the places near a point', async () => {
    const requests = mockApi('get', '/places/reverse', [{ ...BLED, distance_m: 12 }]);

    await expect(reversePlaces(46.3684, 14.1101)).resolves.toEqual([{ ...BLED, distance_m: 12 }]);

    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ lat: '46.3684', lon: '14.1101' });
  });

  it('finds the nearest stop within 1000 m without its distance', async () => {
    const requests = mockApi('get', '/stops/nearby', [
      { ...STOP, id: 'far', distance_m: 700 },
      { ...STOP, distance_m: 120 },
    ]);

    await expect(findNearestStop(46.37, 14.11)).resolves.toEqual(STOP);

    expect(requests.map((request) => request.url.searchParams.get('radius_m'))).toEqual(['1000']);
  });

  it('looks within 5000 m when no stop is within 1000 m, else finds none', async () => {
    const requests = mockApi('get', '/stops/nearby', ({ request }: { request: Request }) => {
      const radius = new URL(request.url).searchParams.get('radius_m');
      return HttpResponse.json(radius === '5000' ? [{ ...STOP, distance_m: 3200 }] : []);
    });

    await expect(findNearestStop(46.37, 14.11)).resolves.toEqual(STOP);
    expect(requests.map((request) => request.url.searchParams.get('radius_m'))).toEqual(['1000', '5000']);

    mockApi('get', '/stops/nearby', []);
    await expect(findNearestStop(43.5, 13.5)).resolves.toBeNull();
  });
});

describe('parseCoordinates', () => {
  it.each([
    ['46.1, 14.2', { lat: 46.1, lon: 14.2 }],
    ['46.1,14.2', { lat: 46.1, lon: 14.2 }],
    ['  46.1 14.2 ', { lat: 46.1, lon: 14.2 }],
    ['46,1; 14,2', { lat: 46.1, lon: 14.2 }],
    ['46.1;14.2', { lat: 46.1, lon: 14.2 }],
    ['46,1 14,2', { lat: 46.1, lon: 14.2 }],
    ['46,1, 14,2', { lat: 46.1, lon: 14.2 }],
    ['-33.8688, 151.2093', { lat: -33.8688, lon: 151.2093 }],
    ['46, 14', { lat: 46, lon: 14 }],
    ['90, -180', { lat: 90, lon: -180 }],
  ])('reads %j', (text, point) => {
    expect(parseCoordinates(text)).toEqual(point);
  });

  it.each(['Bled', '46.1', '46.1, 14.2, 3', '91, 14', '46, 181', '46.1, Bled', '46.1.2, 14', ''])(
    'reads %j as no coordinates',
    (text) => {
      expect(parseCoordinates(text)).toBeNull();
    },
  );
});
