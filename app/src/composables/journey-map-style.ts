import type { Feature, FeatureCollection, LineString } from 'geojson';

import { routeStays } from '../journeys/model';
import type { ConnectionLeg, Journey, Section, Stay } from '../journeys/types';

import type { LonLat } from './use-map-base';

/** Colours of the map's lines and markers (D item 29), the casing under every line and the tiles' background. */
export interface MapPalette {
  rail: string;
  bus: string;
  tram: string;
  other: string;
  /** Walk legs, walk and hike sections, other-transport sections. */
  walk: string;
  missing: string;
  alternative: string;
  /** Main stay markers. */
  stay: string;
  /** The numbers on main stay markers. */
  stayText: string;
  casing: string;
  tile: string;
}

/** The palette on the light tiles (`light`) and on the dark tiles (`dark`). */
export const MAP_PALETTES: Record<'light' | 'dark', MapPalette> = {
  light: {
    rail: '#1565c0',
    bus: '#2e7d32',
    tram: '#c62828',
    other: '#6a1b9a',
    walk: '#424242',
    missing: '#b71c1c',
    alternative: '#e65100',
    stay: '#0d47a1',
    stayText: '#ffffff',
    casing: '#ffffff',
    tile: '#f8f4f0',
  },
  dark: {
    rail: '#64b5f6',
    bus: '#81c784',
    tram: '#ef9a9a',
    other: '#ce93d8',
    walk: '#bdbdbd',
    missing: '#ff8a80',
    alternative: '#ffb74d',
    stay: '#90caf9',
    stayText: '#0d1b2a',
    casing: '#000000',
    tile: '#0c0c0c',
  },
};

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

function mainSectionLines(
  section: Section,
  from: Stay,
  to: Stay,
  colours: MapPalette,
): Feature<LineString, JourneyLineProperties>[] {
  const transport = section.transport;
  const straight = [point(from), point(to)];
  const base = { alternativeId: null };
  if (!transport) return [line(straight, { ...base, style: 'missing', colour: colours.missing })];
  if (transport.kind === 'other') {
    return [line(straight, { ...base, style: 'otherTransport', colour: colours.walk })];
  }
  if (transport.kind !== 'connection') {
    return [line(straight, { ...base, style: 'walk', colour: colours.walk })];
  }
  return transport.legs.map((leg) =>
    leg.kind === 'walk'
      ? line(legPoints(leg), { ...base, style: 'walk', colour: colours.walk })
      : line(legPoints(leg), { ...base, style: 'ride', colour: colours[leg.mode] }),
  );
}

/** The lines of the journey map: every main section by its transport, every alternative's sections in orange. */
export function journeyMapLines(
  journey: Journey,
  colours: MapPalette = MAP_PALETTES.light,
): FeatureCollection<LineString, JourneyLineProperties> {
  const features: Feature<LineString, JourneyLineProperties>[] = [];
  const stays = new Map(journey.stays.map((stay) => [stay.id, stay]));
  for (const section of journey.sections) {
    const from = stays.get(section.fromStayId);
    const to = stays.get(section.toStayId);
    if (from && to) features.push(...mainSectionLines(section, from, to, colours));
  }
  for (const alternative of journey.alternatives) {
    const route = routeStays(journey, { kind: 'alternative', alternativeId: alternative.id });
    const byId = new Map(route.map((stay) => [stay.id, stay]));
    const properties: JourneyLineProperties = {
      style: 'alternative',
      colour: colours.alternative,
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
