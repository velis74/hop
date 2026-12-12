import { describe, expect, it } from 'vitest';

import { isPlanRoute, journeyLocation, rideLocation } from './detail-locations';

describe('detail locations', () => {
  it('opens a ride under Departures, from the Overview with the way back to it', () => {
    expect(rideLocation({ name: 'departures', path: '/departures' }, 't1', { from: 's1' })).toEqual({
      name: 'ride',
      params: { tripId: 't1' },
      query: { from: 's1' },
    });
    expect(rideLocation({ name: 'home', path: '/' }, 't1', { from: 's1' })).toEqual({
      name: 'ride',
      params: { tripId: 't1' },
      query: { from: 's1', return: 'overview' },
    });
  });

  it('opens a ride under Plan while Plan is shown', () => {
    expect(rideLocation({ name: 'journey', path: '/plan/journey' }, 't1')).toEqual({
      name: 'planRide',
      params: { tripId: 't1' },
      query: {},
    });
  });

  it('opens a journey under Plan, from the Overview with the way back to it', () => {
    expect(journeyLocation({ name: 'routes' }, { id: 'it-1' })).toEqual({ name: 'journey', query: { id: 'it-1' } });
    expect(journeyLocation({ name: 'home' }, { id: 'it-1' })).toEqual({
      name: 'journey',
      query: { id: 'it-1', return: 'overview' },
    });
  });

  it('tells the Plan page and its details from other pages', () => {
    expect(isPlanRoute({ path: '/plan' })).toBe(true);
    expect(isPlanRoute({ path: '/plan/ride/t1' })).toBe(true);
    expect(isPlanRoute({ path: '/planner' })).toBe(false);
    expect(isPlanRoute({ path: '/departures' })).toBe(false);
  });
});
