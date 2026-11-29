import { createPinia, setActivePinia } from 'pinia';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import i18n from '../i18n';
import {
  alternative,
  at,
  connection,
  exampleValue,
  journey,
  PLACES,
  ride,
  stay,
  walk,
  ZONE,
} from '../journeys/test-data';
import { type Journey, JOURNEYS_KEY, MAX_JOURNEYS, type RideLeg, type StoredJourneys } from '../journeys/types';
import { itinerary, leg, legStop as plannerStop } from '../test-journeys';

import { JOURNEY_MESSAGES, messagesText, parseJourneys, useJourneysStore } from './journeys';

const browserZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = ZONE;
});
afterAll(() => {
  process.env.TZ = browserZone;
});

function seed(value: unknown): void {
  window.localStorage.setItem(JOURNEYS_KEY, typeof value === 'string' ? value : JSON.stringify(value));
}

function stored(): StoredJourneys {
  return JSON.parse(window.localStorage.getItem(JOURNEYS_KEY) ?? 'null');
}

function seedJourneys(...journeys: Journey[]): void {
  seed({ version: 1, activeJourneyId: null, journeys });
}

function keys(result: { messages: { key: string }[] }): string[] {
  return result.messages.map((entry) => entry.key);
}

beforeEach(() => {
  window.localStorage.clear();
  i18n.global.locale.value = 'en';
  setActivePinia(createPinia());
});

