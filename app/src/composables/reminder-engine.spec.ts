import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

import type { Itinerary, JourneyQuery, Journeys, RideStatus, RideStatusQuery, TripStop } from '../api/hopwatch-api';
import type { NativeNotice, NativeReminderEvents, NativeReminderRef } from '../native/notifications';
import type { Reminder, ReminderNoticeKind, ReminderState } from '../reminders/types';
import { REMINDERS_KEY, useRemindersStore } from '../stores/reminders';

import { type NativeReminderDelivery, type ReminderEngineOptions, useReminderEngine } from './reminder-engine';
import type { Coordinates, LocationFailure } from './use-geolocation';

/** ISO 8601 of a local time on 1 December 2026 in Ljubljana. */
function at(time: string): string {
  return `2026-12-01T${time}:00+01:00`;
}

const STOP = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  timeZone: 'Europe/Ljubljana',
};
/** About 400 m north of the stop. */
const POSITION: Coordinates = { lat: 46.0621, lon: 14.5129 };

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: 'm1',
    source: { kind: 'route', routeId: 'R6' },
    tripId: 'e2e-lpv-2418',
    mode: 'rail',
    line: 'LPV 2418',
    boarding: STOP,
    scheduledDeparture: at('08:30'),
    notifiedAt: null,
    minutesBefore: 3,
    reservePercent: 20,
    useLocation: true,
    loudAlarm: false,
    sound: 'chime',
    ...overrides,
  };
}

function seed(...reminders: Reminder[]): void {
  window.localStorage.setItem(REMINDERS_KEY, JSON.stringify({ version: 1, reminders }));
}

function boarding(overrides: Partial<TripStop> = {}): TripStop {
  return {
    id: STOP.id,
    name: STOP.name,
    lat: STOP.lat,
    lon: STOP.lon,
    scheduled_arrival: null,
    expected_arrival: null,
    scheduled_departure: '2026-12-01T07:30:00Z',
    expected_departure: null,
    time_zone: 'Europe/Ljubljana',
    delay_minutes: null,
    delay_source: null,
    platform: '2',
    cancelled: false,
    passed: false,
    ...overrides,
  };
}

function rideStatus(state: RideStatus['state'] = 'upcoming', delay: number | null = null): RideStatus {
  const expected = delay === null ? null : new Date(Date.parse(at('08:30')) + delay * 60000).toISOString();
  return {
    trip_id: 'e2e-lpv-2418',
    state,
    cancelled: state === 'cancelled',
    real_time: true,
    ticket_url: null,
    boarding: boarding({ expected_departure: expected, delay_minutes: delay }),
    exit: boarding({ id: 'ijpp_1122811', name: 'Kranj' }),
  };
}

function walkAnswer(minutes: number | null): Journeys {
  return {
    itineraries: [],
    walk: minutes === null ? null : ({ duration_minutes: minutes } as Itinerary),
    earlier_cursor: null,
    later_cursor: null,
  };
}

/** Moves `coords` north by `metres`. */
function north(coords: Coordinates, metres: number): Coordinates {
  return { lat: coords.lat + metres / 111195, lon: coords.lon };
}

/** A `BroadcastChannel` that delivers to the other channels of the same name in this page, as tabs would. */
class FakeChannel {
  static open: FakeChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(readonly name: string) {
    FakeChannel.open.push(this);
  }

