import { useCallback, useEffect, useState } from 'react';
import { CrownIcon, ItemTile, Logo, ShieldIcon } from '../components/Icons';
import { Snow } from '../components/Snow';
import { API_BASE } from '../lib/api';
import { itemLabel, timeAgo } from '../lib/labels';
import { authHeaders } from '../lib/session';
import type { Bundle, ItemType, Overview } from '../lib/types';
import { uuid } from '../lib/uuid';

/**
 * Coordinator screen (judges' demo): race test, audit, ledger feed, tamper.
 * In AWS these routes require the Cognito group `coordinators`; locally the `x-role: coordinator` header.
 */
async function api<T>(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<{ status: number; body: T }> {
  const headers = { 'content-type': 'application/json', ...(await authHeaders({ coordinator: true })), ...extra };
  const res = await fetch(API_BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as T };
}

type Buckets = { onHand: number; claimed: number; inTransit: number; delivered: number };
interface AuditRow {
  pointId: string;
  pointName: string;
  itemType: ItemType;
  size: string;
  counter: Buckets;
  replayed: Buckets;
  fromBundles: Buckets;
  events: number;
  ok: boolean;
}
interface AuditReport {
  ok: boolean;
  checkedAt: string;
  totalEvents: number;
  rows: AuditRow[];
}
interface LedgerEvent {
  eventId: string;
  type: string;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  volunteerId?: string;
  at: string;
}
interface Alternative {
  pointName: string;
  distanceKm: number;
  qty: number;
}
interface RaceResult {
  racer: number;
  ok: boolean;
  reason?: string;
  alternatives?: Alternative[];
  claim?: { claimId: string };
  serverMs: number;
  clientMs: number;
  error?: string;
}

export function AdminView() {
  const [overview, setOverview] = useState<Overview>();
  const [audit, setAudit] = useState<AuditReport>();
  const [ledger, setLedger] = useState<LedgerEvent[]>([]);
  const [demoTools, setDemoTools] = useState(false);
  const [forbidden, setForbidden] = useState(false);

  const refresh = useCallback(async () => {
    const [a, l] = await Promise.all([api<AuditReport>('GET', '/api/audit'), api<{ events: LedgerEvent[] }>('GET', '/api/admin/ledger?limit=15')]);
    if (l.status === 403) return setForbidden(true);
    setAudit(a.body);
    setLedger(l.body.events);
  }, []);

  useEffect(() => {
    void refresh();
    void api<Overview>('GET', '/api/overview').then((r) => setOverview(r.body));
    void api<{ demoTools: boolean }>('GET', '/api/admin/demo').then((r) => setDemoTools(Boolean(r.body.demoTools)));
  }, [refresh]);

  if (forbidden)
    return (
      <main className="app admin">
        <p className="card">
          Coordinators only. Ask an admin to add your account to the <code>coordinators</code> group (see README), then sign in again.
        </p>
      </main>
    );

  return (
    <main className="app admin">
      <Snow />
      <header className="topbar">
        <div className="brand">
          <span className="logo">
            <Logo size={34} />
          </span>
          <span>
            Blanket Run
            <small>Coordinator console</small>
          </span>
        </div>
        <a className="pill" href="/">
          Volunteer app →
        </a>
      </header>
      <div className="admin-body">
        <div className="admin-hero">
          <div>
            <p className="eyebrow">Proof, not promises</p>
            <h1>
              Stock that <span className="grad-text">can’t lie</span>.
            </h1>
            <p className="muted">Fire a real race at the database, then replay every event to prove nothing was double-counted.</p>
          </div>
          {audit && (
            <span className={`pill ${audit.ok ? 'pill-frost' : 'pill-ember'}`}>
              <ShieldIcon size={14} /> {audit.ok ? 'Ledger = stock' : 'Mismatch detected'} · {audit.totalEvents} events
            </span>
          )}
        </div>
        <div className="admin-grid">
          <RaceTest points={overview?.points ?? []} onDone={refresh} />
          <div className="stack">
            <AuditPanel report={audit} onRun={refresh} demoTools={demoTools} />
            <LedgerPanel events={ledger} points={overview?.points ?? []} />
            {demoTools && <ResetPanel onDone={refresh} />}
          </div>
        </div>
      </div>
    </main>
  );
}

// ---------- race test ----------

function RaceTest({ points, onDone }: { points: Overview['points']; onDone: () => Promise<void> }) {
  const [pointId, setPointId] = useState('');
  const [count, setCount] = useState(20);
  const [running, setRunning] = useState(false);
  const [target, setTarget] = useState<{ bundle: Bundle; pointName: string }>();
  const [results, setResults] = useState<RaceResult[]>([]);
  const [released, setReleased] = useState<boolean>();
  const [error, setError] = useState<string>();
  const [warm, setWarm] = useState<{ count: number; instances: number; at: number }>();
  const [phase, setPhase] = useState<'warming' | 'racing'>();

  /**
   * Fires `n` overlapping warm-up requests so `n` Lambda instances are running before the race; otherwise the first
   * race after a quiet spell measures cold starts. Skipped if done for at least `n` in the last 4 minutes.
   */
  const warmUp = async (n: number) => {
    if (warm && warm.count >= n && Date.now() - warm.at < 4 * 60_000) return;
    setPhase('warming');
    const ids = await Promise.all(
      Array.from({ length: n }, () => api<{ instanceId?: string }>('POST', '/api/admin/warm').then((r) => r.body.instanceId, () => undefined)),
    );
    setWarm({ count: n, instances: new Set(ids.filter(Boolean)).size, at: Date.now() });
  };

  const run = async () => {
    setRunning(true);
    setResults([]);
    setReleased(undefined);
    setError(undefined);
    try {
      await warmUp(count);
      setPhase('racing');
      const t = await api<{ bundle: Bundle; pointName: string; runId: string; error?: string }>('POST', '/api/admin/race/target', pointId ? { pointId } : {});
      if (t.status !== 200) throw new Error(t.body.error ?? `HTTP ${t.status}`);
      setTarget(t.body);
      const { bundle, runId } = t.body;
      // N separate HTTP requests at the same moment: in AWS each is its own Lambda invocation.
      // Each result lands in the arena the moment its response arrives.
      // Fire in a shuffled order so racer #1 has no head start: whoever the database lets in first wins.
      const order = Array.from({ length: count }, (_, i) => i).sort(() => Math.random() - 0.5);
      const out = await Promise.all(
        order.map(async (i): Promise<RaceResult> => {
          const started = performance.now();
          try {
            const r = await api<Omit<RaceResult, 'clientMs'>>(
              'POST',
              '/api/admin/race/claim',
              { runId, racer: i + 1, pointId: bundle.pointId, bundleId: bundle.bundleId, expectedVersion: bundle.version },
              { 'idempotency-key': uuid() },
            );
            const res = { ...r.body, racer: i + 1, clientMs: Math.round(performance.now() - started) };
            setResults((prev) => [...prev, res]);
            return res;
          } catch (err) {
            const res = { racer: i + 1, ok: false, serverMs: 0, clientMs: Math.round(performance.now() - started), error: String(err) };
            setResults((prev) => [...prev, res]);
            return res;
          }
        }),
      );
      // Put the bundle back so the demo can be run again (the release is in the ledger too).
      const winner = out.find((r) => r.ok && r.claim);
      if (winner?.claim) setReleased((await api<{ ok: boolean }>('POST', '/api/admin/race/release', { claimId: winner.claim.claimId })).body.ok);
      await onDone();
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
      setPhase(undefined);
    }
  };

  const winners = results.filter((r) => r.ok);
  const losers = results.filter((r) => !r.ok);
  const offered = losers.filter((r) => (r.alternatives?.length ?? 0) > 0).length;
  const slowest = losers.reduce((m, r) => Math.max(m, r.clientMs), 0);
  const slowestServer = losers.reduce((m, r) => Math.max(m, r.serverMs ?? 0), 0);

  const byRacer = new Map(results.map((r) => [r.racer, r]));
  const done = results.length === count && !running;

  return (
    <section className="card">
      <p className="eyebrow">Race test · live</p>
      <h2>{count} volunteers grab the same bundle at the same instant</h2>
      <p className="muted small">
        {count} separate HTTP requests fired at once, each through the real claim transaction: a conditional write with optimistic
        locking and its own idempotency key. Exactly one may win.
      </p>
      <div className="race-controls">
        <select value={pointId} onChange={(e) => setPointId(e.target.value)} disabled={running} aria-label="Collection point">
          <option value="">Any collection point</option>
          {points.map((p) => (
            <option key={p.pointId} value={p.pointId}>
              {p.name}
            </option>
          ))}
        </select>
        <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={running} aria-label="Racers">
          {[10, 20, 50].map((n) => (
            <option key={n} value={n}>
              {n} racers
            </option>
          ))}
        </select>
      </div>
      <div className="actions">
        <button className="btn btn-primary btn-xl" onClick={run} disabled={running}>
          {phase === 'warming' ? 'Warming up servers…' : running ? 'Racing…' : `⚡ Fire ${count} claims at once`}
        </button>
      </div>
      {error && <p className="banner banner-fail small">{error}</p>}

      <div className="scoreboard">
        <div className="score score-win">
          <b className="num">{winners.length}</b>
          <span>winner</span>
        </div>
        <div className="score score-lose">
          <b className="num">{losers.length}</b>
          <span>rejected</span>
        </div>
        <div className="score score-alt">
          <b className="num">
            {offered}
            <small className="muted">/{losers.length}</small>
          </b>
          <span>got an alternative</span>
        </div>
        <div className="score score-ms">
          <b className="num">{slowestServer || '—'}</b>
          <span>ms max server time</span>
        </div>
      </div>

      <div className="arena" role="list" aria-label="Racers">
        {Array.from({ length: count }, (_, i) => {
          const r = byRacer.get(i + 1);
          const cls = !r ? (running && phase === 'racing' ? 'slot slot-waiting' : 'slot') : r.ok ? 'slot slot-won' : 'slot slot-lost';
          return (
            <div key={i} className={cls} role="listitem" title={r ? (r.ok ? 'Won the claim' : `Rejected · ${r.clientMs} ms`) : 'Waiting'}>
              {r?.ok && <CrownIcon size={18} />}
              {i + 1}
            </div>
          );
        })}
      </div>
      <div className="legend">
        <span>
          <i style={{ background: 'linear-gradient(135deg,#ffc15e,#ff5e3a)' }} />
          won the bundle
        </span>
        <span>
          <i style={{ background: 'rgba(255,93,115,.5)' }} />
          rejected, offered the nearest other bundle
        </span>
        {warm && (
          <span>
            warm-up: {warm.instances} server instance{warm.instances === 1 ? '' : 's'}
            {warm.instances === 1 ? ' (local; in AWS each racer gets its own Lambda)' : ''}
          </span>
        )}
      </div>

      {done && target && (
        <div className={`race-summary ${winners.length === 1 && offered === losers.length ? 'race-ok' : 'race-bad'}`}>
          <strong>
            {winners.length === 1 ? '✓ Exactly one winner. No double-claim.' : `✗ ${winners.length} winners`}
          </strong>
          <span className="small">
            {target.bundle.qty} × {itemLabel(target.bundle.itemType, target.bundle.size)} at {target.pointName} · slowest rejection seen by the
            browser {slowest} ms
            {released !== undefined && (released ? ' · bundle put back for the next run' : ' · release failed')}
          </span>
        </div>
      )}

      {results.length > 0 && (
        <ol className="racers">
          {[...results]
            .sort((a, b) => Number(b.ok) - Number(a.ok) || a.racer - b.racer)
            .map((r) => (
              <li key={r.racer} className={r.ok ? 'racer racer-won' : 'racer'}>
                <span className="racer-n">#{r.racer}</span>
                <span className="racer-what">
                  {r.ok ? '👑 Won the claim' : r.error ? 'Network error' : r.reason === 'STALE_VERSION' ? 'Rejected (stale version)' : 'Rejected (already claimed)'}
                  {!r.ok && r.alternatives?.[0] && (
                    <span className="muted small">
                      {' '}
                      → try {r.alternatives[0].pointName.replace(/ Collection Point$/, '')} · {r.alternatives[0].distanceKm} km
                    </span>
                  )}
                </span>
                <span className="racer-ms">{r.clientMs} ms</span>
              </li>
            ))}
        </ol>
      )}
    </section>
  );
}

// ---------- demo reset ----------

function ResetPanel({ onDone }: { onDone: () => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'confirm' | 'busy' | 'done' | 'failed'>('idle');
  const [info, setInfo] = useState<string>();
  const reset = async () => {
    setState('busy');
    const r = await api<{ ok?: boolean; deleted?: number; bundles?: number; ms?: number; error?: string }>('POST', '/api/admin/reset');
    if (r.status !== 200) {
      setState('failed');
      setInfo(r.body.error ?? `HTTP ${r.status}`);
      return;
    }
    setInfo(`Removed ${r.body.deleted} items, restocked ${r.body.bundles} bundles in ${((r.body.ms ?? 0) / 1000).toFixed(1)} s.`);
    setState('done');
    await onDone();
  };
  return (
    <section className="card">
      <p className="eyebrow">Between rehearsals</p>
      <h2>Reset demo data</h2>
      <p className="muted small">
        Puts stock, needs, claims and the ledger back to the starting Lucknow data. Shelter magic links keep working. Volunteers
        should reload the app afterwards.
      </p>
      <div className="actions">
        {state === 'confirm' ? (
          <>
            <button className="btn btn-danger" onClick={reset}>
              Yes, wipe and reseed
            </button>
            <button className="btn" onClick={() => setState('idle')}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn" onClick={() => setState('confirm')} disabled={state === 'busy'}>
            {state === 'busy' ? 'Resetting…' : 'Reset demo data'}
          </button>
        )}
      </div>
      {info && <p className={`small ${state === 'failed' ? 'banner banner-fail' : 'muted'}`}>{info}</p>}
    </section>
  );
}

// ---------- audit ----------

const fmt = (b: Buckets) => `${b.onHand}·${b.claimed}·${b.inTransit}·${b.delivered}`;
const same = (a: Buckets, b: Buckets) => a.onHand === b.onHand && a.claimed === b.claimed && a.inTransit === b.inTransit && a.delivered === b.delivered;

function AuditPanel({ report, onRun, demoTools }: { report?: AuditReport; onRun: () => Promise<void>; demoTools: boolean }) {
  const [busy, setBusy] = useState(false);
  const [tampered, setTampered] = useState<{ pointId: string; itemType: ItemType; size: string }>();
  const run = async () => {
    setBusy(true);
    await onRun();
    setBusy(false);
  };
  const tamper = async (delta: 1 | -1) => {
    const row = tampered ?? report?.rows[0];
    if (!row) return;
    setBusy(true);
    await api('POST', '/api/admin/tamper', { pointId: row.pointId, itemType: row.itemType, size: row.size, delta });
    setTampered(delta === 1 ? { pointId: row.pointId, itemType: row.itemType, size: row.size } : undefined);
    await onRun();
    setBusy(false);
  };
  const bad = report?.rows.filter((r) => !r.ok) ?? [];

  return (
    <section className="card">
      <p className="eyebrow">Audit</p>
      <h2>Replay every event from zero</h2>
      <p className="muted small">
        For each point and item: the live counter, the ledger replayed from zero, and the bundles counted by status must all agree,
        and nothing may be negative. Columns are on hand · claimed · in transit · delivered.
      </p>
      {report && (
        <div key={`${report.ok}-${report.checkedAt}`} className={`seal ${report.ok ? 'seal-ok' : 'seal-bad'}`}>
          <span className="seal-icon">
            <ShieldIcon size={30} />
          </span>
          <div>
            <strong>{report.ok ? 'Stock matches the ledger' : `${bad.length} mismatch${bad.length === 1 ? '' : 'es'} caught`}</strong>
            <span>
              {report.totalEvents} events replayed · {report.rows.length} stock lines · {new Date(report.checkedAt).toLocaleTimeString()}
            </span>
          </div>
        </div>
      )}
      <div className="equation">
        <span className="pill">live counter</span>=<span className="pill">ledger replayed</span>=<span className="pill">bundles counted</span>
      </div>
      <div className="actions">
        <button className="btn btn-primary" onClick={run} disabled={busy}>
          {busy ? 'Checking…' : 'Run audit again'}
        </button>
        {demoTools &&
          (tampered ? (
            <button className="btn" onClick={() => tamper(-1)} disabled={busy}>
              Undo bad write
            </button>
          ) : (
            <button className="btn btn-ghost" onClick={() => tamper(1)} disabled={busy} title="Adds 1 to a counter without writing a ledger event">
              Simulate a bad write
            </button>
          ))}
      </div>
      {report && (
        <div className="audit-table" role="table">
          <div className="audit-head" role="row">
            <span role="columnheader">Point · item</span>
            <span role="columnheader">Counter</span>
            <span role="columnheader">Ledger</span>
            <span role="columnheader">Bundles</span>
          </div>
          {[...bad, ...report.rows.filter((r) => r.ok)].map((r) => (
            <div key={`${r.pointId}-${r.itemType}-${r.size}`} className={`audit-row ${r.ok ? '' : 'audit-bad'}`} role="row">
              <span role="cell">
                <span className={r.ok ? 'ok-mark' : 'bad-mark'}>{r.ok ? '✓' : '✗'}</span> {r.pointName.replace(/ Collection Point$/, '')} · {itemLabel(r.itemType, r.size)}
                <span className="muted small"> · {r.events} ev</span>
              </span>
              <span role="cell" className={same(r.counter, r.replayed) ? '' : 'diff'}>
                {fmt(r.counter)}
              </span>
              <span role="cell">{fmt(r.replayed)}</span>
              <span role="cell" className={same(r.fromBundles, r.replayed) ? '' : 'diff'}>
                {fmt(r.fromBundles)}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- ledger ----------

const EVENT_LABEL: Record<string, string> = {
  DONATION_IN: 'Donation in',
  CLAIMED: 'Claimed',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  RELEASED: 'Released',
  EXPIRED: 'Expired',
};

function LedgerPanel({ events, points }: { events: LedgerEvent[]; points: Overview['points'] }) {
  const name = (id: string) => points.find((p) => p.pointId === id)?.name.replace(/ Collection Point$/, '') ?? id;
  return (
    <section className="card">
      <p className="eyebrow">Ledger · latest {events.length}</p>
      <h2>Every stock change is an event</h2>
      <p className="muted small">Written in the same DynamoDB transaction as the stock update, so the two can never disagree.</p>
      <ul className="timeline">
        {events.map((e) => (
          <li key={e.eventId} className="tl">
            <span className={`ev ev-${e.type.toLowerCase()}`}>{EVENT_LABEL[e.type] ?? e.type}</span>
            <span className="small" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
              <ItemTile type={e.itemType} size={16} />
              <span>
                {e.qty} × {itemLabel(e.itemType, e.size)} · {name(e.pointId)}
                {e.volunteerId && <span className="muted"> · {e.volunteerId}</span>}
              </span>
            </span>
            <span className="muted small">{timeAgo(e.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