describe('parseJourneys', () => {
  it('reads the example value unchanged', () => {
    const value = exampleValue();
    expect(parseJourneys(JSON.stringify(value))).toEqual(value);
  });

  it('reads unparseable JSON, a value that is not an object and a version that is not a number as no journeys', () => {
    for (const raw of [null, '{oops', '[]', '"text"', '{"journeys": []}', '{"version": "1", "journeys": []}']) {
      expect(parseJourneys(raw)).toEqual({ version: 1, activeJourneyId: null, journeys: [] });
    }
  });

  it('drops journeys without id or name, repeated ids and journeys after the 20th; reads a bad currency as EUR', () => {
    const many = Array.from({ length: 22 }, (_, index) => ({ ...journey([]), id: `j${index}`, name: `J ${index}` }));
    const value = {
      version: 1,
      journeys: [{ id: '', name: 'x' }, { id: 'x' }, { ...journey([]), id: 'j0', currency: 'euro' }, ...many],
    };
    const result = parseJourneys(JSON.stringify(value));
    expect(result.journeys).toHaveLength(MAX_JOURNEYS);
    expect(result.journeys[0]).toMatchObject({ id: 'j0', name: 'Test journey', currency: 'EUR' });
    expect(result.journeys[1].id).toBe('j1');
  });

  it('drops malformed stays and reads malformed fields as defaults', () => {
    const value = exampleValue();
    const stays = value.journeys[0].stays as unknown as Record<string, unknown>[];
    stays[1] = { ...stays[1], stop: { id: 'x' }, arrival: 'tomorrow', nights: 1.5 };
    stays.push({ id: 'bad', name: 'No coordinates', lat: 'north', lon: 14 });
    const journeyRead = parseJourneys(JSON.stringify(value)).journeys[0];
    expect(journeyRead.stays.map((entry) => entry.id)).toEqual(['s1', 's2', 's3', 's4']);
    expect(journeyRead.stays[1]).toMatchObject({ stop: null, arrival: null, nights: 0 });
  });

  it('keeps sections only for consecutive main stays and reads a missing one as without transport', () => {
    const value = exampleValue();
    const first = value.journeys[0];
    first.sections = [first.sections[2], { id: 'stray', fromStayId: 's1', toStayId: 's4', transport: null }];
    const read = parseJourneys(JSON.stringify(value)).journeys[0];
    expect(read.sections.map((entry) => [entry.fromStayId, entry.toStayId, entry.transport?.kind ?? null])).toEqual([
      ['s1', 's2', null],
      ['s2', 's3', null],
      ['s3', 's4', 'walk'],
    ]);
    expect(new Set(read.sections.map((entry) => entry.id)).size).toBe(3);
  });

  it('drops an alternative that does not fit the main route or whose sections do not chain', () => {
    const value = exampleValue();
    const first = value.journeys[0];
    first.alternatives.push(
      { ...first.alternatives[0], id: 'backwards', fromStayId: 's3', toStayId: 's1' },
      { ...first.alternatives[0], id: 'broken', sections: [] },
      { ...first.alternatives[0], id: 'unknown', fromStayId: 'nope' },
    );
    expect(parseJourneys(JSON.stringify(value)).journeys[0].alternatives.map((entry) => entry.id)).toEqual(['a1']);
  });

  it('drops a whole connection with a malformed ride and reads missing flags as false', () => {
    const value = exampleValue();
    const first = value.journeys[0];
    const transport = first.sections[0].transport;
    if (transport?.kind !== 'connection') throw new Error('expected a connection');
    const legOne = transport.legs[1] as unknown as Record<string, unknown>;
    legOne.realisation = { paid: true };
    delete (legOne.to as Record<string, unknown>).platform;
    const unclassifiedRide = first.unclassified[0].legs[0] as unknown as Record<string, unknown>;
    delete unclassifiedRide.tripId;
    const read = parseJourneys(JSON.stringify(value)).journeys[0];
    const readTransport = read.sections[0].transport;
    expect(readTransport?.kind === 'connection' && (readTransport.legs[1] as RideLeg).realisation).toMatchObject({
      paid: true,
      used: false,
      cancelled: false,
    });
    expect(readTransport?.kind === 'connection' && readTransport.legs[1].to.platform).toBeNull();
    expect(read.unclassified).toEqual([]);

    delete legOne.scheduledDeparture;
    expect(parseJourneys(JSON.stringify(value)).journeys[0].sections[0].transport).toBeNull();
  });

  it('drops repeated stay, section and ride ids within a journey', () => {
    const value = exampleValue();
    const first = value.journeys[0];
    first.stays.push({ ...first.stays[1] });
    const repeat = clone(first.unclassified[0]);
    repeat.id = 'u2';
    (repeat.legs[0] as RideLeg).id = 'r1';
    first.unclassified.push(repeat);
    const read = parseJourneys(JSON.stringify(value)).journeys[0];
    expect(read.stays).toHaveLength(4);
    expect(read.unclassified.map((entry) => entry.id)).toEqual(['u1']);
  });

  it('keeps at most 30 stays, main stays first, 10 alternatives and 20 unclassified connections', () => {
    const stays = Array.from({ length: 31 }, (_, index) => stay('ljubljana', { id: `s${index}`, name: `S ${index}` }));
    const value = journey(stays);
    value.alternatives = Array.from({ length: 12 }, (_, index) => alternative(`a${index}`, 's0', 's2'));
    value.unclassified = Array.from({ length: 22 }, (_, index) => ({
      id: `u${index}`,
      legs: [ride(`r${index}`, 'ljubljana', 'kranj', '08:05', '08:35')],
    }));
    const read = parseJourneys(JSON.stringify({ version: 1, journeys: [value] })).journeys[0];
    expect(read.stays).toHaveLength(30);
    expect(read.sections).toHaveLength(29);
    expect(read.alternatives).toHaveLength(10);
    expect(read.unclassified).toHaveLength(20);
  });

  it('reads an active journey that is missing or ended as none', () => {
    const ended = { ...journey([]), id: 'ended', endedAt: at('10:00') };
    expect(
      parseJourneys(JSON.stringify({ version: 1, activeJourneyId: 'nope', journeys: [] })).activeJourneyId,
    ).toBeNull();
    expect(
      parseJourneys(JSON.stringify({ version: 1, activeJourneyId: 'ended', journeys: [ended] })).activeJourneyId,
    ).toBeNull();
    expect(
      parseJourneys(JSON.stringify({ version: 1, activeJourneyId: 'j1', journeys: [journey([])] })).activeJourneyId,
    ).toBe('j1');
  });
});

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('storage', () => {
  afterEach(() => {
    delete (navigator as { locks?: unknown }).locks;
  });

  it('shows a value of a newer version and never writes it', async () => {
    seed({ version: 2, activeJourneyId: null, journeys: [journey([])] });
    const store = useJourneysStore();
    expect(store.readOnly).toBe(true);
    expect(store.journeys).toHaveLength(1);
    const result = await store.createJourney({ name: 'New', currency: 'EUR' });
    expect(result).toEqual({ ok: false, messages: [{ key: JOURNEY_MESSAGES.readOnly, params: {} }] });
    expect(stored().version).toBe(2);
    expect(stored().journeys).toHaveLength(1);
  });

  it('changes inside the Web Lock and re-reads the stored value first', async () => {
    const request = vi.fn((_name: string, callback: () => unknown) => Promise.resolve(callback()));
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    const store = useJourneysStore();
    seedJourneys({ ...journey([]), id: 'other-tab', name: 'Other tab' });
    await store.createJourney({ name: 'Mine', currency: 'eur' });
    expect(request).toHaveBeenCalledWith(JOURNEYS_KEY, expect.any(Function));
    expect(stored().journeys.map((entry) => entry.name)).toEqual(['Mine', 'Other tab']);
    expect(stored().journeys[0].currency).toBe('EUR');
  });

  it('reloads on a storage event from another tab', () => {
    const store = useJourneysStore();
    seedJourneys(journey([]));
    window.dispatchEvent(new StorageEvent('storage', { key: JOURNEYS_KEY }));
    expect(store.journeys.map((entry) => entry.id)).toEqual(['j1']);
  });

  it('keeps the previous value when the write fails', async () => {
    seedJourneys(journey([stay('ljubljana')]));
    const store = useJourneysStore();
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === JOURNEYS_KEY) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    const result = await store.addStay(
      'j1',
      { name: 'Kranj', kind: 'stop', lat: PLACES.kranj.lat, lon: PLACES.kranj.lon, stop: null },
      { kind: 'main' },
      { kind: 'bestFit' },
    );
    expect(keys(result)).toEqual([JOURNEY_MESSAGES.noRoom]);
    expect(store.journeys[0].stays).toHaveLength(1);
    expect(stored().journeys[0].stays).toHaveLength(1);
  });

  it('refuses the first write on a full device instead of keeping it in memory', async () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith(JOURNEYS_KEY)) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    const store = useJourneysStore();
    const result = await store.createJourney({ name: 'Too big', currency: 'EUR' });
    expect(result.ok).toBe(false);
    expect(keys(result)).toEqual([JOURNEY_MESSAGES.noRoom]);
    expect(store.journeys).toEqual([]);
    expect(Object.keys(window.localStorage).filter((key) => key.startsWith(JOURNEYS_KEY))).toEqual([]);
  });

  it('keeps the journeys for the page load without device storage', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const store = useJourneysStore();
    const result = await store.createJourney({ name: 'In memory', currency: 'EUR' });
    expect(result.ok).toBe(true);
    expect(store.journeys.map((entry) => entry.name)).toEqual(['In memory']);
    await store.updateJourney(result.journeyId ?? '', { name: 'Renamed', currency: 'CHF' });
    expect(store.journeys[0]).toMatchObject({ name: 'Renamed', currency: 'CHF' });
  });
});

