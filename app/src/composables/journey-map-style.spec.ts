import { describe, expect, it } from 'vitest';

import { alternative, connection, journey, ride, stay, walk } from '../journeys/test-data';

import {
  CASING_COLOUR,
  contrastRatio,
  JOURNEY_MAP_COLOURS,
  journeyMapLines,
  journeyMapPoints,
  LINE_DASHES,
  TILE_BACKGROUND,
} from './journey-map-style';

describe('journey map style', () => {
  it.each(Object.entries(JOURNEY_MAP_COLOURS))(
    'gives %s a contrast of at least 3:1 against white and the tile background (WCAG 1.4.11)',
    (_name, colour) => {
      expect(contrastRatio(colour, CASING_COLOUR)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(colour, TILE_BACKGROUND)).toBeGreaterThanOrEqual(3);
    },
  );

  it('computes the WCAG contrast ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('tells line styles apart by dash pattern as well as colour', () => {
    expect(LINE_DASHES.ride).toBeNull();
    expect(LINE_DASHES.otherTransport).toBeNull();
    const dashed = [LINE_DASHES.walk, LINE_DASHES.missing, LINE_DASHES.alternative].map((dash) => JSON.stringify(dash));
    expect(new Set(dashed).size).toBe(3);
  });

  it('draws each main section by its transport and every alternative section in orange', () => {
    const legs = connection(
      walk('ljubljana', 'ljubljana', 1),
      ride('r1', 'ljubljana', 'kranj', '08:05', '08:35', {
        mode: 'bus',
        geometry: [
          [46.0586, 14.513],
          [46.1, 14.45],
          [46.23614, 14.35536],
        ],
      }),
    );
    const value = journey(
      [stay('ljubljana'), stay('kranj'), stay('lesce'), stay('bled')],
      [legs, null, { kind: 'other', description: 'Car share', departure: '', arrival: '' }],
      { alternatives: [alternative('a1', 'ljubljana', 'lesce', [stay('radovljica')])] },
    );

    const features = journeyMapLines(value).features;

    expect(features.map((feature) => [feature.properties.style, feature.properties.colour])).toEqual([
      ['walk', JOURNEY_MAP_COLOURS.walk],
      ['ride', JOURNEY_MAP_COLOURS.bus],
      ['missing', JOURNEY_MAP_COLOURS.missing],
      ['otherTransport', JOURNEY_MAP_COLOURS.walk],
      ['alternative', JOURNEY_MAP_COLOURS.alternative],
      ['alternative', JOURNEY_MAP_COLOURS.alternative],
    ]);
    // A ride with a path follows it in `[lon, lat]`; a section without one is a straight line between its stays.
    expect(features[1].geometry.coordinates).toEqual([
      [14.513, 46.0586],
      [14.45, 46.1],
      [14.35536, 46.23614],
    ]);
    expect(features[2].geometry.coordinates).toEqual([
      [14.35536, 46.23614],
      [14.15745, 46.35993],
    ]);
    expect(features[4].properties.alternativeId).toBe('a1');
    expect(journeyMapPoints(value)).toHaveLength(5);
  });

  it('draws a walk or hike section as a straight walk line', () => {
    const value = journey(
      [stay('lesce'), stay('bled')],
      [{ kind: 'hike', description: null, departure: null, arrival: null }],
    );

    const [line] = journeyMapLines(value).features;

    expect(line.properties.style).toBe('walk');
    expect(line.geometry.coordinates).toHaveLength(2);
  });
});
