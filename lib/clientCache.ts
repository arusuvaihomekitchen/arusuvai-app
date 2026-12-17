'use client';

import type { ApiResponse } from '@/types';

// Each endpoint supplies its own payload shape.
type ResponseData = ApiResponse<any>;
type Listener = { onData: (data: ResponseData) => void; onError?: (error: Error) => void };

const cacheMap = new Map<string, { data: ResponseData; timestamp: number }>();
const listenersMap = new Map<string, Set<Listener>>();
const inFlight = new Map<string, AbortController>();
const DEFAULT_TTL = 60 * 1000;

/** Subscribe to cached and fresh results. Concurrent subscribers share a request. */
export function swrFetch(
  url: string,
  onData: Listener['onData'],
  options?: { bypassCache?: boolean; ttl?: number; onError?: Listener['onError'] }
) {
  const listener = { onData, onError: options?.onError };
  const listeners = listenersMap.get(url) ?? new Set<Listener>();
  listeners.add(listener);
  listenersMap.set(url, listeners);

  const cached = options?.bypassCache ? undefined : cacheMap.get(url);
  if (cached) onData(cached.data);
  if (!cached || Date.now() - cached.timestamp >= (options?.ttl ?? DEFAULT_TTL)) {
    void refreshCache(url);
  }

  return () => {
    listeners.delete(listener);
    if (!listeners.size) listenersMap.delete(url);
  };
}

/** Revalidate an existing subscription without registering another callback.
 * A cheaper read after a mutation can populate the same canonical cache key.
 */
export async function refreshCache(url: string, requestUrl = url) {
  if (inFlight.has(url)) return;
  const controller = new AbortController();
  inFlight.set(url, controller);
  try {
    const res = await fetch(requestUrl, { signal: controller.signal });
    const json: ResponseData = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Request failed');
    if (controller.signal.aborted) return;
    cacheMap.set(url, { data: json, timestamp: Date.now() });
    listenersMap.get(url)?.forEach(({ onData }) => {
      try {
        onData(json);
      } catch (err) {
        console.error('Error in swrFetch listener:', err);
      }
    });
  } catch (err) {
    if (controller.signal.aborted) return;
    const error = err instanceof Error ? err : new Error('Request failed');
    console.error(`Error background-fetching ${url}:`, error);
    listenersMap.get(url)?.forEach(({ onError }) => onError?.(error));
  } finally {
    if (inFlight.get(url) === controller) inFlight.delete(url);
  }
}

/** Discard pre-mutation responses even if they finish after a new request. */
export function invalidateCache(urlPrefix = '') {
  for (const key of cacheMap.keys()) {
    if (key.startsWith(urlPrefix)) cacheMap.delete(key);
  }
  for (const [key, controller] of inFlight) {
    if (key.startsWith(urlPrefix)) {
      inFlight.delete(key);
      controller.abort();
      // A prefix invalidation may also interrupt a different mounted page.
      // Give the caller's explicit refresh priority, then resume any stranded load.
      queueMicrotask(() => {
        if (listenersMap.has(key) && !inFlight.has(key)) void refreshCache(key);
      });
    }
  }
}
