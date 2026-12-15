import { afterEach, describe, expect, it, vi } from 'vitest';

import { nativeCurrentPosition, nativeWatchPosition } from '../native/geolocation';
import { mockGeolocation } from '../test-utils';

import { currentPosition, locationPermissionGranted, watchGrantedPosition, watchPosition } from './use-geolocation';

const capacitor = vi.hoisted(() => ({
  permissions: { location: 'prompt', coarseLocation: 'prompt' },
  appStateListeners: [] as ((state: { isActive: boolean }) => void)[],
  removed: 0,
}));

vi.mock('../native/geolocation', () => ({
  nativeCurrentPosition: vi.fn(async () => ({ coords: { lat: 46.1, lon: 14.6 } })),
  nativeWatchPosition: vi.fn(() => () => undefined),
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    checkPermissions: vi.fn(async () => ({ ...capacitor.permissions })),
    requestPermissions: vi.fn(async () => ({ location: 'granted', coarseLocation: 'granted' })),
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (_event: string, listener: (state: { isActive: boolean }) => void) => {
      capacitor.appStateListeners.push(listener);
      return {
        remove: async () => {
          capacitor.removed += 1;
          capacitor.appStateListeners.splice(capacitor.appStateListeners.indexOf(listener), 1);
        },
      };
    }),
  },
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

/** A geolocation permission of the browser whose state the test changes. */
function stubPermission(initial: PermissionState) {
  const listeners = new Set<() => void>();
  const status = {
    state: initial,
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: async () => status },
  });
  return {
    listeners,
    change(state: PermissionState) {
      status.state = state;
      listeners.forEach((listener) => listener());
    },
  };
}

/** A browser watch the test moves; counts the watches started and cleared. */
function stubBrowserWatch() {
  const watch: { started: number; cleared: number; move: (coords: { lat: number; lon: number }) => void } = {
    started: 0,
    cleared: 0,
    move: () => undefined,
  };
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: () => undefined,
      watchPosition(success: PositionCallback) {
        watch.started += 1;
        watch.move = ({ lat, lon }) => success({ coords: { latitude: lat, longitude: lon } } as GeolocationPosition);
        return watch.started;
      },
      clearWatch: () => void (watch.cleared += 1),
    },
  });
  return watch;
}

/** Lets dynamic imports and pending checks finish. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('locationPermissionGranted', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { permissions?: Permissions }).permissions;
    capacitor.permissions = { location: 'prompt', coarseLocation: 'prompt' };
  });

  it.each([
    ['granted', true],
    ['prompt', false],
    ['denied', false],
  ] as const)('reads a %s permission of the browser', async (state, granted) => {
    stubPermission(state);
    await expect(locationPermissionGranted()).resolves.toBe(granted);
  });

  it('is false without the Permissions API', async () => {
    await expect(locationPermissionGranted()).resolves.toBe(false);
  });

  it('reads the plugin permission in the native app, approximate being enough, without asking', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    stubPermission('denied');
    const { Geolocation } = await import('@capacitor/geolocation');

    await expect(locationPermissionGranted()).resolves.toBe(false);
    capacitor.permissions = { location: 'denied', coarseLocation: 'granted' };
    await expect(locationPermissionGranted()).resolves.toBe(true);
    capacitor.permissions = { location: 'granted', coarseLocation: 'denied' };
    await expect(locationPermissionGranted()).resolves.toBe(true);
    expect(Geolocation.requestPermissions).not.toHaveBeenCalled();
  });
});

describe('watchGrantedPosition', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { permissions?: Permissions }).permissions;
    capacitor.permissions = { location: 'prompt', coarseLocation: 'prompt' };
    vi.mocked(nativeWatchPosition).mockClear();
  });

  it('follows the position while the browser permission is granted, following its changes', async () => {
    const permission = stubPermission('granted');
    const watch = stubBrowserWatch();
    const positions: unknown[] = [];

    const stop = watchGrantedPosition((coords) => positions.push(coords));
    await settle();
    watch.move({ lat: 46.05, lon: 14.5 });
    permission.change('denied');
    await settle();
    permission.change('granted');
    await settle();
    watch.move({ lat: 46.06, lon: 14.51 });
    stop();

    expect(positions).toEqual([null, { lat: 46.05, lon: 14.5 }, null, null, { lat: 46.06, lon: 14.51 }]);
    expect(watch.started).toBe(2);
    expect(watch.cleared).toBe(2);
    expect(permission.listeners.size).toBe(0);
  });

  it('neither watches nor asks while the permission is not granted', async () => {
    stubPermission('prompt');
    const watch = stubBrowserWatch();
    const positions: unknown[] = [];

    watchGrantedPosition((coords) => positions.push(coords))();
    await settle();
    watchGrantedPosition((coords) => positions.push(coords));
    await settle();

    expect(watch.started).toBe(0);
    expect(positions).toEqual([null]);
  });

  it('in the native app, watches only with the plugin permission, checked again when the app resumes', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    const { Geolocation } = await import('@capacitor/geolocation');
    const stopNative = vi.fn();
    vi.mocked(nativeWatchPosition).mockImplementation((onPosition) => {
      onPosition({ lat: 46, lon: 14 });
      return stopNative;
    });
    const positions: unknown[] = [];

    const stop = watchGrantedPosition((coords) => positions.push(coords));
    await settle();
    expect(nativeWatchPosition).not.toHaveBeenCalled();

    capacitor.permissions = { location: 'prompt', coarseLocation: 'granted' };
    capacitor.appStateListeners.forEach((listener) => listener({ isActive: false }));
    await settle();
    expect(nativeWatchPosition).not.toHaveBeenCalled();

    capacitor.appStateListeners.forEach((listener) => listener({ isActive: true }));
    await settle();
    expect(nativeWatchPosition).toHaveBeenCalledTimes(1);

    capacitor.appStateListeners.forEach((listener) => listener({ isActive: true }));
    await settle();
    expect(nativeWatchPosition).toHaveBeenCalledTimes(1);

    stop();
    await settle();
    expect(positions).toEqual([null, null, { lat: 46, lon: 14 }]);
    expect(stopNative).toHaveBeenCalledTimes(1);
    expect(capacitor.appStateListeners).toEqual([]);
    expect(Geolocation.requestPermissions).not.toHaveBeenCalled();
  });
});
