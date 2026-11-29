import { describe, expect, it, vi } from 'vitest';

import { apiBaseUrl, isNative, nativePlatform } from './platform';

const coreFactory = vi.hoisted(() => vi.fn(() => ({ registerPlugin: vi.fn(), Capacitor: {} })));
vi.mock('@capacitor/core', () => coreFactory());

function stubBridge(platform: string): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => platform !== 'web', getPlatform: () => platform });
}

describe('nativePlatform and isNative', () => {
  it('report the web without the injected bridge', () => {
    expect(nativePlatform()).toBe('web');
    expect(isNative()).toBe(false);
  });

  it('report the web when the bridge is not native', () => {
    stubBridge('web');
    expect(nativePlatform()).toBe('web');
    expect(isNative()).toBe(false);
  });

  it('report Android inside the Android shell', () => {
    stubBridge('android');
    expect(nativePlatform()).toBe('android');
    expect(isNative()).toBe(true);
  });

  it('report iOS inside the iOS shell', () => {
    stubBridge('ios');
    expect(nativePlatform()).toBe('ios');
    expect(isNative()).toBe(true);
  });

  it('import no Capacitor module', () => {
    stubBridge('android');
    nativePlatform();
    isNative();
    expect(coreFactory).not.toHaveBeenCalled();
  });
});

describe('apiBaseUrl', () => {
  it('is the relative path on the web', () => {
    expect(apiBaseUrl()).toBe('/api/v1');
    expect(apiBaseUrl('https://api.example.org')).toBe('/api/v1');
  });

  it('defaults to HOPWATCH_API_URL of the build when native', () => {
    stubBridge('android');
    expect(apiBaseUrl()).toBe(`${__HOPWATCH_API_URL__.replace(/\/+$/u, '')}/api/v1`);
  });

  it('is on the configured server when native', () => {
    stubBridge('android');
    expect(apiBaseUrl('https://api.example.org')).toBe('https://api.example.org/api/v1');
  });

  it('has no doubled slash when the server URL ends in a slash', () => {
    stubBridge('ios');
    expect(apiBaseUrl('http://127.0.0.1:8101/')).toBe('http://127.0.0.1:8101/api/v1');
  });
});
