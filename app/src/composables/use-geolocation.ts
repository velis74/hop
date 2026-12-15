import { nativeCurrentPosition, nativeWatchPosition } from '../native/geolocation';
import { isNative } from '../native/platform';

export interface Coordinates {
  lat: number;
  lon: number;
}

/** Why the device gave no position: no geolocation, a page without HTTPS, refused, no fix, or no answer in time. */
export type LocationFailure = 'unsupported' | 'insecure' | 'denied' | 'unavailable' | 'timeout';

export type PositionResult = { coords: Coordinates } | { failure: LocationFailure };

const FAILURES: Record<number, LocationFailure> = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

/** The device position once, or the reason there is none; in the native app through the geolocation plugin. */
export function currentPosition(timeoutMs = 20000): Promise<PositionResult> {
  if (isNative()) return nativeCurrentPosition(timeoutMs);
  if (window.isSecureContext === false) return Promise.resolve({ failure: 'insecure' });
  if (!('geolocation' in navigator)) return Promise.resolve({ failure: 'unsupported' });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ coords: { lat: position.coords.latitude, lon: position.coords.longitude } }),
      (error) => resolve({ failure: FAILURES[error.code] ?? 'unavailable' }),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60000 },
    );
  });
}

/**
 * Follows the device position: `onPosition` with every new position, `onFailure` when there is none (also at once,
 * on the next microtask, without geolocation or HTTPS); in the native app through the geolocation plugin. Returns the
 * function that stops the watch.
 */
export function watchPosition(
  onPosition: (coords: Coordinates) => void,
  onFailure: (failure: LocationFailure) => void,
): () => void {
  if (isNative()) return nativeWatchPosition(onPosition, onFailure);
  const failure: LocationFailure | null =
    window.isSecureContext === false ? 'insecure' : 'geolocation' in navigator ? null : 'unsupported';
  if (failure) {
    let stopped = false;
    void Promise.resolve().then(() => {
      if (!stopped) onFailure(failure);
    });
    return () => (stopped = true);
  }
  const id = navigator.geolocation.watchPosition(
    (position) => onPosition({ lat: position.coords.latitude, lon: position.coords.longitude }),
    (error) => onFailure(FAILURES[error.code] ?? 'unavailable'),
    { enableHighAccuracy: false, maximumAge: 60000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

interface NativePermissions {
  location: string;
  coarseLocation: string;
}

interface AppStateApi {
  addListener(
    event: 'appStateChange',
    listener: (state: { isActive: boolean }) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

/** Whether the location permission is granted (approximate is enough), without asking for it. */
export async function locationPermissionGranted(): Promise<boolean> {
  try {
    if (isNative()) {
      const { Geolocation } = await import('@capacitor/geolocation');
      const status: NativePermissions = await Geolocation.checkPermissions();
      return status.location === 'granted' || status.coarseLocation === 'granted';
    }
    const status = await navigator.permissions?.query({ name: 'geolocation' });
    return status?.state === 'granted';
  } catch {
    return false;
  }
}

/**
 * Follows the device position while the location permission is granted and never asks for it: `onPosition` with
 * every new position, null while there is none. The permission is checked again when it changes (web) or when the
 * native app resumes. Returns the function that stops following.
 */
export function watchGrantedPosition(onPosition: (coords: Coordinates | null) => void): () => void {
  let stopped = false;
  let check = 0;
  let stopWatch: (() => void) | null = null;
  const cleanups: (() => void)[] = [];

  async function recheck(): Promise<void> {
    const current = ++check;
    const granted = await locationPermissionGranted();
    if (stopped || current !== check || (granted && stopWatch)) return;
    stopWatch?.();
    stopWatch = null;
    onPosition(null);
    if (granted) stopWatch = watchPosition(onPosition, () => onPosition(null));
  }
  const onChange = () => void recheck();

  void (async () => {
    try {
      if (isNative()) {
        // Capacitor's App plugin is a proxy that answers every property, `then` included: not awaited as a value.
        const app = (await import('@capacitor/app')).App as unknown as AppStateApi;
        const handle = await app.addListener('appStateChange', ({ isActive }) => {
          if (isActive) onChange();
        });
        if (stopped) void handle.remove();
        else cleanups.push(() => void handle.remove());
      } else {
        const status = await navigator.permissions?.query({ name: 'geolocation' });
        if (status && !stopped) {
          status.addEventListener('change', onChange);
          cleanups.push(() => status.removeEventListener('change', onChange));
        }
      }
    } catch {
      // Without the Permissions API or the App plugin the permission is checked once.
    }
    if (!stopped) await recheck();
  })();

  return () => {
    stopped = true;
    stopWatch?.();
    stopWatch = null;
    cleanups.forEach((cleanup) => cleanup());
  };
}
