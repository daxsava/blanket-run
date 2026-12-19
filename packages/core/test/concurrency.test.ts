import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimBundle,
  deliver,
  DomainError,
  donate,
  pointsById,
  getPointDetail,
  getShelterDetail,
  pickUp,
  putShelter,
  queryAll,
  releaseClaim,
  runAudit,
  setNeed,
  type Db,
} from '../src/index.ts';
import { cleanup, freshDb, seedSmall } from './helpers.ts';

let db: Db;
beforeAll(async () => {
  db = await freshDb();
});
afterAll(async () => {
  await cleanup(db);
});

async function expectAuditClean() {
  const report = await runAudit(db);
  const bad = report.rows.filter((r) => !r.ok);
  expect(bad, JSON.stringify(bad, null, 2)).toEqual([]);
  for (const r of report.rows) {
    for (const v of Object.values(r.counter)) expect(v).toBeGreaterThanOrEqual(0);
  }
  return report;
}

describe('claims under concurrency', () => {
  it('50 parallel claims on one bundle → exactly 1 winner, 49 rejections with alternatives', async () => {
    const bundles = await seedSmall(db);
    const target = bundles[0]!;

    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        claimBundle(db, {
          pointId: target.pointId,
          bundleId: target.bundleId,
          volunteerId: `vol-${i}`,
          expectedVersion: target.version,
          idempotencyKey: randomUUID(),
        }),
      ),
    );
    const elapsed = Date.now() - started;

    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(49);
    for (const l of losers) {
      if (l.ok) continue;
      expect(['ALREADY_CLAIMED', 'STALE_VERSION']).toContain(l.reason);
      expect(l.alternatives.length).toBeGreaterThan(0);
      expect(l.alternatives.map((a) => a.bundleId)).not.toContain(target.bundleId);
    }

    // Exactly one claim record and one CLAIMED ledger event exist for this bundle.
    const events = await queryAll<{ type: string; bundleId: string }>(db, {
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `LEDGER#${target.pointId}` },
    });
    expect(events.filter((e) => e.type === 'CLAIMED' && e.bundleId === target.bundleId)).toHaveLength(1);

    const detail = await getPointDetail(db, target.pointId);
    const stock = detail!.stock.find((s) => s.itemType === 'BLANKET_ADULT')!;
    expect(stock.onHand).toBe(10);
    expect(stock.claimed).toBe(10);

    await expectAuditClean();
    console.log(`50-way race on DynamoDB Local finished in ${elapsed} ms`);
  });

  it('100 volunteers grabbing random bundles → no bundle is ever claimed twice', async () => {
    const detailBefore = await Promise.all(['p-hazratganj', 'p-aliganj', 'p-gomti'].map((p) => getPointDetail(db, p)));
    const available = detailBefore.flatMap((d) => d!.bundles.filter((b) => b.status === 'AVAILABLE'));
    expect(available.length).toBeGreaterThan(1);

    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) => {
        const b = available[i % available.length]!;
        return claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: `crowd-${i}`, idempotencyKey: randomUUID() });
      }),
    );
    const winners = results.flatMap((r) => (r.ok ? [r.claim] : []));
    expect(winners).toHaveLength(available.length);
    expect(new Set(winners.map((c) => c.bundleId)).size).toBe(available.length);

    // Every bundle is now claimed; nothing left on hand anywhere.
    const after = await runAudit(db);
    for (const r of after.rows) expect(r.counter.onHand).toBe(0);
    await expectAuditClean();
  });
});

