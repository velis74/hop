import type { LocationQueryRaw, RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router';

/** The `return` query value of details opened from the Overview: their Back returns to the Overview. */
export const RETURN_TO_OVERVIEW = 'overview';

/** Whether `route` is the Plan page or one of its details. */
export function isPlanRoute(route: Pick<RouteLocationNormalizedLoaded, 'path'>): boolean {
  return route.path === '/plan' || route.path.startsWith('/plan/');
}

function fromOverview(route: Pick<RouteLocationNormalizedLoaded, 'name'>): LocationQueryRaw {
  return route.name === 'home' ? { return: RETURN_TO_OVERVIEW } : {};
}

/**
 * The details of the ride `tripId`, opened from `current`: under Plan while Plan is shown, else under Departures.
 * Opened from the Overview, the details return there.
 */
export function rideLocation(
  current: Pick<RouteLocationNormalizedLoaded, 'name' | 'path'>,
  tripId: string,
  query: LocationQueryRaw = {},
): RouteLocationRaw {
  return {
    name: isPlanRoute(current) ? 'planRide' : 'ride',
    params: { tripId },
    query: { ...query, ...fromOverview(current) },
  };
}

/** The details of a journey (`?id=`), opened from `current`; opened from the Overview, they return there. */
export function journeyLocation(
  current: Pick<RouteLocationNormalizedLoaded, 'name'>,
  query: LocationQueryRaw = {},
): RouteLocationRaw {
  return { name: 'journey', query: { ...query, ...fromOverview(current) } };
}
