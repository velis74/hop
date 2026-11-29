import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Leg } from '../api/hopwatch-api';
import { connection, journey, ride, stay } from '../journeys/test-data';
import { JOURNEYS_KEY } from '../journeys/types';
import type { Reminder, ReminderSettings } from '../reminders/types';

import { useJourneysStore } from './journeys';
import {
  DEFAULT_REMINDER_SETTINGS,
  journeyReminderInput,
  MAX_REMINDERS,
  parseReminderDefaults,
  parseReminders,
  REMINDER_CLAIMS_KEY,
  REMINDER_DEFAULTS_KEY,
  type ReminderInput,
  REMINDERS_KEY,
  routeReminderInput,
  useRemindersStore,
} from './reminders';
import { ROUTES_KEY, useRoutesStore } from './routes';

const SETTINGS: ReminderSettings = {
  minutesBefore: 3,
  reservePercent: 20,
  useLocation: true,
  loudAlarm: false,
  sound: 'chime',
};

const LJUBLJANA = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  timeZone: 'Europe/Ljubljana',
};

function input(overrides: Partial<ReminderInput> = {}): ReminderInput {
  return {
    source: { kind: 'route', routeId: 'R6' },
    tripId: 'e2e-lpv-2418',
    mode: 'rail',
    line: 'LPV 2418',
    boarding: LJUBLJANA,
    scheduledDeparture: '2026-12-01T08:30:00+01:00',
    ...SETTINGS,
    ...overrides,
  };
}

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return { id: 'm1', notifiedAt: null, ...input(), ...overrides } as Reminder;
}

function seed(value: unknown, key = REMINDERS_KEY): void {
  window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
}

function stored(key = REMINDERS_KEY): {
  version: number;
  reminders: Reminder[];
} {
  return JSON.parse(window.localStorage.getItem(key) ?? 'null');
}

/** A `BroadcastChannel` that delivers to the other channels of the same name in this page, as tabs would. */
class FakeChannel {
  static open: FakeChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly posted: unknown[] = [];

  constructor(readonly name: string) {
    FakeChannel.open.push(this);
  }

  postMessage(data: unknown): void {
    this.posted.push(data);
    for (const other of FakeChannel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }

  close(): void {
    FakeChannel.open = FakeChannel.open.filter((channel) => channel !== this);
  }
}

/** A store of a new tab: its own Pinia, reading the same device storage. */
function tab() {
  setActivePinia(createPinia());
  return useRemindersStore();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T07:50:00+01:00'));
  FakeChannel.open = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  setActivePinia(createPinia());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (navigator as { locks?: unknown }).locks;
});

