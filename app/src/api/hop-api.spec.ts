import { describe, expect, it } from 'vitest';

import { apiError, mockApi } from '../test-utils';

import { accountMe, departures, journeys, nearbyStops, searchStops, stop, trip, tripStatus } from './hop-api';

const STOP = { id: 'si:1', name: 'Ljubljana', lat: 46.0569, lon: 14.5058, modes: ['rail'] };

describe('hop! API client', () => {
  it('asks for stops around a position within 1 km by default', async () => {
    const requests = mockApi('get', '/stops/nearby', [{ ...STOP, distance_m: 120 }]);

    await expect(nearbyStops(46.0569, 14.5058)).resolves.toEqual([{ ...STOP, distance_m: 120 }]);
    await nearbyStops(46, 14, 5000);

    expect(requests.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { lat: '46.0569', lon: '14.5058', radius_m: '1000' },
      { lat: '46', lon: '14', radius_m: '5000' },
    ]);
  });

  it('searches stops by name', async () => {
    const requests = mockApi('get', '/stops', [STOP]);

    await expect(searchStops('Ljub')).resolves.toEqual([STOP]);

    expect(requests[0].url.searchParams.get('q')).toBe('Ljub');
  });

  it('asks for one stop by its id, encoded as one path segment', async () => {
    const requests = mockApi('get', '/stops/:id', STOP);

    await expect(stop('si:1/2')).resolves.toEqual(STOP);

    expect(requests[0].url.pathname).toBe('/api/v1/stops/si%3A1%2F2');
  });

  it('rejects an unknown stop', async () => {
    mockApi('get', '/stops/:id', apiError('hop.stop_not_found'), { status: 404 });

    await expect(stop('ijpp_0')).rejects.toThrow();
  });

  it('asks for departures of the next hour of all stops, as a repeated stop key', async () => {
    const requests = mockApi('get', '/departures', []);

    await expect(departures(['si:1'])).resolves.toEqual([]);
    await departures(['si:1', 'si:3'], 90);

    expect(requests.map((request) => [...request.url.searchParams])).toEqual([
      [
        ['stop_id', 'si:1'],
        ['window_minutes', '60'],
      ],
      [
        ['stop_id', 'si:1'],
        ['stop_id', 'si:3'],
        ['window_minutes', '90'],
      ],
    ]);
  });

  it('plans journeys from now and sends time, arrival and page only when given', async () => {
    const answer = { itineraries: [], earlier_cursor: 'e', later_cursor: null };
    const requests = mockApi('get', '/journeys', answer);

    await expect(journeys({ fromStopId: 'si:1', toStopId: 'si:2' })).resolves.toEqual(answer);
    await journeys({
      fromStopId: 'si:1',
      toStopId: 'si:2',
      time: '2026-11-27T10:00:00+01:00',
      arriveBy: true,
      pageCursor: 'abc',
      maxTransfers: 1,
    });
    await journeys({ fromStopId: 'si:1', toStopId: 'si:2', arriveBy: false });
    await journeys({ fromStopId: 'si:1', toStopId: 'si:2', maxTransfers: 0 });

    expect(requests.map((request) => Object.fromEntries(request.url.searchParams))).toEqual([
      { from_stop_id: 'si:1', to_stop_id: 'si:2' },
      {
        from_stop_id: 'si:1',
        to_stop_id: 'si:2',
        time: '2026-11-27T10:00:00+01:00',
        arrive_by: 'true',
        page_cursor: 'abc',
        max_transfers: '1',
      },
      { from_stop_id: 'si:1', to_stop_id: 'si:2' },
      { from_stop_id: 'si:1', to_stop_id: 'si:2', max_transfers: '0' },
    ]);
  });

  it('gives the logged-in account and sends the session cookie', async () => {
    const account = { id: 7, email: 'ana@example.com', display_name: 'Ana' };
    const requests = mockApi('get', '/account/me', account);

    await expect(accountMe()).resolves.toEqual(account);
    expect(requests).toHaveLength(1);
  });

  it('rejects when the server answers with an error', async () => {
    mockApi('get', '/stops', { detail: 'down' }, { status: 503 });

    await expect(searchStops('Ko')).rejects.toThrow();
  });

  it('sends start, line and include_cancelled of departures only when given', async () => {
    const requests = mockApi('get', '/departures', []);

    await departures(['si:1'], 240, { start: '2026-11-29T10:00:00+01:00', line: 'LPV 2418', includeCancelled: true });
    await departures(['si:1'], 60, { includeCancelled: false, line: '' });

    expect(requests.map((request) => [...request.url.searchParams])).toEqual([
      [
        ['stop_id', 'si:1'],
        ['window_minutes', '240'],
        ['start', '2026-11-29T10:00:00+01:00'],
        ['line', 'LPV 2418'],
        ['include_cancelled', 'true'],
      ],
      [
        ['stop_id', 'si:1'],
        ['window_minutes', '60'],
      ],
    ]);
  });

  it('asks for the status of one ride between two stops, sending the exit stop and time only when given', async () => {
    const requests = mockApi('get', '/trips/:id/status', { trip_id: 'a/b', state: 'upcoming' });

    await expect(
      tripStatus('a/b', { fromStopId: 'si:1', toStopId: 'si:2', at: '2026-11-29T10:08:00+01:00' }),
    ).resolves.toEqual({ trip_id: 'a/b', state: 'upcoming' });
    await tripStatus('a/b', { fromStopId: 'si:1' });

    expect(requests[0].url.pathname).toBe('/api/v1/trips/a%2Fb/status');
    expect(requests.map((request) => [...request.url.searchParams])).toEqual([
      [
        ['from_stop_id', 'si:1'],
        ['to_stop_id', 'si:2'],
        ['at', '2026-11-29T10:08:00+01:00'],
      ],
      [['from_stop_id', 'si:1']],
    ]);
  });

  it('asks for one ride by its id, encoded as one path segment', async () => {
    const requests = mockApi('get', '/trips/:id', { trip_id: 'a/b' });

    await expect(trip('a/b')).resolves.toEqual({ trip_id: 'a/b' });

    expect(requests[0].url.pathname).toBe('/api/v1/trips/a%2Fb');
  });
});
