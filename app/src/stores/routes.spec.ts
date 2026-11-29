import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransportMode } from '../api/hopwatch-api';

import { MAX_ROUTES, parseRoutes, ROUTES_KEY, type SavedRoute, useRoutesStore } from './routes';

const LJUBLJANA = {
  id: 'ijpp_1122804',
  name: 'Ljubljana',
  lat: 46.058509,
  lon: 14.512924,
  modes: ['rail', 'bus'] as TransportMode[],
  time_zone: 'Europe/Ljubljana',
};
const KRANJ = { id: 'ijpp_1122811', name: 'Kranj', lat: 46.238955, lon: 14.348073, modes: ['rail'] as TransportMode[] };
const LESCE = {
  id: 'ijpp_1122816',
  name: 'Lesce-Bled',
  lat: 46.360324,
  lon: 14.157865,
  modes: ['rail'] as TransportMode[],
};

function route(id: string, name: string, from: object, to: object): object {
  return { id, name, from, to };
}

function seed(value: unknown, raw = false): void {
  window.localStorage.setItem(ROUTES_KEY, raw ? (value as string) : JSON.stringify(value));
}

function stored(): { version: number; routes: SavedRoute[] } {
  return JSON.parse(window.localStorage.getItem(ROUTES_KEY) ?? 'null');
}

function farRoutes(count: number): object[] {
  return Array.from({ length: count }, (_, index) =>
    route(
      `far-${index}`,
      `Far ${index} A – Far ${index} B`,
      { id: `far_${index}_a`, name: `Far ${index} A`, lat: 40, lon: 10 },
      { id: `far_${index}_b`, name: `Far ${index} B`, lat: 40, lon: 10.05 },
    ),
  );
}

describe('parseRoutes', () => {
  it('reads unparseable JSON, a value that is not an object and a missing version as no routes', () => {
    for (const raw of [null, '{oops', '[]', '"text"', '{"routes": []}', '{"version": "1", "routes": []}']) {
      expect(parseRoutes(raw)).toEqual({ version: 1, routes: [] });
    }
  });

  it('drops malformed entries and keeps the valid ones', () => {
    const value = {
      version: 1,
      routes: [
        { id: 'no-name', from: LJUBLJANA, to: KRANJ },
        route('no-lat', 'x', { ...LJUBLJANA, lat: undefined }, KRANJ),
        route('bad-lon', 'x', LJUBLJANA, { ...KRANJ, lon: 'east' }),
        route('infinite-lon', 'x', LJUBLJANA, { ...KRANJ, lon: Infinity }),
        route('no-id', 'x', { ...LJUBLJANA, id: undefined }, KRANJ),
        route('no-stop-name', 'x', { ...LJUBLJANA, name: '' }, KRANJ),
        route('same-stop', 'x', LJUBLJANA, LJUBLJANA),
        route('ok', 'Ljubljana – Kranj', LJUBLJANA, KRANJ),
        route('repeated', 'Kranj – Ljubljana', KRANJ, LJUBLJANA),
        route('no-modes', 'Kranj – Lesce-Bled', KRANJ, { ...LESCE, modes: undefined }),
        route('', 'empty id', LESCE, LJUBLJANA),
      ],
    };
    const result = parseRoutes(JSON.stringify(value));
    expect(result.routes.map((entry) => entry.id)).toEqual(['ok', 'no-modes']);
    expect(result.routes[1].to.modes).toEqual([]);
    expect(result.routes[0].from).toEqual(LJUBLJANA);
    expect(result.routes[0].to).not.toHaveProperty('time_zone');
  });

  it('drops unknown modes and keeps at most 50 routes', () => {
    const result = parseRoutes(
      JSON.stringify({
        version: 1,
        routes: [route('r', 'n', { ...LJUBLJANA, modes: ['rail', 'boat'] }, KRANJ), ...farRoutes(MAX_ROUTES)],
      }),
    );
    expect(result.routes).toHaveLength(MAX_ROUTES);
    expect(result.routes[0].from.modes).toEqual(['rail']);
    expect(result.routes.at(-1)?.id).toBe(`far-${MAX_ROUTES - 2}`);
  });

  it('keeps the version of a newer format', () => {
    const result = parseRoutes(JSON.stringify({ version: 2, routes: [route('r', 'n', LJUBLJANA, KRANJ)] }));
    expect(result.version).toBe(2);
    expect(result.routes).toHaveLength(1);
  });
});

