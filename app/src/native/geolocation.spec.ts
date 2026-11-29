import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type WatchCallback = (position: { coords: { latitude: number; longitude: number } } | null, error?: unknown) => void;

const geo = vi.hoisted(() => {
  const state = {
    permissions: { location: 'granted', coarseLocation: 'granted' } as Record<string, string>,
    afterRequest: { location: 'granted', coarseLocation: 'granted' } as Record<string, string>,
    callback: null as WatchCallback | null,
    resolveId: null as ((id: string) => void) | null,
  };
  const api = {
    getCurrentPosition: vi.fn(async () => ({ coords: { latitude: 46.05, longitude: 14.5 } })),
    watchPosition: vi.fn(
      (_options: unknown, callback: WatchCallback) =>
        new Promise<string>((resolve) => {
          state.callback = callback;
          state.resolveId = resolve;
        }),
    ),
    clearWatch: vi.fn(async () => undefined),
    checkPermissions: vi.fn(async () => state.permissions),
    requestPermissions: vi.fn(async () => state.afterRequest),
  };
  return { state, api, factory: vi.fn() };
});

vi.mock('@capacitor/geolocation', () => {
  geo.factory();
  return { Geolocation: geo.api };
});

async function load(): Promise<typeof import('./geolocation')> {
  vi.resetModules();
  return import('./geolocation');
}

function pluginError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

const FIX = { coords: { latitude: 46.0621, longitude: 14.5129 } };

beforeEach(() => {
  geo.state.permissions = { location: 'granted', coarseLocation: 'granted' };
  geo.state.afterRequest = { location: 'granted', coarseLocation: 'granted' };
  geo.state.callback = null;
  geo.state.resolveId = null;
  for (const mock of Object.values(geo.api)) mock.mockClear();
});

describe('nativeWatchPosition', () => {
  it('watches with the options of the reminders and stops the watch', async () => {
    const { nativeWatchPosition } = await load();
    const onPosition = vi.fn();
    const stop = nativeWatchPosition(onPosition, vi.fn());
    await flushPromises();

    expect(geo.api.watchPosition).toHaveBeenCalledWith(
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 30000, interval: 60000, minimumUpdateInterval: 30000 },
      expect.any(Function),
    );
    geo.state.resolveId!('w1');
    geo.state.callback!(FIX);
    expect(onPosition).toHaveBeenCalledWith({ lat: 46.0621, lon: 14.5129 });
    await flushPromises();

    stop();
    expect(geo.api.clearWatch).toHaveBeenCalledWith({ id: 'w1' });
  });

  it('clears a watch stopped before its id resolved, as soon as it resolves', async () => {
    const { nativeWatchPosition } = await load();
    const onPosition = vi.fn();
    const stop = nativeWatchPosition(onPosition, vi.fn());
    await flushPromises();
    stop();
    expect(geo.api.clearWatch).not.toHaveBeenCalled();

    geo.state.resolveId!('w2');
    await flushPromises();
    expect(geo.api.clearWatch).toHaveBeenCalledWith({ id: 'w2' });
    geo.state.callback!(FIX);
    expect(onPosition).not.toHaveBeenCalled();
  });

  it('starts no watch when stopped before the permission is known', async () => {
    const { nativeWatchPosition } = await load();
    nativeWatchPosition(vi.fn(), vi.fn())();
    await flushPromises();
    expect(geo.api.watchPosition).not.toHaveBeenCalled();
  });

  it('ignores a timeout after a fix and maps one before the first fix', async () => {
    const { nativeWatchPosition } = await load();
    const onFailure = vi.fn();
    nativeWatchPosition(vi.fn(), onFailure);
    await flushPromises();

    geo.state.callback!(null, pluginError('OS-PLUG-GLOC-0010'));
    expect(onFailure).toHaveBeenLastCalledWith('timeout');
    geo.state.callback!(FIX);
    onFailure.mockClear();
    geo.state.callback!(null, pluginError('OS-PLUG-GLOC-0010'));
    expect(onFailure).not.toHaveBeenCalled();
    geo.state.callback!(null, pluginError('OS-PLUG-GLOC-0007'));
    expect(onFailure).toHaveBeenCalledWith('unavailable');
  });

  it('asks for the location permission when it is not decided', async () => {
    geo.state.permissions = { location: 'prompt', coarseLocation: 'prompt' };
    const { nativeWatchPosition } = await load();
    nativeWatchPosition(vi.fn(), vi.fn());
    await flushPromises();
    expect(geo.api.requestPermissions).toHaveBeenCalledWith({ permissions: ['location'] });
    expect(geo.api.watchPosition).toHaveBeenCalled();
  });

  it('reports a refused permission as denied', async () => {
    geo.state.permissions = { location: 'prompt', coarseLocation: 'prompt' };
    geo.state.afterRequest = { location: 'denied', coarseLocation: 'denied' };
    const { nativeWatchPosition } = await load();
    const onFailure = vi.fn();
    nativeWatchPosition(vi.fn(), onFailure);
    await flushPromises();
    expect(onFailure).toHaveBeenCalledWith('denied');
    expect(geo.api.watchPosition).not.toHaveBeenCalled();
  });
});

