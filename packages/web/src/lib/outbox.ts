/**
 * Offline-safe write queue.
 *
 * Every user action (claim, pickup, deliver, cancel) becomes an outbox entry whose id IS the
 * Idempotency-Key. The entry is persisted to localStorage before the first send, then retried with
 * the same key until the server gives a definite answer:
 *   2xx           → confirmed (possibly `replayed`: the server already had it — nothing double-counted)
 *   409 / 4xx     → failed (a real "no", e.g. someone else got the bundle) — never retried
 *   network / 5xx → stays pending, retried with exponential backoff, also on `online`
 * Entries are sent strictly in order, so a "delivered" can never overtake its "picked up".
 */
import { useSyncExternalStore } from 'react';
import { API_BASE } from './api';
import { authHeaders } from './session';
import { uuid } from './uuid';

export type OutboxKind = 'claim' | 'pickup' | 'deliver' | 'cancel' | 'reroute' | 'dismiss';
export type OutboxStatus = 'pending' | 'sending' | 'confirmed' | 'failed';

export interface OutboxEntry {
  id: string;
  kind: OutboxKind;
  label: string;
  path: string;
  body: unknown;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  updatedAt: number;
  lastError?: string;
  httpStatus?: number;
  response?: any;
  replayed?: boolean;
  dismissed?: boolean;
  meta?: Record<string, string>;
}

const STORAGE_KEY = 'br.outbox.v1';
const FLAKY_KEY = 'br.flaky';

function load(): OutboxEntry[] {
  try {
    const raw: OutboxEntry[] = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    // A send that was in flight when the page closed is simply retried — the key makes that safe.
    return raw.map((e) => (e.status === 'sending' ? { ...e, status: 'pending', nextAttemptAt: 0 } : e));
  } catch {
    return [];
  }
}

let entries: OutboxEntry[] = load();
const listeners = new Set<() => void>();

function commit(next: OutboxEntry[]) {
  const open = next.filter((e) => e.status === 'pending' || e.status === 'sending');
  const closed = next.filter((e) => e.status === 'confirmed' || e.status === 'failed').slice(-30);
  entries = next.filter((e) => open.includes(e) || closed.includes(e));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  listeners.forEach((l) => l());
}

function update(id: string, patch: Partial<OutboxEntry>) {
  commit(entries.map((e) => (e.id === id ? { ...e, ...patch, updatedAt: Date.now() } : e)));
}

export function enqueue(kind: OutboxKind, label: string, path: string, body: unknown, meta?: Record<string, string>): string {
  const id = uuid();
  const now = Date.now();
  commit([...entries, { id, kind, label, path, body, meta, status: 'pending', attempts: 0, nextAttemptAt: 0, createdAt: now, updatedAt: now }]);
  void pump();
  return id;
}

export function dismiss(id: string) {
  update(id, { dismissed: true });
}

export function retryNow() {
  commit(entries.map((e) => (e.status === 'pending' ? { ...e, nextAttemptAt: 0 } : e)));
  void pump();
}

export function clearHistory() {
  commit(entries.filter((e) => e.status === 'pending' || e.status === 'sending'));
}

// ---------- flaky-network simulator (demo) ----------

export function isFlaky() {
  return localStorage.getItem(FLAKY_KEY) === '1';
}
export function setFlaky(on: boolean) {
  localStorage.setItem(FLAKY_KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}

class NetworkError extends Error {}

// ---------- sender ----------

let pumping = false;

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const next = entries.find((e) => e.status === 'pending');
      if (!next || next.nextAttemptAt > Date.now()) break; // strict FIFO
      await send(next);
    }
  } finally {
    pumping = false;
  }
}

function retryLater(e: OutboxEntry, attempts: number, reason: string) {
  const delay = Math.min(30_000, 1000 * 2 ** (attempts - 1)) * (0.75 + Math.random() * 0.5);
  update(e.id, {
    status: 'pending',
    lastError: navigator.onLine ? reason : 'Offline — will send when you are back online',
    nextAttemptAt: Date.now() + delay,
  });
}

async function send(e: OutboxEntry) {
  const attempts = e.attempts + 1;
  update(e.id, { status: 'sending', attempts });
  try {
    if (isFlaky() && Math.random() < 0.35) throw new NetworkError('Simulated drop: request never reached the server');
    const res = await fetch(API_BASE + e.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': e.id, ...(await authHeaders()) },
      body: JSON.stringify(e.body),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (isFlaky() && Math.random() < 0.35) throw new NetworkError('Simulated drop: server processed it but the reply was lost');

    if (res.ok) {
      update(e.id, { status: 'confirmed', response: body, httpStatus: res.status, replayed: Boolean(body?.replayed), lastError: undefined });
      window.dispatchEvent(new CustomEvent('br:synced'));
    } else if (res.status >= 500 || res.status === 429 || res.status === 408) {
      retryLater(e, attempts, `Server busy (HTTP ${res.status})`);
    } else {
      update(e.id, { status: 'failed', response: body, httpStatus: res.status, lastError: body?.reason ?? body?.error ?? `HTTP ${res.status}` });
      window.dispatchEvent(new CustomEvent('br:synced'));
    }
  } catch (err) {
    retryLater(e, attempts, err instanceof Error ? err.message : 'Network error');
  }
}

setInterval(() => void pump(), 1000);
window.addEventListener('online', retryNow);

// ---------- React ----------

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(subscribe, () => entries);
}

export function useFlaky(): boolean {
  return useSyncExternalStore(subscribe, isFlaky);
}
