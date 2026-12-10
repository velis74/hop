import { defineStore } from 'pinia';

import { type Stop, TRANSPORT_MODES, type TransportMode } from '../api/hop-api';
import { readDeviceValue, writeDeviceValue } from '../device-storage';
import { DEFAULT_JOURNEY_SORT, JOURNEY_SORTS, type JourneySort } from '../journeys/journey-filter';
import { THEME_CHOICES, type ThemeChoice } from '../theme';

export const EXPERIENCES = ['simple', 'lively'] as const;
export type Experience = (typeof EXPERIENCES)[number];

const EXPERIENCE_KEY = 'hop.experience';
const NEARBY_MODES_KEY = 'hop.nearbyModes';
const ADDED_STOPS_KEY = 'hop.addedStops';
const FAVOURITE_OPERATORS_KEY = 'hop.favouriteOperators';
const FAVOURITE_OPERATOR_NAMES_KEY = 'hop.favouriteOperatorNames';
const ROUTE_RADIUS_KEY = 'hop.routeRadius';
const THEME_KEY = 'hop.theme';
const JOURNEY_SORT_KEY = 'hop.journeySort';

/** Which saved routes get a card on the start screen: a stop within 10, 30 or 100 km, or the nearest route only. */
export const ROUTE_RADII = ['10', '30', '100', 'nearest'] as const;
export type RouteRadius = (typeof ROUTE_RADII)[number];
export const DEFAULT_ROUTE_RADIUS: RouteRadius = '30';

function storedExperience(): Experience | null {
  const value = readDeviceValue(EXPERIENCE_KEY);
  return (EXPERIENCES as readonly string[]).includes(value ?? '') ? (value as Experience) : null;
}

/** The stored theme choice; a missing or unknown value reads as `system`. */
export function storedTheme(): ThemeChoice {
  const value = readDeviceValue(THEME_KEY);
  return (THEME_CHOICES as readonly string[]).includes(value ?? '') ? (value as ThemeChoice) : 'system';
}

/** The stored route card radius; an unknown value reads as the default. */
function storedRouteRadius(): RouteRadius {
  const value = readDeviceValue(ROUTE_RADIUS_KEY);
  return (ROUTE_RADII as readonly string[]).includes(value ?? '') ? (value as RouteRadius) : DEFAULT_ROUTE_RADIUS;
}

/** The stored order of the journey list; an unknown value reads as the default. */
function storedJourneySort(): JourneySort {
  const value = readDeviceValue(JOURNEY_SORT_KEY);
  return (JOURNEY_SORTS as readonly string[]).includes(value ?? '') ? (value as JourneySort) : DEFAULT_JOURNEY_SORT;
}

/** The stored modes in the order of {@link TRANSPORT_MODES}; unknown values are dropped. */
function storedNearbyModes(): TransportMode[] {
  let value: unknown;
  try {
    value = JSON.parse(readDeviceValue(NEARBY_MODES_KEY) ?? '[]');
  } catch {
    return [];
  }
  return Array.isArray(value) ? TRANSPORT_MODES.filter((mode) => value.includes(mode)) : [];
}

function isStop(value: unknown): value is Stop {
  const stop = value as Partial<Stop> | null;
  return (
    typeof stop?.id === 'string' &&
    typeof stop.name === 'string' &&
    typeof stop.lat === 'number' &&
    typeof stop.lon === 'number'
  );
}

