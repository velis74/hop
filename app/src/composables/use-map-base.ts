import type { LngLatBoundsLike, Map as MapLibreMap, StyleSpecification, TransformStyleFunction } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { computed, onBeforeUnmount, type Ref, watch } from 'vue';
import { useTheme } from 'vuetify';

import { usePreferencesStore } from '../stores/preferences';

import { MAP_PALETTES, type MapPalette } from './journey-map-style';

/** The map style of the light and of the dark theme. */
export const MAP_STYLE_URLS = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
} as const;
/** The map's attribution, in place of the sources' own. */
export const MAP_ATTRIBUTION =
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> · ' +
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
/** Ljubljana, the centre of a map without a place to show. */
export const DEFAULT_MAP_CENTER: [number, number] = [14.5058, 46.0569];

/** The style with an empty attribution on every source: a source's own attribution overrides its TileJSON's. */
export const withoutSourceAttributions: TransformStyleFunction = (_previous, next) => ({
  ...next,
  sources: Object.fromEntries(Object.entries(next.sources).map(([id, source]) => [id, { ...source, attribution: '' }])),
});

/**
 * `next` without source attributions, with the sources of `previous` that are not in `baseSources` (the app's own)
 * and the layers that draw them, above the layers of `next`.
 */
export function withAppLayers(
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
  baseSources: ReadonlySet<string>,
): StyleSpecification {
  const style = withoutSourceAttributions(previous, next);
  if (!previous) return style;
  const appSources = Object.entries(previous.sources).filter(([id]) => !baseSources.has(id));
  const appIds = new Set(appSources.map(([id]) => id));
  const appLayers = previous.layers.filter((layer) => 'source' in layer && appIds.has(layer.source));
  return {
    ...style,
    sources: { ...style.sources, ...Object.fromEntries(appSources) },
    layers: [...style.layers, ...appLayers],
  };
}

export type MapLibrary = typeof import('maplibre-gl');

/** `[lon, lat]` points. */
export type LonLat = [number, number];

/** The bounds of `points`, or null without points. */
export function boundsOf(points: readonly LonLat[]): LngLatBoundsLike | null {
  if (!points.length) return null;
  const lons = points.map(([lon]) => lon);
  const lats = points.map(([, lat]) => lat);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}

/**
 * A MapLibre map in `container` as the app's maps share it: the style of the theme (changed with it, the app's layers
 * kept), the app's attribution, no keyboard handling (the
 * page's lists are the keyboard path), the canvas hidden from assistive technology, motion only in the lively
 * experience without reduced motion. The map is removed when the component unmounts.
 */
export function useMapBase(container: Ref<HTMLElement | null>) {
  const preferences = usePreferencesStore();
  const theme = useTheme();
  const dark = computed(() => theme.current.value.dark);
  /** The colours of the map's lines and markers on the current tiles. */
  const palette = computed<MapPalette>(() => MAP_PALETTES[dark.value ? 'dark' : 'light']);
  let map: MapLibreMap | null = null;
  /** The sources of the current base style; every other source is the app's. */
  let baseSources = new Set<string>();
  const styleChangeHandlers: ((target: MapLibreMap) => void)[] = [];

  /** The base style with the app's sources and layers kept from the style it replaces. */
  const transformStyle: TransformStyleFunction = (previous, next) => {
    const style = withAppLayers(previous, next, baseSources);
    baseSources = new Set(Object.keys(next.sources));
    return style;
  };

  /** Whether the map moves with animation. */
  function animate(): boolean {
    return (
      preferences.effectiveExperience === 'lively' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * Loads the library and creates the map at `center`; null when the component left the page first or the browser
   * has no WebGL (the page's lists carry the same information).
   */
  async function createMap(center: LonLat, zoom: number): Promise<{ library: MapLibrary; map: MapLibreMap } | null> {
    if (!container.value) return null;
    try {
      const library = await import('maplibre-gl');
      if (!container.value) return null;
      // The bundler moves the library away from its worker file; the worker URL points at the copied file.
      library.setWorkerUrl(maplibreWorkerUrl);
      const created = new library.Map({
        container: container.value,
        style: MAP_STYLE_URLS[dark.value ? 'dark' : 'light'],
        transformStyle,
        center,
        zoom,
        keyboard: false,
        fadeDuration: animate() ? 300 : 0,
        attributionControl: { compact: false, customAttribution: MAP_ATTRIBUTION },
      });
      // The page's section is the map's region; the canvas is a picture of what the lists say.
      const canvas = created.getCanvas();
      canvas.removeAttribute('role');
      canvas.removeAttribute('aria-label');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.setAttribute('tabindex', '-1');
      map = created;
      return { library, map: created };
    } catch {
      map = null;
      return null;
    }
  }

  /** Fits the view to `points`, without animation unless {@link animate}; `maxZoom` limits the zoom of a small area. */
  function fitPoints(target: MapLibreMap, points: readonly LonLat[], padding = 40, maxZoom?: number): void {
    const bounds = boundsOf(points);
    if (!bounds) return;
    target.fitBounds(
      bounds,
      maxZoom === undefined ? { padding, animate: animate() } : { padding, animate: animate(), maxZoom },
    );
  }

  /** Moves the view to `center`, gliding unless motion is reduced. */
  function moveTo(target: MapLibreMap, options: { center: LonLat; zoom: number }): void {
    if (animate()) target.easeTo(options);
    else target.jumpTo(options);
  }

  /** Runs `handler` after the map changed its style with the theme, to colour the app's layers anew. */
  function onStyleChange(handler: (target: MapLibreMap) => void): void {
    styleChangeHandlers.push(handler);
  }

  watch(dark, (isDark) => {
    const target = map;
    if (!target) return;
    target.once('style.load', () => styleChangeHandlers.forEach((handler) => handler(target)));
    target.setStyle(MAP_STYLE_URLS[isDark ? 'dark' : 'light'], { diff: false, transformStyle });
  });

  onBeforeUnmount(() => {
    map?.remove();
    map = null;
  });

  return { animate, createMap, fitPoints, moveTo, palette, onStyleChange };
}