describe('nativeCurrentPosition', () => {
  it('reads the position through the plugin', async () => {
    const { nativeCurrentPosition } = await load();
    expect(await nativeCurrentPosition(20000)).toEqual({ coords: { lat: 46.05, lon: 14.5 } });
    expect(geo.api.getCurrentPosition).toHaveBeenCalledWith({
      enableHighAccuracy: false,
      timeout: 20000,
      maximumAge: 60000,
    });
  });

  it('accepts an approximate position only', async () => {
    geo.state.permissions = { location: 'denied', coarseLocation: 'granted' };
    const { nativeCurrentPosition } = await load();
    expect(await nativeCurrentPosition(20000)).toEqual({ coords: { lat: 46.05, lon: 14.5 } });
    expect(geo.api.requestPermissions).not.toHaveBeenCalled();
  });

  it('does not ask again after a denial', async () => {
    geo.state.permissions = { location: 'denied', coarseLocation: 'denied' };
    const { nativeCurrentPosition } = await load();
    expect(await nativeCurrentPosition(20000)).toEqual({ failure: 'denied' });
    expect(geo.api.requestPermissions).not.toHaveBeenCalled();
  });

  it('reports location services off while checking the permission as unavailable', async () => {
    geo.api.checkPermissions.mockRejectedValueOnce(pluginError('OS-PLUG-GLOC-0007'));
    const { nativeCurrentPosition } = await load();
    expect(await nativeCurrentPosition(20000)).toEqual({ failure: 'unavailable' });
  });

  it.each([
    ['OS-PLUG-GLOC-0003', 'denied'],
    ['OS-PLUG-GLOC-0008', 'denied'],
    ['OS-PLUG-GLOC-0007', 'unavailable'],
    ['OS-PLUG-GLOC-0009', 'unavailable'],
    ['OS-PLUG-GLOC-0017', 'unavailable'],
    ['OS-PLUG-GLOC-0010', 'timeout'],
    ['OS-PLUG-GLOC-0002', 'unavailable'],
    ['OS-PLUG-GLOC-0014', 'unavailable'],
    ['OS-PLUG-GLOC-0016', 'unavailable'],
    ['SOMETHING', 'unavailable'],
    ['UNIMPLEMENTED', 'unsupported'],
  ])('maps the plugin error %s to %s', async (code, failure) => {
    geo.api.getCurrentPosition.mockRejectedValueOnce(pluginError(code));
    const { nativeCurrentPosition } = await load();
    expect(await nativeCurrentPosition(20000)).toEqual({ failure });
  });
});
