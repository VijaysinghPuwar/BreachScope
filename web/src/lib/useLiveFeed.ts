import { useCallback, useEffect, useState } from 'react';
import type { Observation } from '../data/events';
import { toObservation, type LiveSource } from '../data/live';
import { getLive, LiveError, useSample } from './api';
import { mergeEvents } from './live';

const POLL_MS = 60_000;
/** Longer than the 15 s the API waits for slow feeds. */
const TIMEOUT_MS = 20_000;
const BACKOFF_MS = [5_000, 15_000, 60_000];
const MAX_WAIT_MS = 5 * 60_000;
/** Ages are shown in minutes, so nothing on screen needs a faster clock. */
const CLOCK_MS = 15_000;

interface FeedState {
  events: Observation[];
  sources: LiveSource[];
  /** Records that arrived with the last change. Never filled by the first load. */
  newIds: ReadonlySet<string>;
  /** When the API last answered, even if nothing had changed. */
  updatedAt: number | null;
  error: LiveError | null;
  attempt: number;
}
const hidden = () => document.visibilityState === 'hidden';

export function useLiveFeed() {
  const [state, setState] = useState<FeedState>({
    events: [],
    sources: [],
    newIds: new Set(),
    updatedAt: null,
    error: null,
    attempt: 0,
  });
  const [retryKey, setRetryKey] = useState(0);
  const retry = useCallback(() => setRetryKey((k) => k + 1), []);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => {
      if (!hidden()) setNow(Date.now());
    };
    const timer = setInterval(tick, CLOCK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    let failures = 0;
    let etag: string | null = null;
    // The request in flight. Clearing it disowns the request, so a reply or an
    // error that arrives later is ignored and a new poll can start at once.
    let active: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      clearTimeout(timer);
      const controller = active;
      active = null;
      controller?.abort();
    };
    async function poll() {
      clearTimeout(timer);
      if (disposed || hidden() || active) return;
      const controller = new AbortController();
      active = controller;
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const result = useSample ? null : await getLive(controller.signal, etag);
        const events = result
          ? result.data?.events.map(toObservation)
          : (await import('../data/sample')).sampleEvents;
        if (active !== controller) return;
        failures = 0;
        etag = result?.etag ?? null;
        const at = Date.now();
        setNow(at);
        setState((previous) => ({
          ...previous,
          ...(events &&
            mergeEvents(
              previous.events,
              events,
              previous.updatedAt === null ||
                new Set(previous.sources.filter((s) => !s.last_success).map((s) => s.name)),
            )),
          sources: result?.data?.sources ?? previous.sources,
          updatedAt: at,
          error: null,
          attempt: 0,
        }));
        if (!useSample) timer = setTimeout(poll, POLL_MS);
      } catch (cause) {
        if (active !== controller) return;
        const error =
          cause instanceof LiveError
            ? cause
            : new LiveError(crypto.randomUUID(), 'Live request timed out');
        const wait = BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)]!;
        const attempt = failures;
        setState((previous) => ({ ...previous, error, attempt }));
        timer = setTimeout(poll, Math.min(MAX_WAIT_MS, Math.max(wait, error.retryAfter)));
      } finally {
        clearTimeout(timeout);
        if (active === controller) active = null;
      }
    }
    const visibility = () => {
      if (hidden()) cancel();
      else void poll();
    };
    // A dropped connection should show at once, and its return should not wait
    // for the backoff to run out.
    const network = () => {
      cancel();
      void poll();
    };
    void poll();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    return () => {
      disposed = true;
      cancel();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', network);
      window.removeEventListener('offline', network);
    };
  }, [retryKey]);
  return { ...state, now, retry };
}