describe('journeys', () => {
  it('creates a journey first in the list and refuses a 21st', async () => {
    seedJourneys(...Array.from({ length: MAX_JOURNEYS - 1 }, (_, index) => ({ ...journey([]), id: `j${index}` })));
    const store = useJourneysStore();
    const created = await store.createJourney({ name: '  Alps  ', currency: 'chf' });
    expect(created.ok).toBe(true);
    expect(store.journeys[0]).toMatchObject({ id: created.journeyId, name: 'Alps', currency: 'CHF' });
    const full = await store.createJourney({ name: 'One more', currency: 'EUR' });
    expect(full.messages).toEqual([{ key: JOURNEY_MESSAGES.full, params: { max: 20 } }]);
    expect(messagesText(full.messages)).toContain('20');
    expect(stored().journeys).toHaveLength(20);
  });

  it('deletes the active journey and ends it', async () => {
    seed({ version: 1, activeJourneyId: 'j1', journeys: [journey([])] });
    const store = useJourneysStore();
    const result = await store.deleteJourney('j1');
    expect(keys(result)).toEqual([JOURNEY_MESSAGES.journeyDeleted]);
    expect(stored()).toMatchObject({ activeJourneyId: null, journeys: [] });
    expect(keys(await store.deleteJourney('j1'))).toEqual([JOURNEY_MESSAGES.notFound]);
  });
});

function stopDraft(place: keyof typeof PLACES) {
  const { id, name, lat, lon } = PLACES[place];
  return { name, kind: 'stop' as const, lat, lon, timeZone: ZONE, stop: { id, name, lat, lon, modes: [] } };
}

function names(value: Journey): string[] {
  return value.stays.map((entry) => entry.name);
}

