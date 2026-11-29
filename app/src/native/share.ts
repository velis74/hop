import { isNative } from './platform';

/** Cache subdirectory that holds the files handed to the share sheet. */
export const SHARE_DIRECTORY = 'share';

/** Message of the share plugin's rejection when the user closes the sheet without choosing. */
const SHARE_CANCELED = 'Share canceled';

export type ShareTextFileResult = 'shared' | 'dismissed';

/** A text file to share: its name, whose extension sets the file type, and its contents. */
export interface ShareTextFile {
  fileName: string;
  text: string;
}

/**
 * Writes `text` as UTF-8 to `share/<fileName>` in the app's cache and opens the system share sheet with it. The
 * receiving app's file type follows the file name's extension. The `share/` directory is emptied first; the file is
 * deleted again when the sheet is dismissed or sharing fails, and stays after a successful share, because the
 * receiving app may read it later. Rejects when writing or sharing fails, and outside the native app.
 */
export async function shareTextFile({ fileName, text }: ShareTextFile): Promise<ShareTextFileResult> {
  if (!isNative()) throw new Error('shareTextFile is available only in the native app');
  const [{ Directory, Encoding, Filesystem }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  try {
    await Filesystem.rmdir({ path: SHARE_DIRECTORY, directory: Directory.Cache, recursive: true });
  } catch {
    // The directory does not exist yet.
  }
  const path = `${SHARE_DIRECTORY}/${fileName}`;
  const { uri } = await Filesystem.writeFile({
    path,
    data: text,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
    recursive: true,
  });
  try {
    await Share.share({ files: [uri], dialogTitle: fileName });
    return 'shared';
  } catch (error) {
    await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
    if ((error as { message?: unknown } | null)?.message === SHARE_CANCELED) return 'dismissed';
    throw error;
  }
}
