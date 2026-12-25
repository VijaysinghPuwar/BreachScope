import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { useLiveFeed } from './useLiveFeed';
import { getLive, LiveError } from './api';
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  useSample: false,
}));
const response = () =>
  new Response(JSON.stringify(fixture), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const wait = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const show = (value: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value });
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(fixture.generated_at));
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('live polling', () => {
  it('fetches immediately, then every 60s; pauses hidden tabs and resumes when visible', async () => {
    const fetcher = vi.fn().mockImplementation(response);
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    expect(result.current.events).toHaveLength(18);
    expect(result.current.newIds.size).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180000);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBeNull();
  });
  it('keeps cached records and retries after 5s, 15s, 60s, resetting on recovery', async () => {
    const fetcher = vi
      .fn()
      .mockImplementationOnce(response)
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(result.current.events).toHaveLength(18);
    expect(result.current.attempt).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    fetcher.mockImplementation(response);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(result.current.error).toBeNull();
    expect(result.current.attempt).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(fetcher).toHaveBeenCalledTimes(6);
  });
  it('exposes a first-load request ID and retries without a sample fallback', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response('', { status: 503, headers: { 'X-Request-ID': 'request-live-503' } }),
      );
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    expect(result.current.events).toEqual([]);
    expect(result.current.updatedAt).toBeNull();
    expect(result.current.error?.requestId).toBe('request-live-503');
    fetcher.mockImplementation(response);
    act(() => result.current.retry());
    await flush();
    expect(result.current.events).toHaveLength(18);
  });
  it('sends the last ETag and treats 304 as contact without new data', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(fixture), { status: 200, headers: { ETag: '"one"' } }),
      )
      .mockImplementation(() => new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    const { events, newIds, sources, updatedAt } = result.current;
    expect(fetcher.mock.calls[0]![1].headers).not.toHaveProperty('If-None-Match');
    await wait(60000);
    expect(fetcher.mock.calls[1]![1].headers).toMatchObject({ 'If-None-Match': '"one"' });
    // The same objects, so nothing on screen has to be worked out again.
    expect(result.current.events).toBe(events);
    expect(result.current.newIds).toBe(newIds);
    expect(result.current.sources).toBe(sources);
    expect(result.current.updatedAt).toBe(updatedAt! + 60000);
    expect(result.current.error).toBeNull();
    // The next poll still names the same version.
    await wait(60000);
    expect(fetcher.mock.calls[2]![1].headers).toMatchObject({ 'If-None-Match': '"one"' });
  });
  it('polls at once when a tab is hidden and shown again during a request', async () => {
    const pending: ((value: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            pending.push(resolve);
            signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
          }),
      ),
    );
    const { result } = renderHook(useLiveFeed);
    await flush();
    expect(pending).toHaveLength(1);
    act(() => {
      show('hidden');
      show('visible');
    });
    await flush();
    // The first request was dropped, and its replacement did not wait 60 s.
    expect(pending).toHaveLength(2);
    expect(result.current.error).toBeNull();
    pending[1]!(response());
    await flush();
    expect(result.current.events).toHaveLength(18);
    await wait(59000);
    expect(pending).toHaveLength(2);
    await wait(1000);
    expect(pending).toHaveLength(3);
  });
  it('waits as long as the server asks after 429, but never longer than five minutes', async () => {
    const limited = (seconds: string) =>
      new Response('', { status: 429, headers: { 'Retry-After': seconds } });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(limited('30'))
      .mockResolvedValueOnce(limited('86400'))
      .mockImplementation(response);
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    expect(result.current.error?.message).toBe('Live request failed (429)');
    await wait(29000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await wait(5 * 60000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBeNull();
  });
  it('retries as soon as the browser is back online', async () => {
    const fetcher = vi
      .fn()
      .mockImplementationOnce(response)
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(response);
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(useLiveFeed);
    await flush();
    act(() => void window.dispatchEvent(new Event('offline')));
    await flush();
    expect(result.current.error).not.toBeNull();
    expect(result.current.events).toHaveLength(18);
    act(() => void window.dispatchEvent(new Event('online')));
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.current.error).toBeNull();
  });
  it('gives up on a request that never answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise((_, reject) =>
            signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
          ),
      ),
    );
    const { result } = renderHook(useLiveFeed);
    await flush();
    await wait(20000);
    expect(result.current.error?.message).toBe('Live request timed out');
    expect(result.current.attempt).toBe(1);
  });
  it('skips malformed records but shows the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const events = [...fixture.events, { event_uid: 'broken' }, null];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ...fixture, events })))),
    );
    const { data } = await getLive();
    expect(data!.events).toHaveLength(18);
    expect(warn).toHaveBeenCalledWith('Skipped 2 malformed records');
    warn.mockRestore();
  });
  it('accepts an empty snapshot, and rejects one where every record is broken', async () => {
    const reply = (events: unknown[]) =>
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ...fixture, events })))),
      );
    reply([]);
    expect((await getLive()).data!.events).toEqual([]);
    reply([{}, {}]);
    await expect(getLive()).rejects.toThrow('Invalid live response');
  });
  it('rejects malformed payloads with the real request identifier', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response('{}', { headers: { 'X-Request-ID': 'invalid-payload' } })),
    );
    await expect(getLive()).rejects.toEqual(
      new LiveError('invalid-payload', 'Invalid live response'),
    );
  });
});
