import type { StyleSpecification } from 'maplibre-gl';

/** A colour with channels 0–255 and alpha 0–1. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** The named colours the map styles use; other names are not read as colours and stay as they are. */
const NAMED: Record<string, Rgba> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

/**
 * How colours turn dark: lightness inverted into `[darkest, lightest]` (the lightest colour of the light map becomes
 * `darkest`), saturation multiplied by `saturation`. Areas and label halos get a narrow, desaturated range, so land use
 * stays calm and halos sit close to the land; lines a wide one, so roads and borders stand out; label text a light
 * one, so it reaches the contrast it has on the light map.
 */
export interface DarkRange {
  darkest: number;
  lightest: number;
  saturation: number;
}

export const AREA_RANGE: DarkRange = { darkest: 0.09, lightest: 0.45, saturation: 0.45 };
export const LINE_RANGE: DarkRange = { darkest: 0.26, lightest: 0.85, saturation: 0.7 };
export const TEXT_RANGE: DarkRange = { darkest: 0.5, lightest: 0.92, saturation: 0.7 };

/**
 * The main colour of the sprite patterns of `liberty`: a dark map fills a pattern's area with this colour turned dark,
 * as the light pattern images cannot be darkened. An unknown pattern counts as white and fills like the land.
 */
const PATTERN_COLOURS: Record<string, string> = { wetland_bg_11: '#d3d7af', pedestrian_polygon: '#e2e5f0' };

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function rgbToHsl({ r, g, b }: Rgba): [number, number, number] {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === red) h = (green - blue) / d + (green < blue ? 6 : 0);
  else if (max === green) h = (blue - red) / d + 2;
  else h = (red - green) / d + 4;
  return [h * 60, s, l];
}

/** A CSS colour of the forms the map styles use (`#rgb`, `#rrggbb`, `rgb()`, `rgba()`, `hsl()`, `hsla()`), or null. */
export function parseColour(text: string): Rgba | null {
  const value = text.trim().toLowerCase();
  if (value in NAMED) return NAMED[value];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/u.exec(value);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit) : hex[1].match(/../gu)!;
    const [r, g, b] = digits.map((pair) => parseInt(pair, 16));
    return { r, g, b, a: 1 };
  }
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/u.exec(value);
  if (!fn) return null;
  const parts = fn[2].split(/[\s,/]+/u).filter(Boolean);
  if (parts.length < 3) return null;
  const a = parts[3] === undefined ? 1 : parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1);
  if (fn[1].startsWith('rgb')) {
    const [r, g, b] = parts
      .slice(0, 3)
      .map((part) => (part.endsWith('%') ? parseFloat(part) * 2.55 : parseFloat(part)));
    return { r, g, b, a };
  }
  const [r, g, b] = hslToRgb(parseFloat(parts[0]), parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100);
  return { r, g, b, a };
}

/** `colour` for the dark map: lightness inverted into `range`, the hue kept, the saturation reduced. */
export function darkColour(colour: Rgba, range: DarkRange): string {
  const [h, s, l] = rgbToHsl(colour);
  const [r, g, b] = hslToRgb(h, s * range.saturation, range.darkest + (1 - l) * (range.lightest - range.darkest));
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${colour.a})`;
}

/**
 * `value` with every colour string in it, also inside expressions and zoom stops, turned dark. Property names of
 * `get`/`has` and the labels of `match` are data, not colours, and stay as they are.
 */
function darkValue(value: unknown, range: DarkRange): unknown {
  if (typeof value === 'string') {
    const colour = parseColour(value);
    return colour ? darkColour(colour, range) : value;
  }
  if (Array.isArray(value)) {
    const [operator] = value;
    if (operator === 'get' || operator === 'has') return value;
    if (operator === 'match') {
      // ['match', input, label, output, label, output, …, fallback]: outputs at even positions and the fallback.
      return value.map((entry, index) =>
        index === 1 || (index % 2 === 0 && index !== value.length - 1) ? entry : darkValue(entry, range),
      );
    }
    return value.map((entry) => darkValue(entry, range));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, darkValue(entry, range)]));
  }
  return value;
}

/**
 * Areas (`background-color`, `fill-…`) and halos take {@link AREA_RANGE}, label text {@link TEXT_RANGE}, lines and
 * the rest {@link LINE_RANGE}.
 */
function rangeOf(property: string): DarkRange {
  if (property.startsWith('background') || property.startsWith('fill') || property.endsWith('halo-color')) {
    return AREA_RANGE;
  }
  return property === 'text-color' ? TEXT_RANGE : LINE_RANGE;
}

/**
 * The dark version of a light map style: every colour of the paint properties turned dark by {@link darkColour}, a
 * pattern fill replaced by its colour turned dark, the shaded relief raster inverted and dimmed. The data, layers and
 * labels stay those of the light style; icons stay as the sprite draws them.
 */
export function darkMapStyle(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      if (layer.type === 'raster') {
        return {
          ...layer,
          paint: {
            ...layer.paint,
            'raster-brightness-min': 0.5,
            'raster-brightness-max': 0,
            'raster-saturation': -0.5,
          },
        };
      }
      if (!('paint' in layer) || !layer.paint) return layer;
      let light: Record<string, unknown> = layer.paint;
      if (layer.type === 'fill' && typeof layer.paint['fill-pattern'] === 'string') {
        const { 'fill-pattern': pattern, ...rest } = layer.paint;
        light = { ...rest, 'fill-color': PATTERN_COLOURS[pattern as string] ?? '#ffffff' };
      }
      const paint = Object.fromEntries(
        Object.entries(light).map(([key, value]) => [
          key,
          key.endsWith('color') ? darkValue(value, rangeOf(key)) : value,
        ]),
      );
      return { ...layer, paint } as typeof layer;
    }),
  };
}
