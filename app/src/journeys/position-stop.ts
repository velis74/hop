import type { Stop } from '../api/hopwatch-api';

const POSITION_PREFIX = 'position:';

/**
 * A planner "From" that is a position, not a stop: a stay without a stop. The planner shows it by `name` and plans
 * from its coordinates (`from_lat`, `from_lon`).
 */
export function positionStop(name: string, lat: number, lon: number, timeZone?: string): Stop {
  return {
    id: `${POSITION_PREFIX}${lat.toFixed(5)},${lon.toFixed(5)}`,
    name,
    lat,
    lon,
    modes: [],
    ...(timeZone ? { time_zone: timeZone } : {}),
  };
}

/** Whether `stop` is a position made by {@link positionStop}. */
export function isPositionStop(stop: { id: string | null } | null | undefined): boolean {
  return !!stop?.id?.startsWith(POSITION_PREFIX);
}
