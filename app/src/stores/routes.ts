import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

import { type Stop, TRANSPORT_MODES } from '../api/hopwatch-api';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { isPositionStop } from '../journeys/position-stop';

import { useRemindersStore } from './reminders';

export const ROUTES_KEY = 'hopwatch.routes';
/** The storage format this version of the app reads and writes. */
export const ROUTES_VERSION = 1;
export const MAX_ROUTES = 50;
export const MAX_ROUTE_NAME_LENGTH = 60;

/** A stop of a saved route; a stop taken from a journey has no modes. */
export type RouteStop = Stop;

/** A pair of stops kept on the device, valid in both directions; `from` and `to` are the saved direction. */
export interface SavedRoute {
  id: string;
  name: string;
  from: RouteStop;
  to: RouteStop;
}

export interface StoredRoutes {
  version: number;
  routes: SavedRoute[];
}

/** A stop offered for saving: a stop of the planner, or a stop of a journey, which may have no id or modes. */
export interface RouteStopInput {
  id: string | null;
  name: string;
  lat: number;
  lon: number;
  modes?: Stop['modes'];
  time_zone?: string | null;
}

export type SaveRouteResult = 'saved' | 'duplicate' | 'full' | 'readOnly';

/** The default name of a route: its two stops joined by an en dash. */
export function routeName(from: { name: string }, to: { name: string }): string {
  return `${from.name} – ${to.name}`;
}

/** Whether the route's name is the default name in either direction. */
export function hasDefaultName(route: SavedRoute): boolean {
  return route.name === routeName(route.from, route.to) || route.name === routeName(route.to, route.from);
}

/** Whether `route` joins the stops `firstId` and `secondId`, in either direction. */
export function joins(route: SavedRoute, firstId: string, secondId: string): boolean {
  return (
    (route.from.id === firstId && route.to.id === secondId) || (route.from.id === secondId && route.to.id === firstId)
  );
}

/**
 * Whether a route can be saved between these stops: both have an id, neither is a position used as a stop, and they
 * are different stops.
 */
export function canSaveRoute(from: RouteStopInput | null | undefined, to: RouteStopInput | null | undefined): boolean {
  return !!from?.id && !!to?.id && from.id !== to.id && !isPositionStop(from) && !isPositionStop(to);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function toRouteStop(value: unknown): RouteStop | null {
  if (!value || typeof value !== 'object') return null;
  const stop = value as Record<string, unknown>;
  if (!nonEmptyString(stop.id) || !nonEmptyString(stop.name) || !finiteNumber(stop.lat) || !finiteNumber(stop.lon)) {
    return null;
  }
  const modes = Array.isArray(stop.modes)
    ? TRANSPORT_MODES.filter((mode) => (stop.modes as unknown[]).includes(mode))
    : [];
  return {
    id: stop.id,
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    modes,
    ...(nonEmptyString(stop.time_zone) ? { time_zone: stop.time_zone } : {}),
  };
}

function toSavedRoute(value: unknown): SavedRoute | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  if (!nonEmptyString(entry.id) || !nonEmptyString(entry.name)) return null;
  const from = toRouteStop(entry.from);
  const to = toRouteStop(entry.to);
  if (!from || !to || from.id === to.id) return null;
  return { id: entry.id, name: entry.name, from, to };
}

/**
 * The routes of a stored value. Malformed entries, routes between one stop, repeated stop pairs (in either direction)
 * and entries after the 50th are dropped; a value that is not JSON, not an object or without a numeric `version`
 * reads as no routes.
 */
export function parseRoutes(raw: string | null): StoredRoutes {
  const empty: StoredRoutes = { version: ROUTES_VERSION, routes: [] };
  if (raw === null) return empty;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return empty;
  const { version, routes } = value as Record<string, unknown>;
  if (!finiteNumber(version)) return empty;
  const result: SavedRoute[] = [];
  for (const entry of Array.isArray(routes) ? routes : []) {
    const route = toSavedRoute(entry);
    if (!route || result.some((other) => joins(other, route.from.id, route.to.id))) continue;
    result.push(route);
    if (result.length === MAX_ROUTES) break;
  }
  return { version, routes: result };
}