describe('parseReminders', () => {
  it('reads a value that is not JSON or has no array of reminders as no reminders', () => {
    for (const raw of [null, '{oops', '[]', '"text"', '{"version": 1}', '{"version": 1, "reminders": {}}']) {
      expect(parseReminders(raw).reminders).toEqual([]);
    }
  });

  it('drops every malformed entry and keeps the others in their order', () => {
    const good = [
      reminder({ id: 'a' }),
      reminder({
        id: 'b',
        source: { kind: 'journey', journeyId: 'j', rideId: 'r' },
      }),
    ];
    const bad = [
      { ...reminder({ id: 'x1' }), mode: 'ferry' },
      { ...reminder({ id: 'x2' }), sound: 'siren' },
      { ...reminder({ id: 'x3' }), source: { kind: 'trip' } },
      { ...reminder({ id: 'x4' }), minutesBefore: 61 },
      { ...reminder({ id: 'x5' }), minutesBefore: 2.5 },
      { ...reminder({ id: 'x6' }), reservePercent: 101 },
      { ...reminder({ id: 'x7' }), reservePercent: -1 },
      { ...reminder({ id: 'x8' }), scheduledDeparture: 'soon' },
      { ...reminder({ id: 'x9' }), tripId: 7 },
      { ...reminder({ id: 'x10' }), boarding: { ...LJUBLJANA, lat: 'north' } },
      { ...reminder({ id: 'x11' }), loudAlarm: 'yes' },
      { ...reminder({ id: 'x12' }), line: undefined },
      'text',
    ];

    const parsed = parseReminders(
      JSON.stringify({
        version: 1,
        reminders: [bad[0], good[0], ...bad.slice(1), good[1]],
      }),
    );

    expect(parsed.reminders.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(parsed.reminders[0]).toEqual(good[0]);
  });

  it('keeps a boarding stop without an id or a zone', () => {
    const entry = reminder({
      boarding: { ...LJUBLJANA, id: null, timeZone: null },
    });

    expect(parseReminders(JSON.stringify({ version: 1, reminders: [entry] })).reminders).toEqual([entry]);
  });
});

describe('parseReminderDefaults', () => {
  it('reads a missing or malformed value as the defaults, and each malformed field on its own', () => {
    expect(parseReminderDefaults(null).settings).toEqual(DEFAULT_REMINDER_SETTINGS);
    expect(parseReminderDefaults('{oops').settings).toEqual(DEFAULT_REMINDER_SETTINGS);
    expect(
      parseReminderDefaults(
        JSON.stringify({
          version: 1,
          minutesBefore: 5,
          reservePercent: 300,
          sound: 'bell',
        }),
      ),
    ).toEqual({
      version: 1,
      settings: {
        ...DEFAULT_REMINDER_SETTINGS,
        minutesBefore: 5,
        sound: 'bell',
      },
    });
  });

  it('starts new reminders 3 min before, with 20 % reserve, without location or loud alarm, with "Chime"', () => {
    expect(DEFAULT_REMINDER_SETTINGS).toEqual({
      minutesBefore: 3,
      reservePercent: 20,
      useLocation: false,
      loudAlarm: false,
      sound: 'chime',
    });
  });
});

describe('useRemindersStore', () => {
  it('saves a reminder as version 1 and finds it by route, trip and scheduled departure', () => {
    const store = useRemindersStore();

    expect(store.save(input())).toBe('saved');

    const value = stored();
    expect(value.version).toBe(1);
    const [saved] = value.reminders;
    expect(saved).toMatchObject({ ...input(), notifiedAt: null });
    expect(saved.id).toMatch(/\S/u);
    expect(store.forRoute('R6', 'e2e-lpv-2418', '2026-12-01T07:30:00Z')?.id).toBe(saved.id);
    expect(store.forRoute('R6', 'e2e-lpv-2420', '2026-12-01T07:30:00Z')).toBeNull();
    expect(store.forRoute('R7', 'e2e-lpv-2418', '2026-12-01T07:30:00Z')).toBeNull();
  });

  it('updates the reminder of the same connection; keeps notifiedAt only for the same departure and stop', () => {
    seed({
      version: 1,
      reminders: [reminder({ notifiedAt: '2026-12-01T07:19:00Z' })],
    });
    const store = useRemindersStore();

    expect(store.save(input({ minutesBefore: 5 }))).toBe('saved');
    expect(stored().reminders).toEqual([reminder({ minutesBefore: 5, notifiedAt: '2026-12-01T07:19:00Z' })]);

    expect(store.save(input({ id: 'm1', scheduledDeparture: '2026-12-01T08:35:00+01:00' }))).toBe('saved');
    expect(stored().reminders).toEqual([
      reminder({
        scheduledDeparture: '2026-12-01T08:35:00+01:00',
        notifiedAt: null,
      }),
    ]);
  });

  it('finds a journey reminder by journey and ride', () => {
    const store = useRemindersStore();
    store.save(input({ source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' } }));
    store.save(
      input({
        source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' },
        loudAlarm: true,
      }),
    );

    expect(store.reminders).toHaveLength(1);
    expect(store.forRide('j1', 'r1')?.loudAlarm).toBe(true);
    expect(store.forRide('j1', 'r2')).toBeNull();
  });

  it('keeps at most 20 reminders', () => {
    const many = Array.from({ length: MAX_REMINDERS }, (_, index) =>
      reminder({ id: `m${index}`, tripId: `t${index}` }),
    );
    seed({ version: 1, reminders: many });
    const store = useRemindersStore();

    expect(store.save(input({ tripId: 'another' }))).toBe('full');
    expect(stored().reminders).toHaveLength(MAX_REMINDERS);
    expect(store.save(input({ tripId: 't3', minutesBefore: 9 }))).toBe('saved');
  });

  it('removes a reminder', () => {
    seed({
      version: 1,
      reminders: [reminder({ id: 'a' }), reminder({ id: 'b', tripId: 'other' })],
    });
    const store = useRemindersStore();

    expect(store.remove('a')).toBe(true);

    expect(stored().reminders.map((entry) => entry.id)).toEqual(['b']);
    expect(store.remove('a')).toBe(false);
  });

  it('shows a value of a newer version, but never writes it', () => {
    const raw = JSON.stringify({
      version: 2,
      reminders: [reminder({ useLocation: true })],
      extra: true,
    });
    seed(raw);
    const store = useRemindersStore();

    expect(store.readOnly).toBe(true);
    expect(store.reminders.map((entry) => entry.id)).toEqual(['m1']);
    expect(store.save(input({ tripId: 'other' }))).toBe('readOnly');
    expect(store.stopUsingLocation()).toBe(false);
    store.remove('m1');
    expect(store.reminders).toEqual([]);
    expect(window.localStorage.getItem(REMINDERS_KEY)).toBe(raw);
  });

  it('answers "noRoom" when the device has no room and keeps the stored value', () => {
    seed({ version: 1, reminders: [reminder()] });
    const store = useRemindersStore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    expect(store.save(input({ tripId: 'other' }))).toBe('noRoom');

    expect(store.reminders).toHaveLength(1);
  });

  it('keeps reminders for the page load without device storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const store = useRemindersStore();

    expect(store.save(input())).toBe('saved');
    expect(store.setDefaults({ ...SETTINGS, minutesBefore: 7 })).toBe('saved');

    store.reload();
    expect(store.reminders).toHaveLength(1);
    expect(store.defaults.minutesBefore).toBe(7);
  });

  it('stores the defaults and reads them back', () => {
    const store = useRemindersStore();
    expect(store.defaults).toEqual(DEFAULT_REMINDER_SETTINGS);

    expect(
      store.setDefaults({
        ...DEFAULT_REMINDER_SETTINGS,
        minutesBefore: 5,
        sound: 'beeps',
      }),
    ).toBe('saved');

    expect(JSON.parse(window.localStorage.getItem(REMINDER_DEFAULTS_KEY) ?? '')).toEqual({
      version: 1,
      ...DEFAULT_REMINDER_SETTINGS,
      minutesBefore: 5,
      sound: 'beeps',
    });
    expect(tab().defaults.minutesBefore).toBe(5);
  });

  it('never writes defaults of a newer version', () => {
    seed({ version: 2, minutesBefore: 9 }, REMINDER_DEFAULTS_KEY);
    const store = useRemindersStore();

    expect(store.defaultsReadOnly).toBe(true);
    expect(store.defaults.minutesBefore).toBe(9);
    expect(store.setDefaults(DEFAULT_REMINDER_SETTINGS)).toBe('readOnly');
  });

  it('follows a change of either value in another tab', () => {
    const store = useRemindersStore();
    seed({ version: 1, reminders: [reminder()] });
    seed({ version: 1, minutesBefore: 10 }, REMINDER_DEFAULTS_KEY);

    window.dispatchEvent(new StorageEvent('storage', { key: REMINDERS_KEY }));

    expect(store.reminders).toHaveLength(1);
    expect(store.defaults.minutesBefore).toBe(10);
  });

  it('removes a reminder an hour after its departure before anything is shown', () => {
    seed({
      version: 1,
      reminders: [
        reminder({
          id: 'old',
          scheduledDeparture: '2026-12-01T06:49:00+01:00',
        }),
        reminder({
          id: 'recent',
          scheduledDeparture: '2026-12-01T06:51:00+01:00',
          tripId: 'other',
        }),
      ],
    });

    const store = useRemindersStore();

    expect(store.reminders.map((entry) => entry.id)).toEqual(['recent']);
    expect(stored().reminders.map((entry) => entry.id)).toEqual(['recent']);
  });

  it('turns "Use my location" off on every reminder', () => {
    seed({
      version: 1,
      reminders: [reminder({ id: 'a' }), reminder({ id: 'b', tripId: 'other' })],
    });
    const store = useRemindersStore();

    expect(store.stopUsingLocation()).toBe(true);

    expect(stored().reminders.map((entry) => entry.useLocation)).toEqual([false, false]);
  });

  it('removes the reminders of a route and of a journey, keeping the rides named', () => {
    seed({
      version: 1,
      reminders: [
        reminder({ id: 'route' }),
        reminder({
          id: 'other-route',
          source: { kind: 'route', routeId: 'R7' },
        }),
        reminder({
          id: 'r1',
          source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' },
        }),
        reminder({
          id: 'r2',
          source: { kind: 'journey', journeyId: 'j1', rideId: 'r2' },
        }),
      ],
    });
    const store = useRemindersStore();

    store.removeForRoute('R6');
    store.removeForJourney('j1', ['r2']);

    expect(stored().reminders.map((entry) => entry.id)).toEqual(['other-route', 'r2']);
    store.removeForJourney('j1');
    expect(stored().reminders.map((entry) => entry.id)).toEqual(['other-route']);
  });

  it('follows a changed departure or boarding stop of a journey ride and resets notifiedAt', () => {
    const source = { kind: 'journey', journeyId: 'j1', rideId: 'r1' } as const;
    seed({
      version: 1,
      reminders: [reminder({ source, notifiedAt: '2026-12-01T07:00:00Z' })],
    });
    const store = useRemindersStore();

    expect(
      store.updateForRide('j1', 'r1', {
        scheduledDeparture: '2026-12-01T07:30:00Z',
        boarding: { ...LJUBLJANA },
      }),
    ).toBe(false);
    expect(stored().reminders[0].notifiedAt).toBe('2026-12-01T07:00:00Z');

    const boarding = { ...LJUBLJANA, id: 'ijpp_1168813', name: 'Ljubljana AP' };
    expect(
      store.updateForRide('j1', 'r1', {
        scheduledDeparture: '2026-12-01T08:40:00+01:00',
        boarding,
      }),
    ).toBe(true);
    expect(stored().reminders[0]).toMatchObject({
      scheduledDeparture: '2026-12-01T08:40:00+01:00',
      boarding,
      notifiedAt: null,
    });
  });

  it('builds the reminder of a route card connection and of a journey ride', () => {
    const leg = {
      mode: 'rail',
      line: 'LPV 2418',
      trip_id: 'e2e-lpv-2418',
      from: {
        id: 'ijpp_1122804',
        name: 'Ljubljana',
        lat: 46.058509,
        lon: 14.512924,
        scheduled: '2026-12-01T07:30:00Z',
        expected: null,
        time_zone: 'Europe/Ljubljana',
        platform: '2',
      },
    } as Leg;

    expect(routeReminderInput('R6', leg, SETTINGS)).toEqual(input());
    const journeyRide = ride('r1', 'ljubljana', 'kranj', '08:30', '08:55');
    expect(journeyReminderInput('j1', journeyRide, SETTINGS)).toMatchObject({
      source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' },
      tripId: 'trip-r1',
      boarding: {
        id: 'ijpp_1122804',
        name: 'Ljubljana',
        timeZone: 'Europe/Ljubljana',
      },
      scheduledDeparture: '2026-12-01T08:30:00+01:00',
    });
  });
});

describe('markNotified', () => {
  it('lets only the first of two tabs notify, and writes notifiedAt', async () => {
    seed({ version: 1, reminders: [reminder()] });
    const first = tab();
    const second = tab();

    expect(await first.markNotified('m1')).toBe(true);
    expect(await second.markNotified('m1')).toBe(false);
    expect(await first.markNotified('m1')).toBe(false);

    expect(stored().reminders[0].notifiedAt).toBe('2026-12-01T06:50:00.000Z');
    expect(FakeChannel.open[0].posted).toEqual([{ type: 'notified', id: 'm1' }]);
  });

  it('keeps two tabs apart through the channel when the value cannot be written', async () => {
    const raw = JSON.stringify({ version: 2, reminders: [reminder()] });
    seed(raw);
    const first = tab();
    const second = tab();

    expect(await first.markNotified('m1')).toBe(true);
    expect(await second.markNotified('m1')).toBe(false);

    expect(window.localStorage.getItem(REMINDERS_KEY)).toBe(raw);
    expect(second.isNotified(second.reminders[0])).toBe(true);
  });

  it('keeps two tabs apart through the claims key when the channel message has not arrived', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const raw = JSON.stringify({ version: 2, reminders: [reminder()] });
    seed(raw);
    const first = tab();
    const second = tab();

    expect(await first.markNotified('m1')).toBe(true);
    expect(await second.markNotified('m1')).toBe(false);

    expect(window.localStorage.getItem(REMINDERS_KEY)).toBe(raw);
    expect(Object.keys(stored(REMINDER_CLAIMS_KEY))).toEqual(['m1']);
    expect(second.isNotified(second.reminders[0])).toBe(true);
  });

  it('claims the notification inside the Web Lock', async () => {
    seed({ version: 1, reminders: [reminder()] });
    const names: string[] = [];
    const request = vi.fn(async (name: string, callback: () => unknown) => {
      names.push(name);
      return callback();
    });
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request },
    });

    expect(await useRemindersStore().markNotified('m1')).toBe(true);

    expect(names).toEqual(['hopwatch.reminders']);
  });

  it('marks the live state of a reminder notified when another tab notified it', async () => {
    seed({ version: 1, reminders: [reminder()] });
    const first = tab();
    const second = tab();
    second.setState('m1', {
      expectedDeparture: '2026-12-01T08:30:00+01:00',
      delayMinutes: null,
      platform: null,
      walkMinutes: null,
      walkReason: 'locationOff',
      setOff: '2026-12-01T07:27:00.000Z',
      cancelled: false,
      notified: false,
    });

    await first.markNotified('m1');

    expect(second.states.m1.notified).toBe(true);
  });
});

