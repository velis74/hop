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
