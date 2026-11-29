/** The platform the app runs on: inside the Capacitor shell on Android or iOS, otherwise the web. */
export type NativePlatform = 'android' | 'ios' | 'web';

/** The part of the bridge the Capacitor shell injects into the WebView before the bundle runs. */
interface InjectedBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

function bridge(): InjectedBridge | undefined {
  return (globalThis as { Capacitor?: InjectedBridge }).Capacitor;
}

/** The platform of the injected bridge; `web` without one. Imports no `@capacitor/*` module. */
export function nativePlatform(): NativePlatform {
  const injected = bridge();
  if (!injected?.isNativePlatform?.()) return 'web';
  const platform = injected.getPlatform?.();
  return platform === 'android' || platform === 'ios' ? platform : 'web';
}

/** True only inside the Capacitor shell on Android or iOS. */
export function isNative(): boolean {
  return nativePlatform() !== 'web';
}

/** The base URL of the Hopwatch API: `/api/v1` on the web, `<serverUrl>/api/v1` when native. */
export function apiBaseUrl(serverUrl: string = __HOPWATCH_API_URL__): string {
  if (!isNative()) return '/api/v1';
  return `${serverUrl.replace(/\/+$/u, '')}/api/v1`;
}
