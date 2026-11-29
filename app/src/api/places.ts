import { api, nearbyStops, type Stop, type TransportMode } from './hopwatch-api';

export type PlaceKind = 'stop' | 'place' | 'address';

/** A stop, town or address found by name or position. */
export interface Place {
  kind: PlaceKind;
  /** The stop id for a stop, an id such as `node/862116228` for a place, null for an address. */
  id: string | null;
  name: string;
  /** The area the place lies in, such as "Bled"; null when none is named. */
  area: string | null;
  lat: number;
  lon: number;
  /** IANA zone; null when unknown. */
  time_zone: string | null;
  /** As in `Stop`; empty for places and addresses. */
  modes: TransportMode[];
}

export interface ReversePlace extends Place {
  distance_m: number;
}

/** Stops within this distance of a place are its nearest stop; then the wider radius. */
export const NEAREST_STOP_RADII_M = [1000, 5000] as const;

/** At most 20 places matching `q`, best match first; `bias` orders places near it first. */
export async function searchPlaces(q: string, bias?: { lat: number; lon: number }): Promise<Place[]> {
  const params: Record<string, string | number> = { q };
  if (bias) {
    params.lat = bias.lat;
    params.lon = bias.lon;
  }
  const response = await api.get<Place[]>('/places', { params });
  return response.data;
}

/** At most 5 places nearest to the point, nearest first; stops within 300 m come first. */
export async function reversePlaces(lat: number, lon: number): Promise<ReversePlace[]> {
  const response = await api.get<ReversePlace[]>('/places/reverse', { params: { lat, lon } });
  return response.data;
}

/** The nearest stop within 1000 m of the point, else within 5000 m, else null. */
export async function findNearestStop(lat: number, lon: number): Promise<Stop | null> {
  for (const radius of NEAREST_STOP_RADII_M) {
    const stops = await nearbyStops(lat, lon, radius);
    if (stops.length) {
      const nearest = stops.reduce((best, stop) => (stop.distance_m < best.distance_m ? stop : best));
      const { distance_m: _distance, ...stop } = nearest;
      void _distance;
      return stop;
    }
  }
  return null;
}

const NUMBER = String.raw`[+-]?\d+(?:[.,]\d+)?`;
const POINT_NUMBER = String.raw`[+-]?\d+(?:\.\d+)?`;
const COMMA_NUMBER = String.raw`[+-]?\d+(?:,\d+)?`;
/** Accepted forms of "<lat>, <lon>"; each has the two numbers as groups 1 and 2. */
const COORDINATE_FORMS = [
  // "46,1; 14,2" or "46.1; 14.2"
  new RegExp(String.raw`^(${NUMBER})\s*;\s*(${NUMBER})$`),
  // "46.1, 14.2", "46.1,14.2" or "46.1 14.2"
  new RegExp(String.raw`^(${POINT_NUMBER})\s*(?:,|\s)\s*(${POINT_NUMBER})$`),
  // "46,1 14,2"
  new RegExp(String.raw`^(${COMMA_NUMBER})\s+(${COMMA_NUMBER})$`),
  // "46,1, 14,2": decimal commas on both numbers, a space after the separating comma
  new RegExp(String.raw`^([+-]?\d+,\d+)\s*,\s+([+-]?\d+,\d+)$`),
];

/**
 * Typed coordinates "<lat>, <lon>" in decimal degrees: a point or a comma as the decimal separator, the
 * two numbers separated by ";", "," or spaces ("46.1, 14.2", "46,1; 14,2", "46,1 14,2"); null for other text and for
 * a latitude outside -90..90 or a longitude outside -180..180.
 */
export function parseCoordinates(text: string): { lat: number; lon: number } | null {
  const trimmed = text.trim();
  for (const form of COORDINATE_FORMS) {
    const match = form.exec(trimmed);
    if (!match) continue;
    const lat = Number(match[1].replace(',', '.'));
    const lon = Number(match[2].replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }
  return null;
}