  postMessage(data: unknown): void {
    for (const other of FakeChannel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
}

interface Harness {
  notices: { id: string; kind: ReminderNoticeKind; state: ReminderState }[];
  announcements: string[];
  plans: JourneyQuery[];
  statusRequests: { tripId: string; query: RideStatusQuery }[];
  watches: {
    onPosition: (coords: Coordinates) => void;
    onFailure: (failure: LocationFailure) => void;
  }[];
  cleared: number;
  status: RideStatus | Error;
  walk: number | null | Error;
  visible: boolean;
  /** Advances the clock second by second, ticking the engine each second. */
  advance(ms: number): Promise<void>;
  /** Moves the clock at once and ticks once (a frozen page or a slowed timer). */
  jump(ms: number): Promise<void>;
  stop(): void;
}

let scope: ReturnType<typeof effectScope> | null = null;

async function start(overrides: Partial<ReminderEngineOptions> = {}): Promise<Harness> {
  const ticks = new Set<() => void>();
  const harness: Harness = {
    notices: [],
    announcements: [],
    plans: [],
    statusRequests: [],
    watches: [],
    cleared: 0,
    status: rideStatus(),
    walk: 6,
    visible: true,
    async advance(ms) {
      for (let passed = 0; passed < ms; passed += 1000) {
        vi.setSystemTime(Date.now() + 1000);
        for (const tick of ticks) tick();
        await flushPromises();
      }
    },
    async jump(ms) {
      vi.setSystemTime(Date.now() + ms);
      for (const tick of ticks) tick();
      await flushPromises();
    },
    stop: () => scope?.stop(),
  };
  const options: ReminderEngineOptions = {
    clock: {
      now: () => Date.now(),
      every(_ms, tick) {
        ticks.add(tick);
        return () => ticks.delete(tick);
      },
    },
    planJourneys: async (query) => {
      harness.plans.push(query);
      if (harness.walk instanceof Error) throw harness.walk;
      return walkAnswer(harness.walk);
    },
    tripStatus: async (tripId, query) => {
      harness.statusRequests.push({ tripId, query });
      if (harness.status instanceof Error) throw harness.status;
      return harness.status;
    },
    watchPosition(onPosition, onFailure) {
      harness.watches.push({ onPosition, onFailure });
      return () => (harness.cleared += 1);
    },
    notify: (entry, state, kind) => harness.notices.push({ id: entry.id, kind, state }),
    announce: (text) => harness.announcements.push(text),
    visible: () => harness.visible,
    ...overrides,
  };
  scope = effectScope();
  scope.run(() => useReminderEngine(options));
  await flushPromises();
  return harness;
}

function state(id = 'm1'): ReminderState {
  return useRemindersStore().states[id];
}

/** Local time in Ljubljana (HH:MM) of the set-off of reminder `id`. */
function setOff(id = 'm1'): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Ljubljana',
  }).format(new Date(state(id).setOff));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at('07:50')));
  vi.stubGlobal('BroadcastChannel', undefined);
  setActivePinia(createPinia());
});

