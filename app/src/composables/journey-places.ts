import type { Stop } from '../api/hopwatch-api';
import { findNearestStop, type Place, type ReversePlace, reversePlaces } from '../api/places';
import { chooseStayZone, type StayDraft } from '../journeys/model';

/** A stop answer of the reverse search within this distance is the clicked place itself (D item 36). */
export const CLICKED_STOP_DISTANCE_M = 50;

/** "Place at 46.0584, 14.5127": the name of a point without a found place. */
export type PointName = (lat: string, lon: string) => string;

function stopOfPlace(place: Place): Stop {
  const stop: Stop = { id: place.id ?? '', name: place.name, lat: place.lat, lon: place.lon, modes: place.modes };
  if (place.time_zone) stop.time_zone = place.time_zone;
  return stop;
}

async function nearestStop(lat: number, lon: number): Promise<Stop | null> {
  try {
    return await findNearestStop(lat, lon);
  } catch {
    return null;
  }
}

/** A stay of a stop; its own stop is the stop itself. */
function stopDraft(place: Place): StayDraft {
  const stop = stopOfPlace(place);
  return {
    name: place.name,
    kind: 'stop',
    lat: place.lat,
    lon: place.lon,
    timeZone: chooseStayZone(place.time_zone),
    stop,
  };
}

/** The stay of a place chosen in "Add a stay": a stop as it is; a town or an address with its nearest stop. */
export async function draftFromPlace(place: Place): Promise<StayDraft> {
  if (place.kind === 'stop' && place.id) return stopDraft(place);
  const stop = await nearestStop(place.lat, place.lon);
  return {
    name: place.name,
    kind: place.kind === 'stop' ? 'point' : place.kind,
    lat: place.lat,
    lon: place.lon,
    timeZone: chooseStayZone(stop?.time_zone, place.time_zone),
    stop,
  };
}

/**
 * The stay of a point on the map or typed coordinates (D item 36): a stop within 50 m; else a point named by the
 * first other place's area, else its name; else "Place at <lat>, <lon>". A point gets the nearest stop.
 */
export async function draftAtPoint(lat: number, lon: number, pointName: PointName): Promise<StayDraft> {
  let answers: ReversePlace[];
  try {
    answers = await reversePlaces(lat, lon);
  } catch {
    answers = [];
  }
  const stop = answers.find(
    (answer) => answer.kind === 'stop' && answer.id && answer.distance_m <= CLICKED_STOP_DISTANCE_M,
  );
  if (stop) return stopDraft(stop);
  const other = answers.find((answer) => answer.kind !== 'stop');
  const nearest = await nearestStop(lat, lon);
  return {
    name: other ? (other.area ?? other.name) : pointName(lat.toFixed(4), lon.toFixed(4)),
    kind: 'point',
    lat,
    lon,
    timeZone: chooseStayZone(nearest?.time_zone, other?.time_zone),
    stop: nearest,
  };
}
