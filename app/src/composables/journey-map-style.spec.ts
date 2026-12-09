import { describe, expect, it } from 'vitest';

import { alternative, connection, journey, ride, stay, walk } from '../journeys/test-data';

import { contrastRatio, journeyMapLines, journeyMapPoints, LINE_DASHES, MAP_PALETTES } from './journey-map-style';

const JOURNEY_MAP_COLOURS = MAP_PALETTES.light;
const LINE_COLOURS = (['light', 'dark'] as const).flatMap((tiles) =>
  (['rail', 'bus', 'tram', 'other', 'walk', 'missing', 'alternative', 'stay'] as const).map(
    (name) => [tiles, name, MAP_PALETTES[tiles][name]] as const,
  ),
);

describe('journey map style', () => {
  it.each(LINE_COLOURS)(
    'on the %s tiles gives %s a contrast of at least 3:1 against the casing and the tile background (WCAG 1.4.11)',
    (tiles, _name, colour) => {
      expect(contrastRatio(colour, MAP_PALETTES[tiles].casing)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(colour, MAP_PALETTES[tiles].tile)).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(['light', 'dark'] as const)(
    'gives the stay numbers on the %s tiles a contrast of at least 4.5:1',
    (tiles) => {
      expect(contrastRatio(MAP_PALETTES[tiles].stayText, MAP_PALETTES[tiles].stay)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('colours the lines with the palette it is given', () => {
    const value = journey([stay('ljubljana'), stay('kranj')], [null]);

    expect(journeyMapLines(value, MAP_PALETTES.dark).features[0].properties.colour).toBe(MAP_PALETTES.dark.missing);
  });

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