describe('the stores that own the sources', () => {
  it('removing a route removes its reminders', () => {
    seed(
      {
        version: 1,
        routes: [
          {
            id: 'R6',
            name: 'Commute',
            from: { ...LJUBLJANA, modes: ['rail'] },
            to: {
              id: 'ijpp_1122811',
              name: 'Kranj',
              lat: 46.238955,
              lon: 14.348073,
              modes: ['rail'],
            },
          },
        ],
      },
      ROUTES_KEY,
    );
    seed({ version: 1, reminders: [reminder()] });

    useRoutesStore().remove('R6');

    expect(stored().reminders).toEqual([]);
  });

  function seedJourney(): void {
    const stays = [stay('ljubljana'), stay('kranj'), stay('lesce')];
    const value = journey(stays, [
      connection(ride('r1', 'ljubljana', 'kranj', '08:30', '08:55')),
      connection(ride('r2', 'kranj', 'lesce', '09:10', '09:40')),
    ]);
    seed({ version: 1, activeJourneyId: null, journeys: [value] }, JOURNEYS_KEY);
    seed({
      version: 1,
      reminders: [
        reminder({
          id: 'm1',
          source: { kind: 'journey', journeyId: 'j1', rideId: 'r1' },
          tripId: 'trip-r1',
        }),
        reminder({
          id: 'm2',
          source: { kind: 'journey', journeyId: 'j1', rideId: 'r2' },
          tripId: 'trip-r2',
        }),
      ],
    });
  }

  it('deleting a journey removes its reminders', async () => {
    seedJourney();

    await useJourneysStore().deleteJourney('j1');

    expect(stored().reminders).toEqual([]);
  });

  it('a journey change that removes a ride removes its reminder only', async () => {
    seedJourney();

    await useJourneysStore().setTransport('j1', 'kranj-lesce', null);

    expect(stored().reminders.map((entry) => entry.id)).toEqual(['m1']);
  });

  it('a journey change follows a scheduled departure of a ride that differs from its reminder', async () => {
    seedJourney();
    const value = stored();
    value.reminders[0].scheduledDeparture = '2026-12-01T08:20:00+01:00';
    value.reminders[0].notifiedAt = '2026-12-01T07:10:00Z';
    seed(value);

    await useJourneysStore().updateJourney('j1', {
      name: 'Renamed',
      currency: 'EUR',
    });

    const [first] = stored().reminders;
    expect(first).toMatchObject({
      id: 'm1',
      scheduledDeparture: '2026-12-01T08:30:00+01:00',
      notifiedAt: null,
    });
  });
});