describe('stays', () => {
  it('adds a stay at the best fit, keeping transport of sections still consecutive', async () => {
    seedJourneys(
      journey(
        [stay('ljubljana'), stay('lesce'), stay('bled')],
        [
          connection(ride('a', 'ljubljana', 'lesce', '08:05', '09:00')),
          {
            kind: 'walk',
            description: null,
            departure: null,
            arrival: null,
          },
        ],
      ),
    );
    const store = useJourneysStore();
    const result = await store.addStay('j1', stopDraft('kranj'), { kind: 'main' }, { kind: 'bestFit' });
    expect(result.messages).toEqual([
      { key: JOURNEY_MESSAGES.stayAdded, params: { name: 'Kranj', n: 2 } },
      { key: JOURNEY_MESSAGES.connectionsMoved, params: { count: 1 } },
    ]);
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Kranj', 'Lesce-Bled', 'Bled']);
    expect(value.sections.map((entry) => entry.transport?.kind ?? null)).toEqual([null, null, 'walk']);
    expect(value.unclassified).toHaveLength(1);
    expect((value.unclassified[0].legs[0] as RideLeg).geometry).toEqual([]);
    expect(messagesText(result.messages)).toBe(
      'Kranj added as stay 2. 1 connection moved to Unclassified connections.',
    );
  });

  it('adds a stay as a new alternative between its neighbours, else to the main route', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('lesce')]));
    const store = useJourneysStore();
    const added = await store.addStay('j1', stopDraft('kranj'), { kind: 'newAlternative' }, { kind: 'bestFit' });
    expect(keys(added)).toEqual([JOURNEY_MESSAGES.stayAddedToAlternative]);
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Lesce-Bled']);
    expect(value.alternatives).toMatchObject([
      { id: added.alternativeId, fromStayId: 'ljubljana', toStayId: 'lesce', stays: [{ name: 'Kranj' }] },
    ]);
    expect(value.alternatives[0].sections.map((entry) => entry.transport)).toEqual([null, null]);

    const atEnd = await store.addStay('j1', stopDraft('munchen'), { kind: 'newAlternative' }, { kind: 'bestFit' });
    expect(atEnd.messages).toEqual([
      { key: JOURNEY_MESSAGES.stayAddedNeedsNeighbours, params: { name: 'München Hbf', n: 3 } },
    ]);
  });

  it('splits an alternative’s section and moves its connection', async () => {
    const value = journey([stay('ljubljana'), stay('lesce')]);
    value.alternatives = [
      alternative('alt', 'ljubljana', 'lesce', [], [connection(ride('a', 'ljubljana', 'lesce', '08:05', '09:00'))]),
    ];
    seedJourneys(value);
    const store = useJourneysStore();
    const result = await store.addStay(
      'j1',
      stopDraft('kranj'),
      { kind: 'alternative', alternativeId: 'alt' },
      { kind: 'bestFit' },
    );
    expect(keys(result)).toEqual([JOURNEY_MESSAGES.stayAddedToAlternative, JOURNEY_MESSAGES.connectionsMoved]);
    const read = store.journeys[0];
    expect(read.alternatives[0].stays.map((entry) => entry.name)).toEqual(['Kranj']);
    expect(read.alternatives[0].sections).toHaveLength(2);
    expect(read.unclassified).toHaveLength(1);
  });

  it('adds a stay after a chosen stay of the main route and of an existing alternative', async () => {
    const value = journey([stay('ljubljana'), stay('lesce')]);
    value.alternatives = [alternative('alt', 'ljubljana', 'lesce', [stay('kranj')])];
    seedJourneys(value);
    const store = useJourneysStore();
    const main = await store.addStay(
      'j1',
      stopDraft('munchen'),
      { kind: 'main' },
      { kind: 'after', stayId: 'ljubljana' },
    );
    expect(main.messages).toEqual([{ key: JOURNEY_MESSAGES.stayAdded, params: { name: 'München Hbf', n: 2 } }]);
    expect(names(store.journeys[0])).toEqual(['Ljubljana', 'München Hbf', 'Lesce-Bled']);

    seedJourneys(value);
    store.reload();
    const inAlternative = await store.addStay(
      'j1',
      stopDraft('bled'),
      { kind: 'alternative', alternativeId: 'alt' },
      { kind: 'after', stayId: 'ljubljana' },
    );
    expect(keys(inAlternative)).toEqual([JOURNEY_MESSAGES.stayAddedToAlternative]);
    expect(inAlternative.alternativeId).toBe('alt');
    const changed = store.journeys[0].alternatives[0];
    expect(changed.stays.map((entry) => entry.name)).toEqual(['Bled', 'Kranj']);
    expect(changed.sections.map((entry) => [entry.fromStayId, entry.toStayId])).toEqual([
      ['ljubljana', inAlternative.stayId],
      [inAlternative.stayId, 'kranj'],
      ['kranj', 'lesce'],
    ]);
  });

  it('refuses a stay beyond 30', async () => {
    seedJourneys(
      journey(Array.from({ length: 30 }, (_, index) => stay('ljubljana', { id: `s${index}`, name: `S ${index}` }))),
    );
    const store = useJourneysStore();
    const result = await store.addStay('j1', stopDraft('kranj'), { kind: 'main' }, { kind: 'start' });
    expect(result.messages).toEqual([{ key: JOURNEY_MESSAGES.staysFull, params: { max: 30 } }]);
  });

  it('moves a stay, discards a vanished walk and removes alternatives that no longer fit', async () => {
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce'), stay('bled')],
      [null, { kind: 'walk', description: null, departure: null, arrival: null }, null],
    );
    value.alternatives = [alternative('skip', 'ljubljana', 'lesce')];
    seedJourneys(value);
    const store = useJourneysStore();
    const result = await store.moveStay('j1', 'lesce', 'up');
    expect(result.messages).toEqual([
      { key: JOURNEY_MESSAGES.stayMoved, params: { name: 'Lesce-Bled', n: 2 } },
      { key: JOURNEY_MESSAGES.transportDiscarded, params: { from: 'Kranj', to: 'Lesce-Bled' } },
    ]);
    expect(names(store.journeys[0])).toEqual(['Ljubljana', 'Lesce-Bled', 'Kranj', 'Bled']);
    expect(store.journeys[0].alternatives).toHaveLength(1);

    const back = await store.moveStay('j1', 'lesce', 'down');
    expect(keys(back)).toEqual([JOURNEY_MESSAGES.stayMoved]);
    const removed = await store.removeStay('j1', 'lesce');
    expect(removed.messages).toEqual([
      { key: JOURNEY_MESSAGES.stayRemoved, params: { name: 'Lesce-Bled' } },
      { key: JOURNEY_MESSAGES.alternativeRemoved, params: { name: 'Skip Kranj' } },
    ]);
    expect(store.journeys[0].alternatives).toEqual([]);
    expect((await store.moveStay('j1', 'ljubljana', 'up')).ok).toBe(false);
  });

  it('edits a stay', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('kranj')]));
    const store = useJourneysStore();
    const result = await store.updateStay('j1', 'kranj', {
      name: ' Kranj old town ',
      arrival: at('09:00'),
      departure: '2026-12-02T09:00:00+01:00',
      nights: 1,
      sights: 'Castle',
    });
    expect(result.messages).toEqual([{ key: JOURNEY_MESSAGES.staySaved, params: { name: 'Kranj old town' } }]);
    expect(store.journeys[0].stays[1]).toMatchObject({ name: 'Kranj old town', nights: 1, sights: 'Castle' });
  });
});

