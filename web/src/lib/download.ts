/** Code that could not be downloaded: no connection, or a tab older than the last release. */
export class DownloadError extends Error {}

/** For React.lazy, so an error boundary can tell a failed download from a crash. */
export const download =
  <T>(load: () => Promise<T>) =>
  () =>
    load().catch((cause: unknown) => {
      throw new DownloadError('A part of the page could not be downloaded', { cause });
    });
