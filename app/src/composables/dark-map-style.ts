import type { StyleSpecification } from 'maplibre-gl';

/** A colour with channels 0–255 and alpha 0–1. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, Rgba> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
};

/**
 * How colours turn dark: lightness inverted into `[darkest, lightest]` (the lightest colour of the light map becomes
 * `darkest`), saturation multiplied by `saturation`. Areas get a narrow, desaturated range, so land use stays calm;
 * lines and labels a wide one, so roads, borders and text stand out.
 */
export interface DarkRange {
  darkest: number;
  lightest: number;
  saturation: number;
}

export const AREA_RANGE: DarkRange = { darkest: 0.09, lightest: 0.45, saturation: 0.45 };
export const LINE_RANGE: DarkRange = { darkest: 0.26, lightest: 0.85, saturation: 0.7 };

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

/** `value` with every colour string in it, also inside expressions and zoom stops, turned dark. */
function darkValue(value: unknown, range: DarkRange): unknown {
  if (typeof value === 'string') {
    const colour = parseColour(value);
    return colour ? darkColour(colour, range) : value;
  }
  if (Array.isArray(value)) return value.map((entry) => darkValue(entry, range));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, darkValue(entry, range)]));
  }
  return value;
}

/** Areas (`background-color`, `fill-…`) take {@link AREA_RANGE}, lines and labels {@link LINE_RANGE}. */
function rangeOf(property: string): DarkRange {
  return property.startsWith('background') || property.startsWith('fill') ? AREA_RANGE : LINE_RANGE;
}

/**
 * The dark version of a light map style: every colour of the paint properties turned dark by {@link darkColour}, the
 * shaded relief raster inverted and dimmed. The data, layers and labels stay those of the light style.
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
      const paint = Object.fromEntries(
        Object.entries(layer.paint).map(([key, value]) => [
          key,
          key.endsWith('color') ? darkValue(value, rangeOf(key)) : value,
        ]),
      );
      return { ...layer, paint } as typeof layer;
    }),
  };
}
