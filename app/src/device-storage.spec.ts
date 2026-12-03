import { afterEach, describe, expect, it, vi } from 'vitest';

import { readDeviceValue, writeDeviceValue } from './device-storage';

function blockStorage(): void {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  });
}

describe('device storage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('has no value for a key that was never written', () => {
    expect(readDeviceValue('hop.unknown')).toBeNull();
  });

  it('reads back a written value, also from another copy of the page', () => {
    writeDeviceValue('hop.example', 'kept');

    expect(readDeviceValue('hop.example')).toBe('kept');
    expect(window.localStorage.getItem('hop.example')).toBe('kept');
  });

  it('replaces an earlier value', () => {
    writeDeviceValue('hop.example', 'first');
    writeDeviceValue('hop.example', 'second');

    expect(readDeviceValue('hop.example')).toBe('second');
  });

  it('reads nothing when site data is blocked', () => {
    window.localStorage.setItem('hop.example', 'kept');
    blockStorage();

    expect(readDeviceValue('hop.example')).toBeNull();
  });

  it('accepts a write when site data is blocked', () => {
    blockStorage();

    expect(() => writeDeviceValue('hop.example', 'lost')).not.toThrow();
  });

  it('accepts a write when the storage is full', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    expect(() => writeDeviceValue('hop.example', 'lost')).not.toThrow();
    expect(readDeviceValue('hop.example')).toBeNull();
  });

  it('tells a written value from a full device and from missing storage', () => {
    expect(writeDeviceValue('hop.example', 'kept')).toBe('written');

    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    expect(writeDeviceValue('hop.example', 'too big')).toBe('full');
    expect(readDeviceValue('hop.example')).toBe('kept');

    setItem.mockRestore();
    blockStorage();
    expect(writeDeviceValue('hop.example', 'lost')).toBe('unavailable');
  });
});
