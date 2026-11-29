import type { Feature, FeatureCollection, LineString } from 'geojson';

import { routeStays } from '../journeys/model';
import type { ConnectionLeg, Journey, Section, Stay } from '../journeys/types';

import type { LonLat } from './use-map-base';

/** Colours of the journey map's lines and markers (D item 29). */
export const JOURNEY_MAP_COLOURS = {
  rail: '#1565c0',
  bus: '#2e7d32',
  tram: '#c62828',
  other: '#6a1b9a',
  /** Walk legs, walk and hike sections, other-transport sections. */
  walk: '#424242',
  missing: '#b71c1c',
  alternative: '#e65100',
  /** Main stay markers. */
  stay: '#0d47a1',
} as const;

/** The white casing under every line. */
export const CASING_COLOUR = '#ffffff';
/** The background of the map's tiles; the tiles are the same in the light and the dark theme. */
export const TILE_BACKGROUND = '#f8f4f0';

/** How a line is drawn: its legend item. */
export type JourneyLineStyle = 'ride' | 'walk' | 'otherTransport' | 'missing' | 'alternative';

/** Dash patterns in line widths; a solid line has none. */
export const LINE_DASHES: Record<JourneyLineStyle, number[] | null> = {
  ride: null,
  otherTransport: null,
  walk: [1.5, 1.5],
  missing: [0.2, 1.8],
  alternative: [3, 1.5],
};

export interface JourneyLineProperties {
  style: JourneyLineStyle;
  colour: string;
  /** The alternative the line belongs to. */
  alternativeId: string | null;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function point(place: { lat: number; lon: number }): LonLat {
  return [place.lon, place.lat];
}

function legPoints(leg: ConnectionLeg): LonLat[] {
  if (leg.kind === 'ride' && leg.geometry.length > 1) return leg.geometry.map(([lat, lon]): LonLat => [lon, lat]);
  return [point(leg.from), point(leg.to)];
}

function line(points: LonLat[], properties: JourneyLineProperties): Feature<LineString, JourneyLineProperties> {
  return { type: 'Feature', properties, geometry: { type: 'LineString', coordinates: points } };
}

function mainSectionLines(section: Section, from: Stay, to: Stay): Feature<LineString, JourneyLineProperties>[] {
  const transport = section.transport;
  const straight = [point(from), point(to)];
  const base = { alternativeId: null };
  if (!transport) return [line(straight, { ...base, style: 'missing', colour: JOURNEY_MAP_COLOURS.missing })];
  if (transport.kind === 'other') {
    return [line(straight, { ...base, style: 'otherTransport', colour: JOURNEY_MAP_COLOURS.walk })];
  }
  if (transport.kind !== 'connection') {
    return [line(straight, { ...base, style: 'walk', colour: JOURNEY_MAP_COLOURS.walk })];
  }
  return transport.legs.map((leg) =>
    leg.kind === 'walk'
      ? line(legPoints(leg), { ...base, style: 'walk', colour: JOURNEY_MAP_COLOURS.walk })
      : line(legPoints(leg), { ...base, style: 'ride', colour: JOURNEY_MAP_COLOURS[leg.mode] }),
  );
}

/** The lines of the journey map: every main section by its transport, every alternative's sections in orange. */
export function journeyMapLines(journey: Journey): FeatureCollection<LineString, JourneyLineProperties> {
  const features: Feature<LineString, JourneyLineProperties>[] = [];
  const stays = new Map(journey.stays.map((stay) => [stay.id, stay]));
  for (const section of journey.sections) {
    const from = stays.get(section.fromStayId);
    const to = stays.get(section.toStayId);
    if (from && to) features.push(...mainSectionLines(section, from, to));
  }
  for (const alternative of journey.alternatives) {
    const route = routeStays(journey, { kind: 'alternative', alternativeId: alternative.id });
    const byId = new Map(route.map((stay) => [stay.id, stay]));
    const properties: JourneyLineProperties = {
      style: 'alternative',
      colour: JOURNEY_MAP_COLOURS.alternative,
      alternativeId: alternative.id,
    };
    for (const section of alternative.sections) {
      const from = byId.get(section.fromStayId);
      const to = byId.get(section.toStayId);
      if (!from || !to) continue;
      if (section.transport?.kind === 'connection') {
        features.push(...section.transport.legs.map((leg) => line(legPoints(leg), properties)));
      } else {
        features.push(line([point(from), point(to)], properties));
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

/** The points the view fits: every main and alternative stay. */
export function journeyMapPoints(journey: Journey): LonLat[] {
  return [...journey.stays, ...journey.alternatives.flatMap((alternative) => alternative.stays)].map(point);
}
