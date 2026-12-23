import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { itinerary, leg, legStop, trip } from '../test-journeys';

import {
  MAX_MY_RIDES,
  MY_RIDES_KEY,
  type MyRidePart,
  partsOfItinerary,
  partsOfTrip,
  useMyRidesStore,
} from './my-rides';

const NOW = '2026-11-27T08:00:00Z';

function part(minute: number, overrides: Partial<MyRidePart> = {}): MyRidePart {
  const two = String(minute).padStart(2, '0');
  return {
    ...(partsOfItinerary(itinerary({ legs: [leg()] })) as MyRidePart[])[0],
    scheduledDeparture: `2026-11-27T10:${two}:00+01:00`,
    scheduledArrival: `2026-11-27T11:${two}:00+01:00`,
    ...overrides,
  };
}

function freshStore() {
  setActivePinia(createPinia());
  return useMyRidesStore();
}

describe('my rides', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('keeps the taken rides and their tickets on the device, by departure', () => {
    const store = freshStore();
    expect(store.take([part(30)])).toBe('taken');
    expect(store.take([part(5)])).toBe('taken');
    store.setTicket(store.rides[0].id, true);

    const again = freshStore();
    expect(again.rides.map((ride) => [ride.parts[0].scheduledDeparture, ride.hasTicket])).toEqual([
      ['2026-11-27T10:05:00+01:00', true],
      ['2026-11-27T10:30:00+01:00', false],
    ]);
  });

  it('takes the same departure once, also with another exit stop or trip id, and keeps its ticket', () => {
    const store = freshStore();
    store.take([part(5)]);
    store.setTicket(store.rides[0].id, true);
    store.take([part(5, { tripId: 'new-id', to: { id: 'x', name: 'Postojna', timeZone: null } })]);

    expect(store.rides).toHaveLength(1);
    expect(store.rides[0].parts[0].to.name).toBe('Postojna');
    expect(store.rides[0].hasTicket).toBe(true);
  });

  it('refuses a ride over the limit, not counting rides that have arrived', () => {
    const store = freshStore();
    for (let minute = 0; minute < MAX_MY_RIDES; minute += 1) store.take([part(minute)]);
    expect(store.take([part(40)])).toBe('full');

    vi.setSystemTime(new Date('2026-11-27T10:30:30Z'));
    expect(store.take([part(40, { scheduledArrival: '2026-11-27T13:00:00+01:00' })])).toBe('taken');
  });

  it('tells two vehicles of one line that leave at the same minute apart', () => {
    const store = freshStore();
    store.take([part(5, { tripId: 's1-a', headsign: 'Freising' })]);
    const airport = part(5, { tripId: 's1-b', headsign: 'Flughafen' });
    expect(store.find([airport])).toBeNull();
    store.take([airport]);
    expect(store.rides).toHaveLength(2);
  });

  it('keeps a late ride without a status when another ride is taken', () => {
    const store = freshStore();
    store.take([part(0)]);
    vi.setSystemTime(new Date('2026-11-27T10:31:00Z'));
    store.take([part(40, { scheduledArrival: '2026-11-27T13:00:00+01:00' })]);
    expect(store.rides).toHaveLength(2);
  });

  it('replaces a single ride by the connection that contains it', () => {
    const store = freshStore();
    store.take([part(5)]);
    store.setTicket(store.rides[0].id, true);
    expect(store.take([part(5), part(40, { line: 'other' })])).toBe('ticketUnmarked');
    expect(store.rides.map((ride) => [ride.parts.length, ride.hasTicket])).toEqual([[2, false]]);
  });

  it('refuses a ride the device has no room for and keeps the others', () => {
    const store = freshStore();
    store.take([part(5)]);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(store.take([part(9)])).toBe('noRoom');
    expect(store.setTicket(store.rides[0].id, true)).toBe(false);
    write.mockRestore();
    expect(store.rides.map((ride) => ride.hasTicket)).toEqual([false]);
  });

  it('removes a ride 30 minutes after its arrival, and waits for a delayed one', () => {
    const store = freshStore();
    store.take([part(0)]);
    const { id } = store.rides[0];
    const scheduledEnd = Date.parse('2026-11-27T10:30:00Z');

    store.prune(scheduledEnd - 1, new Set([id]));
    expect(store.rides).toHaveLength(1);
    // Without an answer about the ride, its arrival can have moved.
    store.prune(scheduledEnd + 1, new Set());
    expect(store.rides).toHaveLength(1);
    store.setExpectedArrival(id, '2026-11-27T12:00:00+01:00');
    store.prune(scheduledEnd + 1, new Set([id]));
    expect(store.rides).toHaveLength(1);

    store.prune(Date.parse('2026-11-27T11:30:01Z'), new Set([id]));
    expect(store.rides).toHaveLength(0);
  });

  it('removes a ride nobody can answer for half a day after its arrival', () => {
    const store = freshStore();
    store.take([part(0)]);
    store.prune(Date.parse('2026-11-27T22:00:01Z'), new Set());
    expect(store.rides).toHaveLength(0);
  });

  it('drops malformed rides and never writes rides of a newer version', () => {
    const good = { id: 'a', hasTicket: true, parts: [part(5)], expectedArrival: null };
    window.localStorage.setItem(
      MY_RIDES_KEY,
      JSON.stringify({ version: 1, rides: [good, { id: 'b', parts: [] }, { id: 'c', parts: [{}] }, null, 7] }),
    );
    expect(freshStore().rides.map((ride) => ride.id)).toEqual(['a']);

    const newer = JSON.stringify({ version: 2, rides: [good] });
    window.localStorage.setItem(MY_RIDES_KEY, newer);
    const store = freshStore();
    expect(store.readOnly).toBe(true);
    expect(store.take([part(9)])).toBe('readOnly');
    expect(store.remove('a')).toBe(false);
    expect(window.localStorage.getItem(MY_RIDES_KEY)).toBe(newer);
  });
});

describe('the rides of a connection or a trip', () => {
  it('leaves out the walks of a connection', () => {
    expect(partsOfItinerary(itinerary())?.map((entry) => [entry.line, entry.from.name, entry.to.name])).toEqual([
      ['IC 502', 'Ljubljana', 'Divača'],
      ['1', 'Divača AP', 'Koper'],
    ]);
  });

  it('has none for a walk and for a ride that cannot be followed', () => {
    const walk = leg({ mode: 'walk', trip_id: null });
    expect(partsOfItinerary(itinerary({ legs: [walk] }))).toBeNull();
    expect(partsOfItinerary(itinerary({ legs: [leg({ trip_id: null })] }))).toBeNull();
    expect(partsOfItinerary(itinerary({ legs: [leg({ from: legStop('A', NOW, { id: null }) })] }))).toBeNull();
  });

  it('takes a trip from the boarding to the exit stop', () => {
    const [ride] = partsOfTrip(trip(), 1, 2) as MyRidePart[];
    expect([ride.from.name, ride.to.name]).toEqual(['Kranj', 'Lesce-Bled']);
    expect(Date.parse(ride.scheduledDeparture)).toBe(Date.parse(trip().stops[1].scheduled_departure as string));
    expect(partsOfTrip(trip(), 3, 3)).toBeNull();
  });
});