function stopToStore(stop: RouteStopInput): RouteStop {
  return {
    id: stop.id as string,
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    modes: Array.isArray(stop.modes) ? TRANSPORT_MODES.filter((mode) => stop.modes?.includes(mode)) : [],
    ...(stop.time_zone ? { time_zone: stop.time_zone } : {}),
  };
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The saved routes ("My routes"), kept on the device. Every change reads the stored value again, applies the change
 * and writes the result; a change of the value in another tab reloads it.
 */
export const useRoutesStore = defineStore('routes', () => {
  /** The value while device storage is unavailable; the routes then last for the page load. */
  let memory: StoredRoutes | null = null;

  function read(): StoredRoutes {
    const raw = readDeviceValue(ROUTES_KEY);
    return raw === null && memory ? memory : parseRoutes(raw);
  }

  const stored = ref<StoredRoutes>(read());

  const routes = computed(() => stored.value.routes);
  /** The value was written by a newer version of the app; it is shown and never written. */
  const readOnly = computed(() => stored.value.version > ROUTES_VERSION);

  function reload(): void {
    stored.value = read();
  }

  /** Applies `apply` to the routes stored now and writes the result; false when nothing was written. */
  function change(apply: (current: SavedRoute[]) => SavedRoute[] | null): boolean {
    const current = read();
    stored.value = current;
    if (current.version > ROUTES_VERSION) return false;
    const next = apply(current.routes);
    if (!next) return false;
    const value: StoredRoutes = { version: ROUTES_VERSION, routes: next };
    const text = JSON.stringify(value);
    writeDeviceValue(ROUTES_KEY, text);
    memory = readDeviceValue(ROUTES_KEY) === text ? null : value;
    stored.value = value;
    return true;
  }

  /** Saves the route between `from` and `to` first in the list; a route between the same stops is not saved again. */
  function save(from: RouteStopInput, to: RouteStopInput): SaveRouteResult {
    if (!canSaveRoute(from, to)) throw new Error('A route needs two different stops with ids.');
    let result: SaveRouteResult = 'readOnly';
    change((current) => {
      if (current.some((route) => joins(route, from.id as string, to.id as string))) {
        result = 'duplicate';
        return null;
      }
      if (current.length >= MAX_ROUTES) {
        result = 'full';
        return null;
      }
      result = 'saved';
      const route: SavedRoute = {
        id: newId(),
        name: routeName(from, to),
        from: stopToStore(from),
        to: stopToStore(to),
      };
      return [route, ...current];
    });
    return result;
  }

  /** Renames the route; the name is trimmed. */
  function rename(id: string, name: string): boolean {
    const trimmed = name.trim();
    if (!trimmed) return false;
    return change((current) =>
      current.some((route) => route.id === id)
        ? current.map((route) => (route.id === id ? { ...route, name: trimmed } : route))
        : null,
    );
  }

  /** Removes the route and its "Get moving" reminders. */
  function remove(id: string): boolean {
    const removed = change((current) =>
      current.some((route) => route.id === id) ? current.filter((route) => route.id !== id) : null,
    );
    if (removed) useRemindersStore().removeForRoute(id);
    return removed;
  }

  /** Stores the route in the other direction; a route with the default name gets the new default name. */
  function reverse(id: string): boolean {
    return change((current) =>
      current.some((route) => route.id === id)
        ? current.map((route) =>
            route.id === id
              ? {
                  id: route.id,
                  name: route.name === routeName(route.from, route.to) ? routeName(route.to, route.from) : route.name,
                  from: route.to,
                  to: route.from,
                }
              : route,
          )
        : null,
    );
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === ROUTES_KEY) reload();
    });
  }

  return { routes, readOnly, reload, save, rename, remove, reverse };
});
