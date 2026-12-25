import { cleanEvent, type LiveResponse } from '../data/live';
import { severityLabels, type DataClass, type Observation } from '../data/events';
export { useLiveFeed } from './useLiveFeed';
export type { LiveResponse } from '../data/live';
export const useSample = import.meta.env.VITE_USE_SAMPLE === '1';
export class LiveError extends Error {
  constructor(
    public requestId: string,
    message: string,
    /** How long the server asked us to wait, in ms. 0 when it did not say. */
    public retryAfter = 0,
  ) {
    super(message);
  }
}
export interface LiveResult {
  /** null when the server answered 304: nothing changed since `etag`. */
  data: LiveResponse | null;
  etag: string | null;
}
/**
 * Fetches the snapshot. Passing the last ETag makes it a conditional request,
 * so an unchanged snapshot costs a 304 and no parsing. Setting If-None-Match by
 * hand also bypasses the browser cache, which is why the 304 is visible here.
 */
export async function getLive(
  signal?: AbortSignal,
  etag: string | null = null,
): Promise<LiveResult> {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetch('/api/live', {
      signal,
      headers: { 'X-Request-ID': requestId, ...(etag ? { 'If-None-Match': etag } : {}) },
      cache: etag ? 'no-store' : 'no-cache',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new LiveError(requestId, 'Live request failed');
  }
  const id = response.headers.get('X-Request-ID') || requestId;
  if (etag && response.status === 304) return { data: null, etag };
  if (!response.ok) {
    const wait = Number(response.headers.get('Retry-After')) * 1000;
    throw new LiveError(id, `Live request failed (${response.status})`, wait > 0 ? wait : 0);
  }
  try {
    const body = (await response.json()) as LiveResponse;
    if (
      !body ||
      !Array.isArray(body.events) ||
      !Array.isArray(body.sources) ||
      !Number.isFinite(Date.parse(body.generated_at))
    )
      throw new Error('Invalid live response');
    const events = body.events.map(cleanEvent).filter((e) => e !== null);
    const dropped = body.events.length - events.length;
    if (dropped && !events.length) throw new Error('No valid records');
    if (dropped) console.warn(`Skipped ${dropped} malformed records`);
    const data = { ...body, events, sources: body.sources.filter((s) => s?.name) };
    return { data, etag: response.headers.get('ETag') };
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new LiveError(id, 'Invalid live response');
  }
}
/** Undoes defanging, for comparing text only. The result is never shown or linked. */
const plain = (text: string) =>
  text.toLowerCase().replaceAll('[.]', '.').replaceAll('hxxp', 'http');
const haystacks = new WeakMap<Observation, string>();
function haystack(event: Observation): string {
  let text = haystacks.get(event);
  if (text === undefined) {
    text = plain(
      [
        event.src,
        event.asn,
        event.country,
        event.country_code,
        event.category,
        event.source,
        severityLabels[event.severity],
        ...Object.values(event.attrs ?? {}),
      ].join(' '),
    );
    haystacks.set(event, text);
  }
  return text;
}
export function matchesFilters(
  event: Observation,
  filters: { classes?: DataClass[]; search?: string; severity?: number } = {},
) {
  if (filters.classes && !filters.classes.includes(event.data_class)) return false;
  if (filters.severity !== undefined && event.severity < filters.severity) return false;
  const terms = plain(filters.search ?? '')
    .split(/\s+/)
    .filter(Boolean);
  return terms.length === 0 || terms.every((term) => haystack(event).includes(term));
}
