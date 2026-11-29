import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const filesystem = vi.hoisted(() => ({
  rmdir: vi.fn(),
  writeFile: vi.fn(),
  deleteFile: vi.fn(),
}));
const share = vi.hoisted(() => ({ share: vi.fn() }));
const factories = vi.hoisted(() => ({ filesystem: vi.fn(), share: vi.fn() }));

vi.mock('@capacitor/filesystem', () => {
  factories.filesystem();
  return {
    Directory: { Cache: 'CACHE' },
    Encoding: { UTF8: 'utf8' },
    Filesystem: filesystem,
  };
});
vi.mock('@capacitor/share', () => {
  factories.share();
  return { Share: share };
});

import { shareTextFile } from './share';

const URI = 'file:///data/user/0/net.hopwatch.app/cache/share/report.csv';

function stubNative(platform: 'android' | 'ios' = 'android'): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
}

beforeEach(() => {
  filesystem.rmdir.mockResolvedValue(undefined);
  filesystem.writeFile.mockResolvedValue({ uri: URI });
  filesystem.deleteFile.mockResolvedValue(undefined);
  share.share.mockResolvedValue({ activityType: 'com.example' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('shareTextFile', () => {
  // First, so that no earlier test has loaded the plugin modules.
  it('rejects on the web without loading a plugin', async () => {
    await expect(shareTextFile({ fileName: 'report.csv', text: 'x' })).rejects.toThrow();
    expect(factories.filesystem).not.toHaveBeenCalled();
    expect(factories.share).not.toHaveBeenCalled();
  });

  it('empties share/, writes the text as UTF-8 to the cache and shares its URI under the file name', async () => {
    stubNative();
    await expect(shareTextFile({ fileName: 'report.csv', text: '\ufeffa,b\r\n' })).resolves.toBe('shared');
    expect(filesystem.rmdir).toHaveBeenCalledWith({ path: 'share', directory: 'CACHE', recursive: true });
    expect(filesystem.writeFile).toHaveBeenCalledWith({
      path: 'share/report.csv',
      data: '\ufeffa,b\r\n',
      directory: 'CACHE',
      encoding: 'utf8',
      recursive: true,
    });
    expect(filesystem.rmdir.mock.invocationCallOrder[0]).toBeLessThan(filesystem.writeFile.mock.invocationCallOrder[0]);
    expect(share.share).toHaveBeenCalledWith({ files: [URI], dialogTitle: 'report.csv' });
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('writes the file when share/ does not exist yet', async () => {
    stubNative('ios');
    filesystem.rmdir.mockRejectedValue(new Error('Folder does not exist.'));
    await expect(shareTextFile({ fileName: 'report.csv', text: 'x' })).resolves.toBe('shared');
    expect(filesystem.writeFile).toHaveBeenCalledTimes(1);
  });

  it('deletes the file and resolves dismissed when the user closes the sheet', async () => {
    stubNative();
    share.share.mockRejectedValue(new Error('Share canceled'));
    await expect(shareTextFile({ fileName: 'report.csv', text: 'x' })).resolves.toBe('dismissed');
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: 'share/report.csv', directory: 'CACHE' });
  });

  it('deletes the file and rejects when sharing fails', async () => {
    stubNative();
    const failure = new Error('No app can handle this');
    share.share.mockRejectedValue(failure);
    await expect(shareTextFile({ fileName: 'report.csv', text: 'x' })).rejects.toBe(failure);
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: 'share/report.csv', directory: 'CACHE' });
  });

  it('rejects without sharing when writing fails', async () => {
    stubNative();
    filesystem.writeFile.mockRejectedValue(new Error('Disk full'));
    await expect(shareTextFile({ fileName: 'report.csv', text: 'x' })).rejects.toThrow('Disk full');
    expect(share.share).not.toHaveBeenCalled();
  });
});