afterEach(() => {
  scope?.stop();
  scope = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useReminderEngine', () => {
  it('sets off from the walk, and follows a delay with a polite announcement', async () => {
    seed(reminder());
    const engine = await start();
    expect(state().walkReason).toBe('pending');

    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    expect(engine.plans).toEqual([
      {
        fromLat: 46.062,
        fromLon: 14.513,
        toStopId: 'ijpp_1122804',
        time: at('08:30'),
        arriveBy: true,
      },
    ]);
    expect(state()).toMatchObject({
      walkMinutes: 6,
      walkReason: 'planned',
      platform: '2',
      notified: false,
    });
    expect(setOff()).toBe('08:19');
    expect(engine.announcements).toEqual([]);

    engine.status = rideStatus('upcoming', 4);
    await engine.advance(30000);

    expect(state()).toMatchObject({
      expectedDeparture: at('08:34'),
      delayMinutes: 4,
    });
    expect(setOff()).toBe('08:23');
    expect(engine.announcements).toEqual(['Set off now at 08:23 for Train LPV 2418 from Ljubljana.']);
    expect(engine.plans).toHaveLength(1);
  });

  it('reads no position before the location window, and starts the watch when it opens', async () => {
    vi.setSystemTime(new Date(at('06:00')));
    seed(reminder());
    const engine = await start();

    expect(engine.watches).toHaveLength(0);
    expect(state().walkReason).toBe('waiting');
    expect(setOff()).toBe('08:27');
    expect(useRemindersStore().locationInUse).toBe(0);

    await engine.jump(26 * 60000);
    expect(engine.watches).toHaveLength(0);
    await engine.jump(60000);

    expect(engine.watches).toHaveLength(1);
    expect(state().walkReason).toBe('pending');
    expect(useRemindersStore().locationInUse).toBe(1);
  });

  it('reads no position for reminders without "Use my location"', async () => {
    seed(reminder({ useLocation: false }));
    const engine = await start();

    expect(engine.watches).toHaveLength(0);
    expect(state()).toMatchObject({
      walkMinutes: null,
      walkReason: 'locationOff',
    });
    expect(setOff()).toBe('08:27');
  });

  it('stops the watch when "Use my location" is turned off', async () => {
    seed(reminder());
    const engine = await start();
    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    expect(useRemindersStore().stopUsingLocation()).toBe(true);
    await flushPromises();

    expect(engine.cleared).toBe(1);
    expect(state().walkReason).toBe('locationOff');
    expect(setOff()).toBe('08:27');
    expect(useRemindersStore().locationInUse).toBe(0);
  });

  it('plans again after a move of 100 m, not after a smaller one', async () => {
    seed(reminder());
    const engine = await start();
    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    engine.watches[0].onPosition(north(POSITION, 50));
    await flushPromises();
    expect(engine.plans).toHaveLength(1);

    engine.walk = 8;
    engine.watches[0].onPosition(north(POSITION, 150));
    await flushPromises();
    expect(engine.plans).toHaveLength(2);
    expect(engine.plans[1].fromLat).toBe(46.063);
    expect(state().walkMinutes).toBe(8);
  });

  it('plans a rounded position and stop once per minute', async () => {
    seed(reminder());
    const engine = await start();
    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    engine.watches[0].onPosition(north(POSITION, 150));
    engine.watches[0].onPosition(POSITION);
    await flushPromises();
    expect(engine.plans.map((query) => query.fromLat)).toEqual([46.062, 46.063]);

    await engine.advance(60000);
    engine.watches[0].onPosition(north(POSITION, 150));
    await flushPromises();
    expect(engine.plans).toHaveLength(3);
  });

  it('asks again a minute after a failed planning request without a move', async () => {
    seed(reminder());
    const engine = await start();
    engine.walk = new Error('offline');
    engine.watches[0].onPosition(POSITION);
    await flushPromises();
    expect(state()).toMatchObject({ walkMinutes: 8, walkReason: 'estimated' });

    engine.walk = 6;
    await engine.advance(59000);
    expect(engine.plans).toHaveLength(1);
    await engine.advance(1000);

    expect(engine.plans).toHaveLength(2);
    expect(state()).toMatchObject({ walkMinutes: 6, walkReason: 'planned' });
  });

  it('asks once for two reminders at the same stop', async () => {
    seed(
      reminder(),
      reminder({
        id: 'm2',
        tripId: 'e2e-lpv-2420',
        scheduledDeparture: at('09:30'),
      }),
    );
    const engine = await start();
    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    expect(engine.plans).toHaveLength(1);
    expect(state('m1').walkMinutes).toBe(6);
    expect(state('m2').walkMinutes).toBe(6);
  });

  it('gives W = 0 within 30 m of the stop, without a request', async () => {
    seed(reminder());
    const engine = await start();

    engine.watches[0].onPosition({ lat: STOP.lat + 0.0002, lon: STOP.lon });
    await flushPromises();

    expect(engine.plans).toHaveLength(0);
    expect(state()).toMatchObject({ walkMinutes: 0, walkReason: 'atStop' });
  });

  it('estimates the walk when the planning fails or the stop has no id', async () => {
    seed(reminder());
    const engine = await start({});
    engine.walk = new Error('offline');
    engine.watches[0].onPosition(POSITION);
    await flushPromises();

    expect(state()).toMatchObject({ walkMinutes: 8, walkReason: 'estimated' });
    expect(setOff()).toBe('08:17');
  });

  it('names a walk over an hour too far, and a missing position', async () => {
    seed(reminder());
    const engine = await start();
    engine.walk = null;
    engine.watches[0].onPosition(POSITION);
    await flushPromises();
    expect(state()).toMatchObject({ walkMinutes: null, walkReason: 'tooFar' });
    expect(setOff()).toBe('08:27');

    engine.stop();
    setActivePinia(createPinia());
    const other = await start();
    other.watches[0].onFailure('denied');
    await flushPromises();
    expect(state()).toMatchObject({
      walkMinutes: null,
      walkReason: 'noLocation',
    });
    expect(useRemindersStore().locationInUse, 'a denied watch reads no position').toBe(0);
  });

  it('polls the ride status every 30 s while the departure is near, and shares one request', async () => {
    seed(reminder({ useLocation: false }), reminder({ id: 'm2', source: { kind: 'route', routeId: 'R7' } }));
    const engine = await start();
    expect(engine.statusRequests).toEqual([
      {
        tripId: 'e2e-lpv-2418',
        query: { fromStopId: 'ijpp_1122804', at: at('08:30') },
      },
    ]);

    await engine.advance(29000);
    expect(engine.statusRequests).toHaveLength(1);
    await engine.advance(1000);
    expect(engine.statusRequests).toHaveLength(2);
  });

  it('polls every 10 min while the page is hidden and the set-off is more than 30 min away', async () => {
    vi.setSystemTime(new Date(at('06:00')));
    seed(reminder({ useLocation: false }));
    const engine = await start();
    engine.visible = false;

    await engine.jump(5 * 60000);
    expect(engine.statusRequests).toHaveLength(1);
    await engine.jump(5 * 60000);
    expect(engine.statusRequests).toHaveLength(2);

    engine.visible = true;
    await engine.jump(30000);
    expect(engine.statusRequests).toHaveLength(3);
  });

  it('keeps the last departure when a status request fails', async () => {
    seed(reminder({ useLocation: false }));
    const engine = await start();
    engine.status = rideStatus('upcoming', 4);
    await engine.advance(30000);
    expect(setOff()).toBe('08:31');

    engine.status = new Error('offline');
    await engine.advance(30000);
    expect(setOff()).toBe('08:31');
  });

  it('notifies once when the set-off time comes', async () => {
    seed(reminder({ useLocation: false }));
    const engine = await start();

    await engine.jump(36 * 60000);
    expect(engine.notices).toEqual([]);
    await engine.jump(60000);

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['getMoving']);
    expect(engine.notices[0].state).toMatchObject({
      notified: true,
      platform: '2',
    });
    expect(state().notified).toBe(true);
    expect(useRemindersStore().reminders[0].notifiedAt).not.toBeNull();

    engine.status = rideStatus('upcoming', 4);
    await engine.advance(30000);
    expect(engine.notices).toHaveLength(1);
    expect(setOff()).toBe('08:27');
  });

  it('notifies "Minutes before" 0 without a walk at the departure as time to get moving', async () => {
    vi.setSystemTime(new Date(at('08:29')));
    seed(reminder({ useLocation: false, minutesBefore: 0 }));
    const engine = await start();
    expect(setOff()).toBe('08:30');

    await engine.advance(60000);

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['getMoving']);
  });

  it('notifies at once after a tick that comes 90 s late past the set-off time', async () => {
    vi.setSystemTime(new Date(at('08:26')));
    seed(reminder({ useLocation: false }));
    const engine = await start();
    expect(engine.notices).toEqual([]);

    await engine.jump(90000);

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['getMoving']);
  });

  it('notifies at once when the set-off time has passed at the start', async () => {
    vi.setSystemTime(new Date(at('08:28')));
    seed(reminder({ useLocation: false }));

    const engine = await start();

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['getMoving']);
  });

  it('removes a departed ride without a notification', async () => {
    seed(reminder());
    const engine = await start({});
    engine.status = rideStatus('departed');
    await engine.advance(30000);

    expect(useRemindersStore().reminders).toEqual([]);
    expect(engine.notices).toEqual([]);
  });

  it('notifies a cancellation once and removes the reminder', async () => {
    seed(reminder({ useLocation: false }));
    const engine = await start();
    engine.status = rideStatus('cancelled');
    await engine.advance(30000);

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['cancelled']);
    expect(useRemindersStore().reminders).toEqual([]);
  });

  it('shows the missed notice after the departure without a notification, and keeps the reminder', async () => {
    vi.setSystemTime(new Date(at('08:31')));
    seed(reminder());

    const engine = await start();

    expect(engine.notices.map((notice) => notice.kind)).toEqual(['missed']);
    expect(engine.watches).toHaveLength(0);
    expect(useRemindersStore().reminders).toHaveLength(1);

    engine.status = rideStatus('departed');
    await engine.advance(30000);
    expect(useRemindersStore().reminders).toEqual([]);
    expect(engine.notices).toHaveLength(1);
  });

  it('removes a reminder an hour after its expected departure, silently', async () => {
    vi.setSystemTime(new Date(at('09:25')));
    seed(reminder({ notifiedAt: '2026-12-01T07:27:00Z' }));
    const engine = await start();
    engine.status = rideStatus('upcoming', 10);
    await engine.advance(30000);
    expect(useRemindersStore().reminders).toHaveLength(1);

    await engine.jump(15 * 60000);

    expect(useRemindersStore().reminders).toEqual([]);
    expect(engine.notices).toEqual([]);
  });

  it('shows nothing for a reminder another tab notified', async () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    FakeChannel.open = [];
    vi.setSystemTime(new Date(at('08:28')));
    seed(reminder({ useLocation: false }));
    useRemindersStore();
    new FakeChannel('hopwatch.reminders').postMessage({
      type: 'notified',
      id: 'm1',
    });

    const engine = await start();

    expect(engine.notices).toEqual([]);
    expect(state().notified).toBe(true);
  });

  it('stops the watch and the timer with its scope', async () => {
    seed(reminder());
    const engine = await start();

    engine.stop();

    expect(engine.cleared).toBe(1);
    expect(useRemindersStore().locationInUse).toBe(0);
  });
});

