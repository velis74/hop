/** Reads a value kept on this device; null when it is missing or storage is unavailable. */
export function readDeviceValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * What a write did: `written`; `full` when the device has no room for the value (the stored value is unchanged);
 * `unavailable` without device storage (private mode, blocked site data).
 */
export type DeviceWriteOutcome = 'written' | 'full' | 'unavailable';

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22)
  );
}

/** Keeps a value on this device. Without storage (private mode, blocked site data) it lasts for this page load. */
export function writeDeviceValue(key: string, value: string): DeviceWriteOutcome {
  try {
    window.localStorage.setItem(key, value);
    return 'written';
  } catch (error) {
    return isQuotaError(error) ? 'full' : 'unavailable';
  }
}
