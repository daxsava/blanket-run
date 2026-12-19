import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from './session';

export const API_BASE: string = import.meta.env.VITE_API_URL ?? '';

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(API_BASE + path, { headers: await authHeaders(), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/** Fetch on mount, every `intervalMs`, on window focus, and whenever the outbox syncs a write. */
export function usePoll<T>(path: string | null, intervalMs = 8000) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [updatedAt, setUpdatedAt] = useState<number>();

  const refresh = useCallback(async () => {
    if (!path) return;
    try {
      setData(await getJson<T>(path));
      setError(undefined);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [path]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, intervalMs);
    const onEvent = () => void refresh();
    window.addEventListener('br:synced', onEvent);
    window.addEventListener('focus', onEvent);
    window.addEventListener('online', onEvent);
    return () => {
      clearInterval(timer);
      window.removeEventListener('br:synced', onEvent);
      window.removeEventListener('focus', onEvent);
      window.removeEventListener('online', onEvent);
    };
  }, [refresh, intervalMs]);

  return { data, error, updatedAt, refresh };
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
