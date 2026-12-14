import type { LocationQueryRaw, RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router';

/** The `return` query value of details opened from the Overview: their Back returns to the Overview. */
export const RETURN_TO_OVERVIEW = 'overview';

function fromOverview(route: Pick<RouteLocationNormalizedLoaded, 'name'>): LocationQueryRaw {
  return route.name === 'home' ? { return: RETURN_TO_OVERVIEW } : {};
}

/** The details of the ride `tripId`, opened from `current`; opened from the Overview, they return there. */
export function rideLocation(
  current: Pick<RouteLocationNormalizedLoaded, 'name'>,
  tripId: string,
  query: LocationQueryRaw = {},
): RouteLocationRaw {
  return { name: 'ride', params: { tripId }, query: { ...query, ...fromOverview(current) } };
}

/** The details of a journey (`?id=`), opened from `current`; opened from the Overview, they return there. */
export function journeyLocation(
  current: Pick<RouteLocationNormalizedLoaded, 'name'>,
  query: LocationQueryRaw = {},
): RouteLocationRaw {
  return { name: 'journey', query: { ...query, ...fromOverview(current) } };
}
