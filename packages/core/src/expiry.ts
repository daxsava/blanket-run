/**
 * Claim expiry has three independent paths; any one is enough, all are safe together:
 *
 *  1. On claim  — claimBundle() releases an overdue claim before evaluating a new one.
 *  2. Sweeper   — every minute, query the sparse GSI2 (CLAIMS#ACTIVE by expiresAt) and release overdue claims.
 *  3. TTL       — each claim has a LEASE item with `ttl`; when DynamoDB deletes it, the Stream REMOVE
 *                 event triggers a release. TTL can lag (AWS: typically within a few days), so this is a backstop.
 *
 * Every path ends in releaseClaim(reason: 'EXPIRED'), which only succeeds while the claim is still
 * CLAIMED *and* past expiresAt. So a late or duplicate trigger, or a pickup that wins the race, is a no-op.
 */
import type { Db } from './db.ts';
import { gsi } from './keys.ts';
import { releaseClaim, type TransitionResult } from './operations.ts';
import { queryAll } from './tx.ts';

export interface ExpiryLog {
  level: 'info';
  msg: 'claim_expired' | 'claim_expiry_skipped';
  source: 'sweeper' | 'stream' | 'claim';
  claimId: string;
  reason?: string;
}

function log(entry: ExpiryLog) {
  console.log(JSON.stringify(entry));
}

export async function sweepExpiredClaims(
  db: Db,
  now: () => Date = () => new Date(),
): Promise<{ checked: number; expired: number; skipped: number }> {
  const due = await queryAll<{ claimId: string }>(db, {
    IndexName: 'GSI2',
    KeyConditionExpression: 'GSI2PK = :pk AND GSI2SK <= :now',
    ExpressionAttributeValues: { ':pk': gsi.activeClaims, ':now': now().toISOString() },
  });
  let expired = 0;
  let skipped = 0;
  // Small batches keep us well inside DynamoDB and Lambda limits even after an outage backlog.
  for (let i = 0; i < due.length; i += 10) {
    const results = await Promise.all(due.slice(i, i + 10).map((c) => expireOne(db, c.claimId, 'sweeper', now)));
    for (const r of results) r.ok ? expired++ : skipped++;
  }
  return { checked: due.length, expired, skipped };
}

export async function expireOne(db: Db, claimId: string, source: ExpiryLog['source'], now: () => Date = () => new Date()): Promise<TransitionResult> {
  const result = await releaseClaim(db, { claimId, reason: 'EXPIRED', now });
  log(result.ok ? { level: 'info', msg: 'claim_expired', source, claimId } : { level: 'info', msg: 'claim_expiry_skipped', source, claimId, reason: result.reason });
  return result;
}

/** Minimal shape of a DynamoDB Stream record (Lambda event and GetRecords share it). */
export interface StreamRecord {
  eventName?: string;
  userIdentity?: { type?: string; principalId?: string };
  dynamodb?: { Keys?: Record<string, { S?: string }>; OldImage?: Record<string, unknown>; NewImage?: Record<string, unknown> };
}

/** Handles LEASE# removals (TTL path). Returns the claim ids it acted on. */
export async function handleLeaseRecords(db: Db, records: StreamRecord[], now: () => Date = () => new Date()): Promise<string[]> {
  const acted: string[] = [];
  for (const r of records) {
    const pk = r.dynamodb?.Keys?.PK?.S;
    if (r.eventName !== 'REMOVE' || !pk?.startsWith('LEASE#')) continue;
    const claimId = pk.slice('LEASE#'.length);
    // Leases are also deleted by pickup/cancel; releaseClaim's conditions make those a no-op.
    const res = await expireOne(db, claimId, 'stream', now);
    if (res.ok) acted.push(claimId);
  }
  return acted;
}