describe('alternatives', () => {
  it('skips a stay once and applies it, the bypassed part becoming an alternative', async () => {
    seedJourneys(
      journey(
        [stay('ljubljana'), stay('kranj'), stay('lesce')],
        [connection(ride('a', 'ljubljana', 'kranj', '08:05', '08:35')), null],
      ),
    );
    const store = useJourneysStore();
    const skipped = await store.skipStay('j1', 'kranj');
    expect(skipped.messages).toEqual([{ key: JOURNEY_MESSAGES.alternativeAdded, params: { name: 'Skip Kranj' } }]);
    expect(keys(await store.skipStay('j1', 'kranj'))).toEqual([JOURNEY_MESSAGES.alternativeExists]);
    expect((await store.skipStay('j1', 'ljubljana')).ok).toBe(false);

    const applied = await store.applyAlternative('j1', skipped.alternativeId ?? '');
    expect(applied.messages).toEqual([{ key: JOURNEY_MESSAGES.alternativeApplied, params: { name: 'Skip Kranj' } }]);
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Lesce-Bled']);
    expect(applied.stayId).toBe('lesce');
    expect(value.sections).toHaveLength(1);
    expect(value.alternatives).toHaveLength(1);
    expect(value.alternatives[0].stays.map((entry) => entry.name)).toEqual(['Kranj']);
    expect(value.alternatives[0].sections[0].transport?.kind).toBe('connection');
  });

  it('refuses an 11th alternative', async () => {
    const value = journey([stay('ljubljana'), stay('kranj'), stay('lesce')]);
    value.alternatives = Array.from({ length: 10 }, (_, index) => alternative(`a${index}`, 'ljubljana', 'kranj'));
    seedJourneys(value);
    const store = useJourneysStore();
    expect((await store.skipStay('j1', 'kranj')).messages).toEqual([
      { key: JOURNEY_MESSAGES.alternativesFull, params: { max: 10 } },
    ]);
  });

  it('adds a catch-up alternative with new ride ids and switches to it', async () => {
    const current = ride('r1', 'ljubljana', 'radovljica', '09:00', '10:00');
    seedJourneys(
      journey(
        [stay('ljubljana'), stay('kranj'), stay('lesce')],
        [connection(current), connection(ride('r3', 'kranj', 'lesce', '10:50', '11:10'))],
      ),
    );
    const store = useJourneysStore();
    const result = await store.addAlternative(
      'j1',
      {
        fromStayId: 'ljubljana',
        toStayId: 'lesce',
        stays: [{ ...stopDraft('radovljica'), nights: 0 }],
        sections: [
          connection(current),
          connection(walk('radovljica', 'kranj', 10), ride('r3', 'kranj', 'lesce', '10:50', '11:10')),
        ],
      },
      { switchTo: true },
    );
    expect(result.messages).toEqual([
      { key: JOURNEY_MESSAGES.catchUpAdded, params: { name: 'Via Radovljica' } },
      { key: JOURNEY_MESSAGES.switched, params: { name: 'Via Radovljica' } },
    ]);
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Radovljica', 'Lesce-Bled']);
    const ids = [...value.sections, ...value.alternatives.flatMap((entry) => entry.sections)].flatMap((entry) =>
      entry.transport?.kind === 'connection'
        ? entry.transport.legs.flatMap((part) => (part.kind === 'ride' ? [part.id] : []))
        : [],
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('removes an alternative', async () => {
    const value = journey([stay('ljubljana'), stay('kranj'), stay('lesce')]);
    value.alternatives = [alternative('alt', 'ljubljana', 'lesce')];
    seedJourneys(value);
    const store = useJourneysStore();
    expect((await store.removeAlternative('j1', 'alt')).messages).toEqual([
      { key: JOURNEY_MESSAGES.alternativeRemoved, params: { name: 'Skip Kranj' } },
    ]);
    expect(store.journeys[0].alternatives).toEqual([]);
  });
});

describe('connections', () => {
  const kranjLesce = () =>
    itinerary({
      legs: [
        leg({
          trip_id: 'trip-k',
          from: plannerStop('Kranj', '2026-12-01T09:00:00Z', {
            id: PLACES.kranj.id,
            lat: PLACES.kranj.lat,
            lon: PLACES.kranj.lon,
          }),
          to: plannerStop('Lesce-Bled', '2026-12-01T09:20:00Z', {
            id: PLACES.lesce.id,
            lat: PLACES.lesce.lat,
            lon: PLACES.lesce.lon,
          }),
        }),
      ],
    });

  it('saves a connection as a new journey with its two stops as stays', async () => {
    const store = useJourneysStore();
    const result = await store.saveConnectionAsJourney(itinerary());
    expect(result.messages).toEqual([{ key: JOURNEY_MESSAGES.journeySaved, params: { name: 'Ljubljana – Koper' } }]);
    const value = store.journeys[0];
    expect(value).toMatchObject({ id: result.journeyId, name: 'Ljubljana – Koper', currency: 'EUR' });
    expect(value.stays).toMatchObject([
      { name: 'Ljubljana', kind: 'stop', timeZone: ZONE, departure: '2026-11-27T10:05:00+01:00', arrival: null },
      { name: 'Koper', kind: 'stop', arrival: '2026-11-27T11:35:00+01:00', departure: null },
    ]);
    expect(value.sections[0].transport?.kind).toBe('connection');
  });

  it('refuses a connection with a ride without trip id, which would be dropped on reading', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('kranj'), stay('lesce')]));
    const store = useJourneysStore();
    const noTrip = kranjLesce();
    noTrip.legs = noTrip.legs.map((entry) => (entry.mode === 'walk' ? entry : { ...entry, trip_id: null }));
    for (const result of [
      await store.saveConnectionAsJourney(noTrip),
      await store.addConnection('j1', noTrip),
      await store.useConnectionForSection('j1', 'kranj-lesce', noTrip),
      await store.classifyConnection('j1', { kind: 'itinerary', itinerary: noTrip }, { kind: 'unclassified' }),
    ]) {
      expect(result).toMatchObject({ ok: false, messages: [{ key: JOURNEY_MESSAGES.notStorable }] });
    }
    expect(stored().journeys).toHaveLength(1);
    expect(stored().journeys[0].sections[1].transport).toBeNull();
    expect(stored().journeys[0].unclassified).toEqual([]);
  });

  it('fills the matching empty section, else asks for a placement and changes nothing', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('kranj'), stay('lesce')]));
    const store = useJourneysStore();
    const filled = await store.addConnection('j1', kranjLesce());
    expect(filled.messages).toEqual([
      { key: JOURNEY_MESSAGES.addedToSection, params: { journey: 'Test journey', from: 'Kranj', to: 'Lesce-Bled' } },
    ]);
    expect(filled.sectionId).toBe('kranj-lesce');
    const again = await store.addConnection('j1', kranjLesce());
    expect(again).toMatchObject({ ok: false, needsPlacement: true, messages: [] });
  });

  it('adds new stays for an end that matches no stay', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('lesce')]));
    const store = useJourneysStore();
    const result = await store.classifyConnection(
      'j1',
      { kind: 'itinerary', itinerary: kranjLesce() },
      { kind: 'newStays' },
    );
    expect(result.messages[0]).toEqual({
      key: JOURNEY_MESSAGES.addedNewStay,
      params: { journey: 'Test journey', name: 'Kranj' },
    });
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Kranj', 'Lesce-Bled']);
    expect(value.sections[1].transport?.kind).toBe('connection');
    expect(value.sections[0].transport).toBeNull();
  });

  it('classifies an unclassified connection as an alternative and keeps it once', async () => {
    const value = journey([stay('ljubljana'), stay('kranj'), stay('lesce')]);
    value.unclassified = [{ id: 'u1', legs: [ride('u', 'ljubljana', 'lesce', '08:05', '09:00')] }];
    seedJourneys(value);
    const store = useJourneysStore();
    const result = await store.classifyConnection(
      'j1',
      { kind: 'unclassified', id: 'u1' },
      { kind: 'alternative', fromStayId: 'ljubljana', toStayId: 'lesce' },
    );
    expect(result.messages).toEqual([
      { key: JOURNEY_MESSAGES.addedAsAlternative, params: { journey: 'Test journey', name: 'Skip Kranj' } },
    ]);
    expect(store.journeys[0].unclassified).toEqual([]);
    expect(store.journeys[0].alternatives[0].sections[0].transport?.kind).toBe('connection');
  });

  it('adds both ends of a connection that matches no stay at the best fit of the pair', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('bled')]));
    const store = useJourneysStore();
    const result = await store.classifyConnection(
      'j1',
      { kind: 'itinerary', itinerary: kranjLesce() },
      { kind: 'newStays' },
    );
    expect(result.messages[0]).toEqual({
      key: JOURNEY_MESSAGES.addedNewStays,
      params: { journey: 'Test journey', first: 'Kranj', second: 'Lesce-Bled' },
    });
    const value = store.journeys[0];
    expect(names(value)).toEqual(['Ljubljana', 'Kranj', 'Lesce-Bled', 'Bled']);
    expect(value.sections.map((entry) => entry.transport?.kind ?? null)).toEqual([null, 'connection', null]);
    expect(result.sectionId).toBe(value.sections[1].id);
  });

  it('refuses new stays when both ends match stays that are not consecutive', async () => {
    seedJourneys(journey([stay('kranj'), stay('ljubljana'), stay('lesce')]));
    const store = useJourneysStore();
    const result = await store.classifyConnection(
      'j1',
      { kind: 'itinerary', itinerary: kranjLesce() },
      { kind: 'newStays' },
    );
    expect(result.ok).toBe(false);
    expect(names(store.journeys[0])).toEqual(['Kranj', 'Ljubljana', 'Lesce-Bled']);
    expect(stored().journeys[0].sections.every((entry) => entry.transport === null)).toBe(true);
  });

  it('switches to an alternative, filling its empty first section with the shown itinerary', async () => {
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce')],
      [connection(ride('a', 'ljubljana', 'kranj', '08:05', '08:35'))],
    );
    value.alternatives = [alternative('alt', 'kranj', 'lesce', [stay('bled')])];
    seedJourneys(value);
    const store = useJourneysStore();
    const kranjBled = kranjLesce();
    kranjBled.legs[0].to = plannerStop('Bled', '2026-12-01T09:30:00Z', {
      id: PLACES.bled.id,
      lat: PLACES.bled.lat,
      lon: PLACES.bled.lon,
    });
    const result = await store.switchToAlternative('j1', 'alt', kranjBled);
    expect(result.ok).toBe(true);
    expect(result.messages[0]).toEqual({ key: JOURNEY_MESSAGES.switched, params: { name: 'Via Bled' } });
    const switched = store.journeys[0];
    expect(names(switched)).toEqual(['Ljubljana', 'Kranj', 'Bled', 'Lesce-Bled']);
    expect(result.stayId).toBe('bled');
    const filled = switched.sections[1].transport;
    expect(filled?.kind === 'connection' && filled.legs.map((entry) => entry.kind === 'ride' && entry.tripId)).toEqual([
      'trip-k',
    ]);
    expect(switched.sections[2].transport).toBeNull();
    expect(switched.alternatives).toHaveLength(1);
    expect(switched.alternatives[0]).toMatchObject({
      id: result.alternativeId,
      fromStayId: 'kranj',
      toStayId: 'lesce',
      stays: [],
    });
    expect(stored().journeys[0].stays.map((entry) => entry.id)).toEqual(['ljubljana', 'kranj', 'bled', 'lesce']);
  });

  it('removes an unclassified connection', async () => {
    const value = journey([stay('ljubljana')]);
    value.unclassified = [{ id: 'u1', legs: [ride('u', 'ljubljana', 'lesce', '08:05', '09:00')] }];
    seedJourneys(value);
    const store = useJourneysStore();
    expect(keys(await store.removeUnclassified('j1', 'u1'))).toEqual([JOURNEY_MESSAGES.connectionRemoved]);
    expect(store.journeys[0].unclassified).toEqual([]);
  });

  it('sets and removes the transport of a section', async () => {
    seedJourneys(journey([stay('ljubljana'), stay('kranj')]));
    const store = useJourneysStore();
    const transport = {
      kind: 'other' as const,
      description: 'Car share',
      departure: at('09:00'),
      arrival: at('09:50'),
    };
    expect((await store.setTransport('j1', 'ljubljana-kranj', transport)).messages).toEqual([
      { key: JOURNEY_MESSAGES.transportSaved, params: { from: 'Ljubljana', to: 'Kranj' } },
    ]);
    expect(store.journeys[0].sections[0].transport).toEqual(transport);
    expect(keys(await store.setTransport('j1', 'ljubljana-kranj', null))).toEqual([JOURNEY_MESSAGES.transportRemoved]);
    const used = await store.useConnectionForSection('j1', 'ljubljana-kranj', itinerary());
    expect(keys(used)).toEqual([JOURNEY_MESSAGES.transportSet]);
  });
});