describe('rejection cost', () => {
  it('a rejected claim makes at most 3 DynamoDB requests, even with 19 arriving at once (fast on any backend)', async () => {
    // Who wins a race is covered above. This measures what a rejection costs: the bundle is taken, then 19
    // volunteers try it at the same moment. (Racers that read before the winner commits also try a write and
    // are rejected by the transaction instead; that path is bounded by the retry loop.)
    await seedSmall(db);
    const { bundle } = await donate(db, { pointId: 'p-hazratganj', itemType: 'BLANKET_ADULT', size: 'STD', qty: 10 });
    expect((await claimBundle(db, { pointId: bundle.pointId, bundleId: bundle.bundleId, volunteerId: 'first' })).ok).toBe(true);
    await pointsById(db); // steady state: the points list (shared, cached 60 s) is already warm

    // Count every DynamoDB request each claimant makes (a shared in-flight read counts once, for whoever started it).
    const als = new AsyncLocalStorage<{ requests: number; log: string[] }>();
    const send = db.doc.send.bind(db.doc);
    (db.doc as unknown as { send: typeof send }).send = ((cmd: { constructor: { name: string } }, ...rest: unknown[]) => {
      const s = als.getStore();
      if (s) {
        s.requests++;
        const input = (cmd as unknown as { input?: { IndexName?: string; Key?: { PK?: string } } }).input;
        s.log.push(`${cmd.constructor.name.replace('Command', '')}:${input?.IndexName ?? input?.Key?.PK?.split('#')[0] ?? ''}`);
      }
      return (send as (...a: unknown[]) => unknown)(cmd, ...rest);
    }) as typeof send;
    let results: { ok: boolean; alternatives: number; requests: number; log: string[] }[];
    try {
      results = await Promise.all(
        Array.from({ length: 19 }, (_, i) => {
          const s = { requests: 0, log: [] as string[] };
          return als.run(s, async () => {
            const r = await claimBundle(db, {
              pointId: bundle.pointId,
              bundleId: bundle.bundleId,
              expectedVersion: bundle.version,
              volunteerId: `cost-${i}`,
              idempotencyKey: randomUUID(),
            });
            return { ok: r.ok, alternatives: r.ok ? 0 : r.alternatives.length, ...s };
          });
        }),
      );
    } finally {
      (db.doc as unknown as { send: typeof send }).send = send;
    }

    for (const r of results) {
      expect(r.ok).toBe(false);
      expect(r.alternatives).toBeGreaterThan(0);
      // idempotency check + bundle read + (at most) the shared alternatives query
      expect(r.requests, r.log.join(', ')).toBeLessThanOrEqual(3);
    }
    await expectAuditClean();
  });
});

describe('idempotency', () => {
  it('the same request retried 10× in parallel is applied once and returns the same claim', async () => {
    const bundles = await seedSmall(db);
    const b = bundles[1]!;
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'flaky-phone', idempotencyKey: key })),
    );
    const ids = new Set(results.map((r) => (r.ok ? r.claim.claimId : `rejected:${r.reason}`)));
    expect(ids.size).toBe(1);
    expect([...ids][0]).not.toMatch(/^rejected/);
    expect(results.filter((r) => r.ok && !r.replayed)).toHaveLength(1);

    // And a retry much later still returns the original claim.
    const later = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'flaky-phone', idempotencyKey: key });
    expect(later.ok && later.replayed && later.claim.claimId).toBe([...ids][0]);
    await expectAuditClean();
  });

  it('reusing a key for a different request is refused', async () => {
    const bundles = await seedSmall(db);
    const key = randomUUID();
    await claimBundle(db, { pointId: bundles[2]!.pointId, bundleId: bundles[2]!.bundleId, volunteerId: 'v1', idempotencyKey: key });
    await expect(
      claimBundle(db, { pointId: bundles[3]!.pointId, bundleId: bundles[3]!.bundleId, volunteerId: 'v1', idempotencyKey: key }),
    ).rejects.toThrowError(DomainError);
  });
});

describe('optimistic locking', () => {
  it('a claim based on a stale version is rejected', async () => {
    const bundles = await seedSmall(db);
    const b = bundles[0]!;
    const first = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'a' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await releaseClaim(db, { claimId: first.claim.claimId, reason: 'CANCELLED', volunteerId: 'a' });
    // Bundle is AVAILABLE again but at version 3; a phone still showing version 1 must not win blindly.
    const stale = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'b', expectedVersion: 1 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe('STALE_VERSION');
    await expectAuditClean();
  });
});

