import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';

interface State<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

/** Loads data on mount (and when `deps` change). Returns the state plus a `reload`. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): State<T> & { reload: () => void } {
  const [state, setState] = useState<State<T>>({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);

  const run = useCallback(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => active && setState({ data, loading: false, error: null }))
      .catch((e) => active && setState({ data: null, loading: false, error: e instanceof ApiError ? e.message : 'Failed to load.' }));
    return () => { active = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(run, [run, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

/** Human message for any thrown error. */
export function errText(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong.';
}
