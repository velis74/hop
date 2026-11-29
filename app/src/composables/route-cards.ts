import type { RouteRadius } from '../stores/preferences';
import type { SavedRoute } from '../stores/routes';

import type { Coordinates } from './use-geolocation';

/** At most this many route cards are shown with a position. */
export const MAX_ROUTE_CARDS = 3;
/** At most this many connections are listed on a card. */
export const MAX_CARD_CONNECTIONS = 3;
/** The cards wait this long (ms) for the position; then they are chosen as without one until it arrives. */
export const CARD_POSITION_WAIT_MS = 10000;

const EARTH_RADIUS_KM = 6371.0088;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance between two points, in km. */
export function distanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A route shown as a card: `reversed` when the card runs from the route's `to` stop to its `from` stop. */
export interface RouteCardChoice {
  route: SavedRoute;
  reversed: boolean;
}

export interface RouteCardSelection {
  cards: RouteCardChoice[];
  /** A position is known and no route has a stop within the radius. */
  noneWithin: boolean;
}

/**
 * The routes shown as cards. Without a position: every route in the stored order and the saved direction. With one:
 * the routes with a stop within `radius` km (or only the nearest route), nearest first, at most
 * {@link MAX_ROUTE_CARDS}, each from its nearer stop; equal distances keep the stored order.
 */
export function chooseRouteCards(
  routes: readonly SavedRoute[],
  position: Coordinates | null,
  radius: RouteRadius,
): RouteCardSelection {
  if (!position) return { cards: routes.map((route) => ({ route, reversed: false })), noneWithin: false };
  const measured = routes.map((route, index) => {
    const fromKm = distanceKm(position, route.from);
    const toKm = distanceKm(position, route.to);
    return { route, index, reversed: toKm < fromKm, distance: Math.min(fromKm, toKm) };
  });
  measured.sort((a, b) => a.distance - b.distance || a.index - b.index);
  const limit = radius === 'nearest' ? Infinity : Number(radius);
  const chosen = measured
    .filter((entry) => entry.distance <= limit)
    .slice(0, radius === 'nearest' ? 1 : MAX_ROUTE_CARDS)
    .map(({ route, reversed }) => ({ route, reversed }));
  return { cards: chosen, noneWithin: routes.length > 0 && chosen.length === 0 };
}