describe('rides', () => {
  function seeded(): RideLeg {
    const value = journey(
      [stay('ljubljana'), stay('kranj')],
      [connection(ride('a', 'ljubljana', 'kranj', '08:05', '08:35'))],
    );
    seedJourneys(value);
    const transport = value.sections[0].transport;
    return (transport?.kind === 'connection' ? transport.legs[0] : null) as RideLeg;
  }

  function storedRide(): RideLeg {
    const transport = stored().journeys[0].sections[0].transport;
    return (transport?.kind === 'connection' ? transport.legs[0] : null) as RideLeg;
  }

  it('saves the plan and realisation and marks what the user changed', async () => {
    const original = seeded();
    const store = useJourneysStore();
    await store.saveRidePlan('j1', 'a', {
      plan: { ...original.plan, price: '4.20' },
      used: true,
      paid: true,
      pricePaid: '4.20',
      hasTicket: true,
      actualDeparture: at('08:07'),
      actualArrival: null,
    });
    expect(storedRide().plan.price).toBe('4.20');
    expect(storedRide().realisation).toMatchObject({
      used: true,
      usedByUser: true,
      paid: true,
      hasTicket: true,
      departure: at('08:07'),
      departureByUser: true,
      arrival: null,
      arrivalByUser: false,
    });
  });

  it('writes status updates only on change, never over the user’s values', async () => {
    seeded();
    const store = useJourneysStore();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await store.applyRideStatuses('j1', [{ rideId: 'a', actualDeparture: at('08:06'), fromPlatform: '2', used: true }]);
    expect(storedRide()).toMatchObject({
      from: { platform: '2' },
      realisation: { departure: at('08:06'), used: true },
    });
    const writes = setItem.mock.calls.filter(([key]) => key === JOURNEYS_KEY).length;
    await store.applyRideStatuses('j1', [{ rideId: 'a', actualDeparture: at('08:06'), fromPlatform: null }]);
    expect(setItem.mock.calls.filter(([key]) => key === JOURNEYS_KEY)).toHaveLength(writes);

    await store.saveRidePlan('j1', 'a', {
      plan: storedRide().plan,
      used: false,
      paid: false,
      pricePaid: null,
      hasTicket: false,
      actualDeparture: at('08:10'),
      actualArrival: null,
    });
    await store.applyRideStatuses('j1', [{ rideId: 'a', actualDeparture: at('08:06'), used: true, cancelled: true }]);
    expect(storedRide().realisation).toMatchObject({ departure: at('08:10'), used: false, cancelled: true });
  });

  it('marks a ride missed and undoes it', async () => {
    seeded();
    const store = useJourneysStore();
    await store.applyRideStatuses('j1', [{ rideId: 'a', used: true }]);
    expect(keys(await store.markRideMissed('j1', 'a', true))).toEqual([JOURNEY_MESSAGES.markedMissed]);
    expect(storedRide().realisation).toMatchObject({ missed: true, used: false });
    await store.applyRideStatuses('j1', [{ rideId: 'a', used: true }]);
    expect(storedRide().realisation.used).toBe(false);
    expect((await store.markRideMissed('j1', 'a', false)).messages).toEqual([]);
    expect(storedRide().realisation.missed).toBe(false);
  });
});