describe('lifecycle and races after the claim', () => {
  it('donate → claim → pick up → deliver keeps counters, ledger and bundles in agreement', async () => {
    const bundles = await seedSmall(db);
    const b = bundles[4]!;
    await putShelter(db, { shelterId: 's-charbagh', name: 'Charbagh', address: 'Charbagh', lat: 26.832, lng: 80.922, people: 60 });
    await setNeed(db, { shelterId: 's-charbagh', itemType: 'BLANKET_ADULT', size: 'STD', requested: 30 });

    const c = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'ravi' });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    const p = await pickUp(db, { claimId: c.claim.claimId, volunteerId: 'ravi', shelterId: 's-charbagh' });
    expect(p.ok).toBe(true);
    const d = await deliver(db, { claimId: c.claim.claimId, volunteerId: 'ravi', shelterId: 's-charbagh' });
    expect(d.ok).toBe(true);

    const shelter = await getShelterDetail(db, 's-charbagh');
    expect(shelter!.needs[0]!.delivered).toBe(10);
    await expectAuditClean();
  });

  it('expiry racing a pickup: exactly one wins, stock stays consistent', async () => {
    const bundles = await seedSmall(db);
    const b = bundles[5]!;
    const t0 = new Date('2026-12-19T20:00:00Z');
    const c = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'meera', ttlSeconds: 60, now: () => t0 });
    expect(c.ok).toBe(true);
    if (!c.ok) return;

    // Pickup at 59.9 s (just valid) races the sweeper firing at 60 s.
    const pickupAt = () => new Date(t0.getTime() + 59_900);
    const expireAt = () => new Date(t0.getTime() + 60_000);
    const [pick, exp] = await Promise.all([
      pickUp(db, { claimId: c.claim.claimId, volunteerId: 'meera', now: pickupAt }),
      releaseClaim(db, { claimId: c.claim.claimId, reason: 'EXPIRED', now: expireAt }),
    ]);
    expect([pick.ok, exp.ok].filter(Boolean)).toHaveLength(1);
    await expectAuditClean();
  });

  it('cancel racing a pickup by the same volunteer: exactly one wins', async () => {
    const detail = await getPointDetail(db, 'p-gomti');
    const b = detail!.bundles.find((x) => x.status === 'AVAILABLE')!;
    const c = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'arjun' });
    if (!c.ok) throw new Error('claim failed');
    const results = await Promise.all([
      pickUp(db, { claimId: c.claim.claimId, volunteerId: 'arjun' }),
      releaseClaim(db, { claimId: c.claim.claimId, reason: 'CANCELLED', volunteerId: 'arjun' }),
      pickUp(db, { claimId: c.claim.claimId, volunteerId: 'arjun' }),
      releaseClaim(db, { claimId: c.claim.claimId, reason: 'CANCELLED', volunteerId: 'arjun' }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    await expectAuditClean();
  });

  it('a claim cannot be expired early, and an expired claim cannot be picked up', async () => {
    const detail = await getPointDetail(db, 'p-aliganj');
    const b = detail!.bundles.find((x) => x.status === 'AVAILABLE')!;
    const t0 = new Date('2026-12-19T21:00:00Z');
    const c = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId: 'zoya', ttlSeconds: 60, now: () => t0 });
    if (!c.ok) throw new Error('claim failed');
    const early = await releaseClaim(db, { claimId: c.claim.claimId, reason: 'EXPIRED', now: () => new Date(t0.getTime() + 30_000) });
    expect(early).toEqual({ ok: false, reason: 'NOT_EXPIRED' });
    const late = await pickUp(db, { claimId: c.claim.claimId, volunteerId: 'zoya', now: () => new Date(t0.getTime() + 61_000) });
    expect(late).toEqual({ ok: false, reason: 'CLAIM_EXPIRED' });
    await expectAuditClean();
  });
});