/** The stored added stops by From stop id; malformed entries are dropped. */
function storedAddedStops(): Record<string, Stop[]> {
  let value: unknown;
  try {
    value = JSON.parse(readDeviceValue(ADDED_STOPS_KEY) ?? '{}');
  } catch {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, Stop[]> = {};
  for (const [fromId, stops] of Object.entries(value)) {
    if (!Array.isArray(stops)) continue;
    const valid = stops.filter(isStop).map((stop) => ({
      id: stop.id,
      name: stop.name,
      lat: stop.lat,
      lon: stop.lon,
      modes: Array.isArray(stop.modes) ? TRANSPORT_MODES.filter((mode) => stop.modes.includes(mode)) : [],
      ...(typeof stop.time_zone === 'string' ? { time_zone: stop.time_zone } : {}),
    }));
    if (valid.length) result[fromId] = valid;
  }
  return result;
}

/** The stored favourite operator ids, each once; other values are dropped. */
function storedFavouriteOperators(): string[] {
  let value: unknown;
  try {
    value = JSON.parse(readDeviceValue(FAVOURITE_OPERATORS_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))];
}

/** The stored names of favourite operators by id; entries that are not strings are dropped. */
function storedFavouriteOperatorNames(): Record<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(readDeviceValue(FAVOURITE_OPERATOR_NAMES_KEY) ?? '{}');
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** Preferences kept on this device only. */
export const usePreferencesStore = defineStore('preferences', {
  state: () => ({
    experience: storedExperience(),
    /** Nearby stops served by one of these modes are included in the departures board by default. */
    nearbyModes: storedNearbyModes(),
    /** Stops the user added to the departures board of a From stop, by the From stop's id. */
    addedStops: storedAddedStops(),
    /** Ids of the operators the user marked as favourites. */
    favouriteOperators: storedFavouriteOperators(),
    /** Names of the favourite operators by id, as they were when marked. */
    favouriteOperatorNames: storedFavouriteOperatorNames(),
    /** Which saved routes get a card on the start screen. */
    routeRadius: storedRouteRadius(),
    /** The theme: the system's colour scheme, light or dark. */
    theme: storedTheme(),
    /** The order of the journey list. */
    journeySort: storedJourneySort(),
  }),
  getters: {
    /** The experience in effect; "lively" until the user chooses. */
    effectiveExperience: (state): Experience => state.experience ?? 'lively',
    /** Whether the operator with this id is a favourite; false for null (no operator). */
    isFavouriteOperator:
      (state) =>
      (id: string | null | undefined): boolean =>
        !!id && state.favouriteOperators.includes(id),
  },
  actions: {
    setExperience(experience: Experience): void {
      this.experience = experience;
      writeDeviceValue(EXPERIENCE_KEY, experience);
    },
    setTheme(theme: ThemeChoice): void {
      this.theme = theme;
      writeDeviceValue(THEME_KEY, theme);
    },
    setJourneySort(sort: JourneySort): void {
      this.journeySort = sort;
      writeDeviceValue(JOURNEY_SORT_KEY, sort);
    },
    setRouteRadius(radius: RouteRadius): void {
      this.routeRadius = radius;
      writeDeviceValue(ROUTE_RADIUS_KEY, radius);
    },
    setNearbyModes(modes: TransportMode[]): void {
      this.nearbyModes = TRANSPORT_MODES.filter((mode) => modes.includes(mode));
      writeDeviceValue(NEARBY_MODES_KEY, JSON.stringify(this.nearbyModes));
    },
    addStop(fromId: string, stop: Stop): void {
      const stops = (this.addedStops[fromId] ?? []).filter((other) => other.id !== stop.id);
      const { id, name, lat, lon, modes } = stop;
      this.addedStops = { ...this.addedStops, [fromId]: [...stops, { id, name, lat, lon, modes }] };
      writeDeviceValue(ADDED_STOPS_KEY, JSON.stringify(this.addedStops));
    },
    /** Marks or unmarks the operator; `name` is kept so the settings can list it while the API does not. */
    setFavouriteOperator(id: string, favourite: boolean, name?: string): void {
      const others = this.favouriteOperators.filter((other) => other !== id);
      this.favouriteOperators = favourite ? [...others, id] : others;
      const names = Object.fromEntries(Object.entries(this.favouriteOperatorNames).filter(([other]) => other !== id));
      this.favouriteOperatorNames = favourite && name ? { ...names, [id]: name } : names;
      writeDeviceValue(FAVOURITE_OPERATORS_KEY, JSON.stringify(this.favouriteOperators));
      writeDeviceValue(FAVOURITE_OPERATOR_NAMES_KEY, JSON.stringify(this.favouriteOperatorNames));
    },
    removeStop(fromId: string, stopId: string): void {
      const { [fromId]: stops = [], ...others } = this.addedStops;
      const remaining = stops.filter((stop) => stop.id !== stopId);
      this.addedStops = remaining.length ? { ...others, [fromId]: remaining } : others;
      writeDeviceValue(ADDED_STOPS_KEY, JSON.stringify(this.addedStops));
    },
  },
});