describe('active journey', () => {
  it('starts a journey, ending another without its report', async () => {
    seed({
      version: 1,
      activeJourneyId: 'j1',
      journeys: [journey([]), { ...journey([]), id: 'j2', name: 'Second', endedAt: at('07:00'), reportOpened: true }],
    });
    const store = useJourneysStore();
    expect((await store.startJourney('j2')).ok).toBe(true);
    const value = stored();
    expect(value.activeJourneyId).toBe('j2');
    expect(value.journeys[0]).toMatchObject({ reportOpened: false });
    expect(value.journeys[0].endedAt).not.toBeNull();
    expect(value.journeys[1]).toMatchObject({ endedAt: null, reportOpened: true });
    expect(value.journeys[1].startedAt).not.toBeNull();
  });

  it('starts automatically only when no journey is active and the journey has not ended', async () => {
    seed({ version: 1, activeJourneyId: 'j2', journeys: [journey([]), { ...journey([]), id: 'j2' }] });
    const store = useJourneysStore();
    expect((await store.startJourney('j1', { auto: true })).ok).toBe(false);
    expect(stored().activeJourneyId).toBe('j2');
  });

  it('ends a journey and claims its report once', async () => {
    seed({ version: 1, activeJourneyId: 'j1', journeys: [journey([])] });
    const store = useJourneysStore();
    const first = await store.endJourney('j1', { auto: true });
    expect(first).toMatchObject({ ok: true, reportClaimed: true });
    expect(keys(first)).toEqual([JOURNEY_MESSAGES.journeyEnded]);
    expect(stored()).toMatchObject({ activeJourneyId: null, journeys: [{ reportOpened: true }] });
    expect((await store.endJourney('j1', { auto: true })).ok).toBe(false);
    expect(await store.endJourney('j1')).toMatchObject({ ok: true, reportClaimed: false });
  });
});
