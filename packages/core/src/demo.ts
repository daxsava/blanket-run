/**
 * Coordinator / demo tools.
 *
 * Race test: the browser fires N claims for one bundle as N separate HTTP requests at once, so in AWS each one
 * is its own Lambda invocation racing in DynamoDB. These helpers only pick the target and clean up afterwards;
 * the claims themselves go through the normal `claimBundle`, with no special path.
 *
 * Tamper: bumps a stock counter WITHOUT a ledger event, i.e. the bug or manual edit the audit exists to catch.
 * Only when DEMO_TOOLS=true. Undo applies the opposite bump.
 */
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { findAlternatives, getPointDetail, listPoints, pointsById } from './catalog.ts';
import type { Db } from './db.ts';
import { gsi, keys } from './keys.ts';
import { getClaim, releaseClaim } from './operations.ts';
import { strip } from './tx.ts';
import type { Bundle, ItemType, LedgerEvent } from './types.ts';

export const RACER_PREFIX = 'race-';

export interface RaceTarget {
  bundle: Bundle;
  pointName: string;
  /** How many other bundles of the same item exist, so losers have somewhere to go. */
  alternatives: number;
}

/** Picks an AVAILABLE bundle (at `pointId` if given) whose item also has other bundles available. */
export async function pickRaceTarget(db: Db, pointId?: string): Promise<RaceTarget | undefined> {
  const points = (await listPoints(db)).filter((p) => !pointId || p.pointId === pointId);
  const byId = await pointsById(db);
  for (const p of points) {
    const detail = await getPointDetail(db, p.pointId);
    for (const bundle of detail?.bundles.filter((b) => b.status === 'AVAILABLE') ?? []) {
      const alts = await findAlternatives(db, { itemType: bundle.itemType, size: bundle.size, near: byId.get(p.pointId), excludeBundleId: bundle.bundleId });
      if (alts.length > 0) return { bundle, pointName: p.name, alternatives: alts.length };
    }
  }
  return undefined;
}

/** Releases a race winner's claim so the demo can be repeated. Only touches claims made by racers. */
export async function releaseRaceWinner(db: Db, claimId: string) {
  const claim = await getClaim(db, claimId);
  if (!claim || !claim.volunteerId.startsWith(RACER_PREFIX)) return { ok: false as const, reason: 'NOT_A_RACE_CLAIM' as const };
  if (claim.status !== 'CLAIMED') return { ok: true as const, already: true };
  const r = await releaseClaim(db, { claimId, reason: 'CANCELLED', volunteerId: claim.volunteerId });
  return r.ok ? { ok: true as const, already: false } : { ok: false as const, reason: r.reason };
}

/** Most recent ledger events across all points (GSI2, newest first). */
export async function ledgerTail(db: Db, limit = 30): Promise<LedgerEvent[]> {
  const res = await db.doc.send(
    new QueryCommand({
      TableName: db.table,
      IndexName: 'GSI2',
      KeyConditionExpression: 'GSI2PK = :pk',
      ExpressionAttributeValues: { ':pk': gsi.ledger },
      ScanIndexForward: false,
      Limit: Math.min(100, Math.max(1, limit)),
    }),
  );
  return (res.Items ?? []).map((i) => strip<LedgerEvent>(i));
}

export function demoToolsEnabled(): boolean {
  return process.env.DEMO_TOOLS === 'true';
}

/** Changes a counter's onHand with NO ledger event: simulates drift so the audit can be seen catching it. */
export async function tamperStock(db: Db, input: { pointId: string; itemType: ItemType; size: string; delta: number }): Promise<void> {
  if (!demoToolsEnabled()) throw new Error('DEMO_TOOLS is not enabled');
  await db.doc.send(
    new UpdateCommand({
      TableName: db.table,
      Key: keys.stock(input.pointId, input.itemType, input.size),
      UpdateExpression: 'ADD onHand :d',
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeValues: { ':d': input.delta },
    }),
  );
  console.warn(JSON.stringify({ level: 'warn', msg: 'demo_tamper', ...input }));
}
