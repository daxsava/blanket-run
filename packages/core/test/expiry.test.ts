import { randomUUID } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimBundle,
  getClaim,
  getPointDetail,
  handleLeaseRecords,
  keys,
  pickUp,
  queryAll,
  releaseClaim,
  runAudit,
  sweepExpiredClaims,
  type Bundle,
  type Db,
} from '../src/index.ts';
import { cleanup, freshDb, seedSmall } from './helpers.ts';

let db: Db;
let bundles: Bundle[];
const T0 = new Date('2026-12-19T19:00:00Z');
const at = (s: number) => () => new Date(T0.getTime() + s * 1000);

beforeAll(async () => {
  db = await freshDb();
});
afterAll(async () => {
  await cleanup(db);
});

async function expectAuditClean() {
  const report = await runAudit(db);
  expect(report.rows.filter((r) => !r.ok)).toEqual([]);
}
async function leaseExists(claimId: string) {
  const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.lease(claimId), ConsistentRead: true }));
  return Boolean(res.Item);
}
async function expiredEvents(claimId: string) {
  const all = await Promise.all(
    ['p-hazratganj', 'p-aliganj', 'p-gomti'].map((p) =>
      queryAll<{ type: string; claimId?: string }>(db, { KeyConditionExpression: 'PK = :pk', ExpressionAttributeValues: { ':pk': `LEDGER#${p}` } }),
    ),
  );
  return all.flat().filter((e) => e.type === 'EXPIRED' && e.claimId === claimId).length;
}

/** Claim a fresh bundle with a 60 s lease starting at T0. */
async function claimFresh(volunteerId: string) {
  bundles = await seedSmall(db);
  const b = bundles[0]!;
  const r = await claimBundle(db, { pointId: b.pointId, bundleId: b.bundleId, volunteerId, ttlSeconds: 60, now: at(0) });
  if (!r.ok) throw new Error('setup claim failed');
  return { bundle: b, claim: r.claim };
}

describe('claim expiry', () => {
  it('a claim writes a lease with a TTL at its expiry time', async () => {
    const { claim } = await claimFresh('lease-check');
    const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.lease(claim.claimId), ConsistentRead: true }));
    expect(res.Item?.ttl).toBe(Math.ceil(Date.parse(claim.expiresAt) / 1000));
  });

  it('sweeper releases overdue claims back into stock, once, and leaves others alone', async () => {
    const { bundle, claim } = await claimFresh('asha');
    // Not yet due.
    expect((await sweepExpiredClaims(db, at(59))).expired).toBe(0);
    const sweep = await sweepExpiredClaims(db, at(61));
    expect(sweep.expired).toBeGreaterThanOrEqual(1);
    expect((await getClaim(db, claim.claimId))!.status).toBe('EXPIRED');
    expect(await leaseExists(claim.claimId)).toBe(false);

    const detail = await getPointDetail(db, bundle.pointId);
    expect(detail!.bundles.find((x) => x.bundleId === bundle.bundleId)!.status).toBe('AVAILABLE');
    // Running again does nothing more.
    await sweepExpiredClaims(db, at(120));
    expect(await expiredEvents(claim.claimId)).toBe(1);
    await expectAuditClean();
  });

  it('picked-up claims are never expired', async () => {
    const { claim } = await claimFresh('bilal');
    expect((await pickUp(db, { claimId: claim.claimId, volunteerId: 'bilal', now: at(30) })).ok).toBe(true);
    expect(await leaseExists(claim.claimId)).toBe(false);
    await sweepExpiredClaims(db, at(600));
    expect((await getClaim(db, claim.claimId))!.status).toBe('PICKED_UP');
    await expectAuditClean();
  });

  it('TTL path: a lease REMOVE on the stream expires the claim; early or stale removals are no-ops', async () => {
    const { claim } = await claimFresh('chitra');
    const record = { eventName: 'REMOVE', dynamodb: { Keys: { PK: { S: `LEASE#${claim.claimId}` }, SK: { S: 'LEASE' } } } };
    expect(await handleLeaseRecords(db, [record], at(30))).toEqual([]); // too early — claim untouched
    expect((await getClaim(db, claim.claimId))!.status).toBe('CLAIMED');
    expect(await handleLeaseRecords(db, [record], at(61))).toEqual([claim.claimId]);
    expect(await handleLeaseRecords(db, [record], at(62))).toEqual([]); // duplicate delivery
    expect(await expiredEvents(claim.claimId)).toBe(1);
    await expectAuditClean();
  });

  it('cancelled claims delete their lease, so a later TTL event changes nothing', async () => {
    const { claim } = await claimFresh('dev');
    expect((await releaseClaim(db, { claimId: claim.claimId, reason: 'CANCELLED', volunteerId: 'dev', now: at(10) })).ok).toBe(true);
    expect(await leaseExists(claim.claimId)).toBe(false);
    const record = { eventName: 'REMOVE', dynamodb: { Keys: { PK: { S: `LEASE#${claim.claimId}` } } } };
    expect(await handleLeaseRecords(db, [record], at(100))).toEqual([]);
    expect((await getClaim(db, claim.claimId))!.status).toBe('RELEASED');
    await expectAuditClean();
  });

  it('on-claim expiry: an overdue claim does not block the next volunteer even if no sweeper ran', async () => {
    const { bundle, claim } = await claimFresh('esha');
    const next = await claimBundle(db, { pointId: bundle.pointId, bundleId: bundle.bundleId, volunteerId: 'farid', ttlSeconds: 60, now: at(61) });
    expect(next.ok).toBe(true);
    expect((await getClaim(db, claim.claimId))!.status).toBe('EXPIRED');
    await expectAuditClean();
  });

  it('sweeper, stream and 10 volunteers all hit the same overdue claim at once: 1 expiry, 1 new winner', async () => {
    const { bundle, claim } = await claimFresh('gita');
    const record = { eventName: 'REMOVE', dynamodb: { Keys: { PK: { S: `LEASE#${claim.claimId}` } } } };
    const [, , ...claims] = await Promise.all([
      sweepExpiredClaims(db, at(61)),
      handleLeaseRecords(db, [record], at(61)),
      ...Array.from({ length: 10 }, (_, i) =>
        claimBundle(db, { pointId: bundle.pointId, bundleId: bundle.bundleId, volunteerId: `v${i}`, idempotencyKey: randomUUID(), ttlSeconds: 60, now: at(61) }),
      ),
    ]);
    expect((claims as Awaited<ReturnType<typeof claimBundle>>[]).filter((r) => r.ok)).toHaveLength(1);
    expect(await expiredEvents(claim.claimId)).toBe(1);
    await expectAuditClean();
  });
});
