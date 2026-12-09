import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';

import { AREA_RANGE, darkColour, darkMapStyle, LINE_RANGE, parseColour } from './dark-map-style';
import { contrastRatio, MAP_PALETTES } from './journey-map-style';

function hex(rgba: string): string {
  const [r, g, b] = rgba
    .match(/\d+(\.\d+)?/gu)!
    .slice(0, 3)
    .map(Number);
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

const STYLE: StyleSpecification = {
  version: 8,
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet' } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
    { id: 'relief', type: 'raster', source: 'openmaptiles', paint: { 'raster-opacity': 0.5 } },
    {
      id: 'road',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      paint: {
        'line-color': ['interpolate', ['linear'], ['zoom'], 5, 'hsl(0,0%,100%)', 12, 'rgba(255,255,255,0.7)'],
        'line-width': 2,
      },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': { stops: [[5, '#a0c8f0']] } as never, 'fill-opacity': 0.9 },
    },
    {
      id: 'label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      layout: { 'text-field': '{name}' },
      paint: { 'text-color': '#999', 'text-halo-color': 'white' },
    },
    {
      id: 'wetland',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      paint: { 'fill-pattern': 'wetland_bg_11', 'fill-opacity': 0.8 },
    },
    {
      id: 'by-class',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      paint: { 'line-color': ['match', ['get', 'white'], 'white', '#ffffff', 'black', '#000000', 'transparent'] },
    },
  ],
};

describe('darkMapStyle', () => {
  it('reads the colour forms of the map styles', () => {
    expect(parseColour('#fea')).toEqual({ r: 255, g: 238, b: 170, a: 1 });
    expect(parseColour('#74aee9')).toEqual({ r: 116, g: 174, b: 233, a: 1 });
    expect(parseColour('rgba(255,255,255,0.7)')).toEqual({ r: 255, g: 255, b: 255, a: 0.7 });
    expect(parseColour('rgb(236, 238, 204)')).toEqual({ r: 236, g: 238, b: 204, a: 1 });
    expect(parseColour('hsla(0,0%,50%,0.5)')).toMatchObject({ a: 0.5 });
    expect(parseColour('hsl(0,0%,100%)')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColour('white')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColour('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColour('red')).toBeNull();
    expect(parseColour('linear')).toBeNull();
    expect(parseColour('{name}')).toBeNull();
  });

  it('turns light colours dark and dark ones light, keeping the hue and the alpha', () => {
    const land = darkColour(parseColour('#f8f4f0')!, AREA_RANGE);
    expect(land).toBe('rgba(31, 27, 23, 1)');
    expect(hex(land)).toBe(MAP_PALETTES.dark.tile);
    const text = hex(darkColour(parseColour('#333')!, LINE_RANGE));
    expect(contrastRatio(text, MAP_PALETTES.dark.tile)).toBeGreaterThanOrEqual(4.5);
    const water = darkColour(parseColour('#a0c8f0')!, AREA_RANGE).match(/\d+/gu)!.map(Number);
    expect(water[2]).toBeGreaterThan(water[0]);
    expect(darkColour(parseColour('rgba(255,255,255,0.7)')!, LINE_RANGE)).toMatch(/, 0\.7\)$/u);
  });

  it('turns every paint colour dark, also in expressions and zoom stops, and keeps everything else', () => {
    const dark = darkMapStyle(STYLE);
    const layer = (id: string) => dark.layers.find((entry) => entry.id === id) as { paint: Record<string, unknown> };

    expect(dark.sources).toBe(STYLE.sources);
    expect(layer('background').paint['background-color']).toBe('rgba(31, 27, 23, 1)');
    const road = layer('road').paint['line-color'] as unknown[];
    expect(road.slice(0, 4)).toEqual(['interpolate', ['linear'], ['zoom'], 5]);
    expect(parseColour(road[4] as string)).not.toEqual(parseColour('hsl(0,0%,100%)'));
    expect(layer('road').paint['line-width']).toBe(2);
    const stops = (layer('water').paint['fill-color'] as { stops: [number, string][] }).stops;
    expect(stops[0][0]).toBe(5);
    expect(stops[0][1]).not.toBe('#a0c8f0');
    expect(layer('water').paint['fill-opacity']).toBe(0.9);
    // Labels: grey text turns light, the white halo dark, close to the land; the text keeps 4.5:1 against both.
    const label = layer('label').paint;
    const text = hex(label['text-color'] as string);
    const halo = hex(label['text-halo-color'] as string);
    expect(contrastRatio(text, halo)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(text, MAP_PALETTES.dark.tile)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(halo, MAP_PALETTES.dark.tile)).toBeLessThan(1.2);
    // A light sprite pattern gives way to its colour turned dark.
    const wetland = layer('wetland').paint;
    expect(wetland['fill-pattern']).toBeUndefined();
    expect(wetland['fill-opacity']).toBe(0.8);
    expect(contrastRatio(hex(wetland['fill-color'] as string), MAP_PALETTES.dark.tile)).toBeLessThan(1.5);
    // Property names and match labels are data: only the outputs and the fallback turn dark.
    const byClass = layer('by-class').paint['line-color'] as string[];
    expect(byClass.slice(0, 3)).toEqual(['match', ['get', 'white'], 'white']);
    expect(byClass[4]).toBe('black');
    expect(byClass[3]).not.toBe('#ffffff');
    expect(byClass[6]).toMatch(/, 0\)$/u);
    // The relief raster is inverted and dimmed.
    expect(layer('relief').paint).toMatchObject({ 'raster-opacity': 0.5, 'raster-brightness-max': 0 });
    expect(darkMapStyle(STYLE).layers).toHaveLength(STYLE.layers.length);
  });
});