describe('useReminderEngine in the native app', () => {
  interface FakeDelivery extends NativeReminderDelivery {
    plans: NativeNotice[][];
    reconciles: NativeReminderRef[][];
    events: NativeReminderEvents | null;
    delivered: string[];
    finish: () => void;
    stopped: number;
  }

  /** A delivery whose reconciliation ends when `finish` is called, or at once with `immediate`. */
  function delivery(immediate = true): FakeDelivery {
    const fake: FakeDelivery = {
      plans: [],
      reconciles: [],
      events: null,
      delivered: [],
      finish: () => undefined,
      stopped: 0,
      plan: (notices) => fake.plans.push(notices),
      reconcile: (reminders) => {
        fake.reconciles.push([...reminders]);
        if (immediate) return Promise.resolve(fake.delivered);
        return new Promise((resolve) => (fake.finish = () => resolve(fake.delivered)));
      },
      start: (events) => {
        fake.events = events;
        return () => (fake.stopped += 1);
      },
    };
    return fake;
  }

  function lastPlan(fake: FakeDelivery): NativeNotice[] {
    return fake.plans[fake.plans.length - 1];
  }

  it('reconciles first and checks only after it, then plans the notification at S', async () => {
    seed(reminder({ useLocation: false }));
    const fake = delivery(false);
    const engine = await start({ native: fake });

    expect(fake.reconciles).toEqual([[{ id: 'm1', path: '/' }]]);
    await engine.advance(3000);
    expect(state()).toBeUndefined();
    expect(fake.plans).toEqual([]);

    fake.finish();
    await flushPromises();
    expect(lastPlan(fake)).toEqual([
      {
        reminderId: 'm1',
        at: '2026-12-01T07:27:00.000Z',
        title: 'Time to get moving',
        body: expect.stringContaining('Train LPV 2418'),
        loud: false,
        path: '/',
        notified: false,
        provisional: false,
      },
    ]);
  });

  it('marks S provisional until the position and the ride status are known', async () => {
    vi.setSystemTime(new Date(at('07:50')));
    seed(reminder());
    let answer: (status: RideStatus) => void = () => undefined;
    const fake = delivery();
    const engine = await start({
      native: fake,
      tripStatus: () => new Promise<RideStatus>((resolve) => (answer = resolve)),
    });
    expect(lastPlan(fake)[0].provisional).toBe(true);

    engine.watches[0].onPosition({ lat: STOP.lat, lon: STOP.lon });
    await flushPromises();
    expect(lastPlan(fake)[0].provisional).toBe(true);

    answer(rideStatus());
    await flushPromises();
    expect(lastPlan(fake)[0].provisional).toBe(false);
  });

  it('stays idle when the app leaves the foreground during the reconciliation', async () => {
    seed(reminder({ useLocation: false }));
    const fake = delivery(false);
    const engine = await start({ native: fake });
    fake.events!.onActive(false);
    fake.finish();
    await flushPromises();
    await engine.advance(3000);
    expect(fake.plans).toEqual([]);
    expect(state()).toBeUndefined();
  });

  it('names the journey page and the loud alarm in the plan', async () => {
    seed(reminder({ useLocation: false, loudAlarm: true, source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' } }));
    const fake = delivery();
    await start({ native: fake });
    expect(lastPlan(fake)[0]).toMatchObject({ path: '/journeys/j1', loud: true });
  });

  it('follows a delay in the planned time', async () => {
    seed(reminder({ useLocation: false }));
    const fake = delivery();
    const engine = await start({ native: fake });
    engine.status = rideStatus('upcoming', 5);
    await engine.advance(30000);
    expect(lastPlan(fake)[0].at).toBe('2026-12-01T07:32:00.000Z');
  });

  it('plans no notification for a cancelled ride and none for a removed reminder', async () => {
    seed(reminder({ useLocation: false }), reminder({ id: 'm2', tripId: 'other', useLocation: false }));
    const fake = delivery();
    const engine = await start({ native: fake });
    expect(lastPlan(fake).map((notice) => notice.reminderId)).toEqual(['m1', 'm2']);

    useRemindersStore().remove('m2');
    await flushPromises();
    expect(lastPlan(fake).map((notice) => notice.reminderId)).toEqual(['m1']);

    engine.status = rideStatus('cancelled');
    await engine.advance(30000);
    expect(lastPlan(fake)).toEqual([]);
  });

  it('marks a reminder whose notification was delivered while closed as notified, without a notice', async () => {
    vi.setSystemTime(new Date(at('08:40')));
    seed(reminder({ useLocation: false }));
    const fake = delivery();
    fake.delivered = ['m1'];
    const engine = await start({ native: fake });

    expect(engine.notices).toEqual([]);
    expect(useRemindersStore().reminders[0].notifiedAt).not.toBeNull();
    expect(state().notified).toBe(true);
    expect(lastPlan(fake)[0].notified).toBe(true);
  });

  it('applies the browser rules when no notification counts as delivered', async () => {
    vi.setSystemTime(new Date(at('08:40')));
    seed(reminder({ useLocation: false }));
    const engine = await start({ native: delivery() });
    expect(engine.notices.map((notice) => notice.kind)).toEqual(['missed']);
  });

  it('checks nothing while the app is in the background and reconciles when it comes back', async () => {
    seed(reminder({ useLocation: false }));
    const fake = delivery();
    const engine = await start({ native: fake });
    const plans = fake.plans.length;

    fake.events!.onActive(false);
    await engine.advance(60 * 60000);
    expect(fake.plans).toHaveLength(plans);
    expect(engine.notices).toEqual([]);

    fake.delivered = ['m1'];
    fake.events!.onActive(true);
    await flushPromises();
    expect(fake.reconciles).toHaveLength(2);
    expect(engine.notices).toEqual([]);
    expect(state().notified).toBe(true);
  });

  it('stops the position watch in the background and starts it again in the foreground', async () => {
    vi.setSystemTime(new Date(at('07:50')));
    seed(reminder());
    const fake = delivery();
    const engine = await start({ native: fake });
    expect(engine.watches).toHaveLength(1);

    fake.events!.onActive(false);
    expect(engine.cleared).toBe(1);
    expect(useRemindersStore().locationInUse).toBe(0);

    fake.events!.onActive(true);
    await flushPromises();
    expect(engine.watches).toHaveLength(2);
  });

  it('reconciles when the page becomes visible again', async () => {
    seed(reminder({ useLocation: false }));
    const fake = delivery();
    const engine = await start({ native: fake });
    engine.visible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    engine.visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(fake.reconciles).toHaveLength(2);
  });

  it('delivers an arrived notification in the foreground as the notice, marks it in the background', async () => {
    seed(reminder({ useLocation: false }), reminder({ id: 'm2', tripId: 'other', useLocation: false }));
    const fake = delivery();
    const engine = await start({ native: fake });

    fake.events!.onReceived('m1');
    await flushPromises();
    expect(engine.notices.map((notice) => [notice.id, notice.kind])).toEqual([['m1', 'getMoving']]);

    engine.visible = false;
    fake.events!.onReceived('m2');
    await flushPromises();
    expect(engine.notices).toHaveLength(1);
    expect(useRemindersStore().isNotified(useRemindersStore().reminders[1])).toBe(true);

    fake.events!.onReceived('m1');
    await flushPromises();
    expect(engine.notices).toHaveLength(1);
  });

  it('stops listening with its scope', async () => {
    const fake = delivery();
    const engine = await start({ native: fake });
    engine.stop();
    expect(fake.stopped).toBe(1);
  });
});
