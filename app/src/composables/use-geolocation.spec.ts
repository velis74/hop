import { afterEach, describe, expect, it, vi } from 'vitest';

import { nativeCurrentPosition, nativeWatchPosition } from '../native/geolocation';
import { mockGeolocation } from '../test-utils';

import { currentPosition, watchPosition } from './use-geolocation';

vi.mock('../native/geolocation', () => ({
  nativeCurrentPosition: vi.fn(async () => ({ coords: { lat: 46.1, lon: 14.6 } })),
  nativeWatchPosition: vi.fn(() => () => undefined),
}));

describe('currentPosition', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the device position', async () => {
    mockGeolocation({ lat: 46.0569, lon: 14.5058 });

    await expect(currentPosition()).resolves.toEqual({ coords: { lat: 46.0569, lon: 14.5058 } });
  });

  it('names a device without geolocation', async () => {
    expect('geolocation' in navigator).toBe(false);

    await expect(currentPosition()).resolves.toEqual({ failure: 'unsupported' });
  });

  it('names a page without HTTPS, where browsers give no position', async () => {
    mockGeolocation({ lat: 46, lon: 14 });
    vi.stubGlobal('isSecureContext', false);

    await expect(currentPosition()).resolves.toEqual({ failure: 'insecure' });
  });

  it.each(['denied', 'unavailable', 'timeout'] as const)(
    'names the failure when the position is %s',
    async (failure) => {
      mockGeolocation(failure);

      await expect(currentPosition()).resolves.toEqual({ failure });
    },
  );

  it('waits for the answer of the device', async () => {
    const geolocation = mockGeolocation('pending');
    let answer: unknown = 'waiting';
    const position = currentPosition().then((value) => (answer = value));

    await Promise.resolve();
    expect(answer).toBe('waiting');

    geolocation.resolve({ lat: 45.548, lon: 13.7302 });
    await position;
    expect(answer).toEqual({ coords: { lat: 45.548, lon: 13.7302 } });
  });

  it('asks for a coarse position at most a minute old, within twenty seconds by default', async () => {
    const geolocation = mockGeolocation({ lat: 46, lon: 14 });

    await currentPosition();
    await currentPosition(2500);

    expect(geolocation.requests).toEqual([
      { enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 },
      { enableHighAccuracy: false, timeout: 2500, maximumAge: 60000 },
    ]);
  });
});

describe('watchPosition', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubWatch() {
    const calls: { success: PositionCallback; error?: PositionErrorCallback | null; options?: PositionOptions }[] = [];
    const cleared: number[] = [];
    const geolocation: Partial<Geolocation> = {
      watchPosition(success, error, options) {
        calls.push({ success, error, options });
        return 7;
      },
      clearWatch: (id) => void cleared.push(id),
    };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation });
    return { calls, cleared };
  }

  it('gives every new position until it is stopped', () => {
    const { calls, cleared } = stubWatch();
    const positions: unknown[] = [];

    const stop = watchPosition(
      (coords) => positions.push(coords),
      () => undefined,
    );
    calls[0].success({ coords: { latitude: 46.0621, longitude: 14.5129 } } as GeolocationPosition);
    calls[0].success({ coords: { latitude: 46.0585, longitude: 14.5129 } } as GeolocationPosition);
    stop();

    expect(positions).toEqual([
      { lat: 46.0621, lon: 14.5129 },
      { lat: 46.0585, lon: 14.5129 },
    ]);
    expect(calls[0].options).toEqual({ enableHighAccuracy: false, maximumAge: 60000 });
    expect(cleared).toEqual([7]);
  });

  it('names a refused position', () => {
    const { calls } = stubWatch();
    const failures: unknown[] = [];

    watchPosition(
      () => undefined,
      (failure) => failures.push(failure),
    );
    calls[0].error?.({ code: 1 } as GeolocationPositionError);

    expect(failures).toEqual(['denied']);
  });

  it('names a device without geolocation and a page without HTTPS, without asking', async () => {
    const failures: unknown[] = [];
    watchPosition(
      () => undefined,
      (failure) => failures.push(failure),
    );
    await Promise.resolve();
    expect(failures).toEqual(['unsupported']);

    stubWatch();
    vi.stubGlobal('isSecureContext', false);
    watchPosition(
      () => undefined,
      (failure) => failures.push(failure),
    );
    const stopped = watchPosition(
      () => undefined,
      (failure) => failures.push(`late ${failure}`),
    );
    stopped();
    await Promise.resolve();
    expect(failures).toEqual(['unsupported', 'insecure']);
  });
});

describe('in the native app', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(nativeCurrentPosition).mockClear();
    vi.mocked(nativeWatchPosition).mockClear();
  });

  function stubNative(): void {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
  }

  it('reads the position through the plugin, also where the WebView is not a secure context', async () => {
    stubNative();
    const geolocation = mockGeolocation({ lat: 46, lon: 14 });
    vi.stubGlobal('isSecureContext', false);

    await expect(currentPosition(5000)).resolves.toEqual({ coords: { lat: 46.1, lon: 14.6 } });
    expect(nativeCurrentPosition).toHaveBeenCalledWith(5000);
    expect(geolocation.requests).toEqual([]);
  });

  it('watches through the plugin', () => {
    stubNative();
    const onPosition = vi.fn();
    const onFailure = vi.fn();
    watchPosition(onPosition, onFailure);
    expect(nativeWatchPosition).toHaveBeenCalledWith(onPosition, onFailure);
  });

  it('keeps the browser geolocation on the web', async () => {
    mockGeolocation({ lat: 46, lon: 14 });
    await expect(currentPosition()).resolves.toEqual({ coords: { lat: 46, lon: 14 } });
    watchPosition(vi.fn(), vi.fn())();
    expect(nativeCurrentPosition).not.toHaveBeenCalled();
    expect(nativeWatchPosition).not.toHaveBeenCalled();
  });
});
