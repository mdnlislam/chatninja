'use client';

/**
 * The dashboard's data hooks.
 *
 * Every screen reads through the same `/api/v1` routes the widget and any future client
 * would — not through a server loader. That is deliberate: a loader has to open its own
 * tenant scope, and the S1 gate pins the list of files that may call `runWithTenant` so it
 * stays reviewable. Two loaders and one API is a much smaller surface than twenty loaders.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch } from '@/lib/api/client';

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  /** Optimistic local update, for a form that has already persisted its change. */
  set: (next: T) => void;
}

export function useResource<T>(path: string | null): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [nonce, setNonce] = useState(0);

  /*
   * A request that resolves after the path changed — or after the component unmounted —
   * must not write its result. Without the guard, switching bots quickly leaves the
   * previous bot's data on screen under the new bot's name.
   */
  const latest = useRef(0);

  useEffect(() => {
    if (path === null) {
      setData(null);
      setLoading(false);
      return;
    }
    const ticket = ++latest.current;
    setLoading(true);
    setError(null);

    apiFetch<T>(path)
      .then((result) => {
        if (latest.current !== ticket) return;
        setData(result);
      })
      .catch((cause: unknown) => {
        if (latest.current !== ticket) return;
        setError(cause instanceof Error ? cause.message : 'Could not load this');
      })
      .finally(() => {
        if (latest.current === ticket) setLoading(false);
      });

    return () => {
      // Invalidate this request; a later one may already be in flight.
      latest.current += 1;
    };
  }, [path, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return { data, error, loading, reload, set: setData };
}

/** Calls `callback` every `ms`, always the latest one passed. */
export function usePolling(callback: () => void, ms: number): void {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    const timer = setInterval(() => latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

/** Wraps a mutation with busy and error state, so a form never needs its own. */
export function useAction(): {
  busy: boolean;
  error: string | null;
  run: <T>(work: () => Promise<T>) => Promise<T | null>;
  clearError: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async <T>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong');
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, run, clearError: useCallback(() => setError(null), []) };
}
