import { describe, expect, it } from 'vitest';

import { journeyLocation, rideLocation } from './detail-locations';

describe('detail locations', () => {
  it('opens a ride under Departures, from the Overview with the way back to it', () => {
    expect(rideLocation({ name: 'departures' }, 't1', { from: 's1' })).toEqual({
      name: 'ride',
      params: { tripId: 't1' },
      query: { from: 's1' },
    });
    expect(rideLocation({ name: 'journey' }, 't1')).toEqual({ name: 'ride', params: { tripId: 't1' }, query: {} });
    expect(rideLocation({ name: 'home' }, 't1', { from: 's1' })).toEqual({
      name: 'ride',
      params: { tripId: 't1' },
      query: { from: 's1', return: 'overview' },
    });
  });

  it('opens a journey under Departures, from the Overview with the way back to it', () => {
    expect(journeyLocation({ name: 'routes' }, { id: 'it-1' })).toEqual({ name: 'journey', query: { id: 'it-1' } });
    expect(journeyLocation({ name: 'home' }, { id: 'it-1' })).toEqual({
      name: 'journey',
      query: { id: 'it-1', return: 'overview' },
    });
  });
});
