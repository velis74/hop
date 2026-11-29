import type { Coordinates, LocationFailure, PositionResult } from '../composables/use-geolocation';

/** Options of the position watch of the reminders: a coarse fix at most once a minute. */
export const WATCH_OPTIONS = Object.freeze({
  enableHighAccuracy: false,
  maximumAge: 60000,
  timeout: 30000,
  interval: 60000,
  minimumUpdateInterval: 30000,
});

/* ---- The geolocation plugin (the part the app uses) ---- */

type PermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';

interface PluginPosition {
  coords: { latitude: number; longitude: number };
}

interface PluginPermissions {
  location: PermissionState;
  coarseLocation: PermissionState;
}

interface GeolocationApi {
  getCurrentPosition(options: {
    enableHighAccuracy: boolean;
    timeout: number;
    maximumAge: number;
  }): Promise<PluginPosition>;
  watchPosition(
    options: typeof WATCH_OPTIONS,
    callback: (position: PluginPosition | null, error?: unknown) => void,
  ): Promise<string>;
  clearWatch(options: { id: string }): Promise<void>;
  checkPermissions(): Promise<PluginPermissions>;
  requestPermissions(options: { permissions: ['location'] }): Promise<PluginPermissions>;
}

// Wrapped in an object: a plugin proxy answers every property, `then` included, so a promise must not resolve to it.
let geolocationPlugin: Promise<{ api: GeolocationApi } | null> | undefined;

function plugin(): Promise<{ api: GeolocationApi } | null> {
  geolocationPlugin ??= import('@capacitor/geolocation').then(
    ({ Geolocation }) => ({ api: Geolocation as unknown as GeolocationApi }),
    () => null,
  );
  return geolocationPlugin;
}

/** The failure of a plugin error (`OS-PLUG-GLOC-NNNN`). */
export function locationFailureOf(error: unknown): LocationFailure {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  switch (code) {
    case 'UNIMPLEMENTED':
      return 'unsupported';
    case 'OS-PLUG-GLOC-0003':
    case 'OS-PLUG-GLOC-0008':
      return 'denied';
    case 'OS-PLUG-GLOC-0010':
      return 'timeout';
    default:
      return 'unavailable';
  }
}

function coordinatesOf(position: PluginPosition): Coordinates {
  return { lat: position.coords.latitude, lon: position.coords.longitude };
}

function granted(status: PluginPermissions): boolean {
  return status.location === 'granted' || status.coarseLocation === 'granted';
}

/** Asks for the location permission when it is not decided; null when it is granted (approximate is enough). */
async function permit(api: GeolocationApi): Promise<LocationFailure | null> {
  try {
    const status = await api.checkPermissions();
    if (granted(status)) return null;
    if (status.location === 'denied' && status.coarseLocation === 'denied') return 'denied';
    return granted(await api.requestPermissions({ permissions: ['location'] })) ? null : 'denied';
  } catch (error) {
    // Rejected while the location services are off.
    return locationFailureOf(error) === 'unsupported' ? 'unsupported' : 'unavailable';
  }
}

/** The device position once through the plugin, or the reason there is none. */
export async function nativeCurrentPosition(timeoutMs: number): Promise<PositionResult> {
  const loaded = await plugin();
  if (!loaded) return { failure: 'unsupported' };
  const failure = await permit(loaded.api);
  if (failure) return { failure };
  try {
    const position = await loaded.api.getCurrentPosition({
      enableHighAccuracy: false,
      timeout: timeoutMs,
      maximumAge: 60000,
    });
    return { coords: coordinatesOf(position) };
  } catch (error) {
    return { failure: locationFailureOf(error) };
  }
}

/**
 * Follows the device position through the plugin with {@link WATCH_OPTIONS}. A timeout after a fix is ignored (the
 * last position stays). Returns the function that stops the watch, also one whose id has not resolved yet.
 */
export function nativeWatchPosition(
  onPosition: (coords: Coordinates) => void,
  onFailure: (failure: LocationFailure) => void,
): () => void {
  let stopped = false;
  let clear: (() => void) | null = null;
  void (async () => {
    const loaded = await plugin();
    if (stopped) return;
    if (!loaded) {
      onFailure('unsupported');
      return;
    }
    const { api } = loaded;
    const failure = await permit(api);
    if (stopped) return;
    if (failure) {
      onFailure(failure);
      return;
    }
    let fixed = false;
    let id: string;
    try {
      id = await api.watchPosition(WATCH_OPTIONS, (position, error) => {
        if (stopped) return;
        if (position) {
          fixed = true;
          onPosition(coordinatesOf(position));
          return;
        }
        const reason = locationFailureOf(error);
        if (reason === 'timeout' && fixed) return;
        onFailure(reason);
      });
    } catch (error) {
      if (!stopped) onFailure(locationFailureOf(error));
      return;
    }
    clear = () => void api.clearWatch({ id }).catch(() => undefined);
    if (stopped) clear();
  })();
  return () => {
    if (stopped) return;
    stopped = true;
    clear?.();
  };
}