describe('useRoutesStore', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('saves a new route first, named after its stops, with the modes of the stops', () => {
    seed({ version: 1, routes: [route('old', 'Kranj – Lesce-Bled', KRANJ, LESCE)] });
    const routes = useRoutesStore();
    expect(routes.save(LJUBLJANA, KRANJ)).toBe('saved');
    const value = stored();
    expect(value.version).toBe(1);
    expect(value.routes.map((entry) => entry.name)).toEqual(['Ljubljana – Kranj', 'Kranj – Lesce-Bled']);
    expect(value.routes[0].id).not.toBe('');
    expect(value.routes[0].from).toEqual(LJUBLJANA);
    expect(routes.routes[0].name).toBe('Ljubljana – Kranj');
  });

  it('stores a journey stop without modes or time zone with empty modes', () => {
    const routes = useRoutesStore();
    routes.save({ id: 'a', name: 'A', lat: 1, lon: 2 }, { id: 'b', name: 'B', lat: 3, lon: 4, time_zone: null });
    expect(stored().routes[0].from).toEqual({ id: 'a', name: 'A', lat: 1, lon: 2, modes: [] });
    expect(stored().routes[0].to).toEqual({ id: 'b', name: 'B', lat: 3, lon: 4, modes: [] });
  });

  it('refuses a route between the same stops in either direction', () => {
    const routes = useRoutesStore();
    routes.save(LJUBLJANA, KRANJ);
    expect(routes.save(LJUBLJANA, KRANJ)).toBe('duplicate');
    expect(routes.save(KRANJ, LJUBLJANA)).toBe('duplicate');
    expect(stored().routes).toHaveLength(1);
  });

  it('refuses a 51st route, but reports a duplicate first', () => {
    seed({ version: 1, routes: [route('lj-le', 'Ljubljana – Lesce-Bled', LJUBLJANA, LESCE), ...farRoutes(49)] });
    const routes = useRoutesStore();
    expect(routes.save(LJUBLJANA, KRANJ)).toBe('full');
    expect(routes.save(LESCE, LJUBLJANA)).toBe('duplicate');
    expect(stored().routes).toHaveLength(50);
    routes.remove('far-3');
    expect(routes.save(LJUBLJANA, KRANJ)).toBe('saved');
    expect(stored().routes).toHaveLength(50);
  });

  it('applies a change to the value stored by another tab', () => {
    const routes = useRoutesStore();
    routes.save(LJUBLJANA, KRANJ);
    const other = stored();
    seed({ ...other, routes: [route('tab-b', 'Kranj – Lesce-Bled', KRANJ, LESCE), ...other.routes] });
    routes.save(LJUBLJANA, LESCE);
    expect(stored().routes.map((entry) => entry.name)).toEqual([
      'Ljubljana – Lesce-Bled',
      'Kranj – Lesce-Bled',
      'Ljubljana – Kranj',
    ]);
  });

  it('reloads the routes on a storage event', () => {
    const routes = useRoutesStore();
    seed({ version: 1, routes: [route('r', 'Commute', LJUBLJANA, KRANJ)] });
    window.dispatchEvent(new StorageEvent('storage', { key: ROUTES_KEY }));
    expect(routes.routes.map((entry) => entry.name)).toEqual(['Commute']);
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(routes.routes).toHaveLength(1);
  });

  it('renames a route with the trimmed name and refuses an empty one', () => {
    seed({ version: 1, routes: [route('r6', 'Commute', LJUBLJANA, KRANJ)] });
    const routes = useRoutesStore();
    expect(routes.rename('r6', '  Work  ')).toBe(true);
    expect(stored().routes[0].name).toBe('Work');
    expect(routes.rename('r6', '   ')).toBe(false);
    expect(routes.rename('missing', 'Name')).toBe(false);
    expect(stored().routes[0].name).toBe('Work');
  });

  it('removes a route', () => {
    seed({ version: 1, routes: [route('r6', 'Commute', LJUBLJANA, KRANJ), route('r2', 'x', KRANJ, LESCE)] });
    const routes = useRoutesStore();
    routes.remove('r6');
    expect(stored().routes.map((entry) => entry.id)).toEqual(['r2']);
    expect(routes.routes.map((entry) => entry.id)).toEqual(['r2']);
  });

  it('reverses a route and renames it only when it has the default name', () => {
    seed({
      version: 1,
      routes: [route('r1', 'Kranj – Ljubljana', KRANJ, LJUBLJANA), route('r6', 'Commute', LJUBLJANA, KRANJ)],
    });
    const routes = useRoutesStore();
    routes.reverse('r1');
    routes.reverse('r6');
    const [r1, r6] = stored().routes;
    expect([r1.from.id, r1.to.id, r1.name]).toEqual([LJUBLJANA.id, KRANJ.id, 'Ljubljana – Kranj']);
    expect([r6.from.id, r6.to.id, r6.name]).toEqual([KRANJ.id, LJUBLJANA.id, 'Commute']);
  });

  it('never writes routes of a newer version', () => {
    const raw = JSON.stringify({ version: 2, routes: [route('r6', 'Commute', LJUBLJANA, KRANJ)], extra: true });
    seed(raw, true);
    const routes = useRoutesStore();
    expect(routes.readOnly).toBe(true);
    expect(routes.routes).toHaveLength(1);
    expect(routes.save(LJUBLJANA, LESCE)).toBe('readOnly');
    expect(routes.rename('r6', 'Work')).toBe(false);
    expect(routes.remove('r6')).toBe(false);
    expect(routes.reverse('r6')).toBe(false);
    expect(window.localStorage.getItem(ROUTES_KEY)).toBe(raw);
  });

  it('keeps the routes for the page load without device storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const routes = useRoutesStore();
    expect(routes.save(LJUBLJANA, KRANJ)).toBe('saved');
    expect(routes.save(LJUBLJANA, LESCE)).toBe('saved');
    expect(routes.save(KRANJ, LJUBLJANA)).toBe('duplicate');
    expect(routes.routes.map((entry) => entry.name)).toEqual(['Ljubljana – Lesce-Bled', 'Ljubljana – Kranj']);
  });
});
