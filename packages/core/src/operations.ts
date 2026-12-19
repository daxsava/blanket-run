import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ulid } from 'ulid';
import { findAlternatives, forgetAvailable, getBundle, pointsById } from './catalog.ts';
import type { Db } from './db.ts';
import { gsi, keys } from './keys.ts';
import { ledgerPut } from './ledger.ts';
import { stockUpdate } from './stock.ts';
import { runTransaction, strip, type Plan, type TxItem } from './tx.ts';
import type { Bundle, Claim, ClaimRejection, ClaimResult, ItemType } from './types.ts';

type Clock = () => Date;
const systemClock: Clock = () => new Date();

export function claimTtlSeconds(): number {
  return Number(process.env.CLAIM_TTL_SECONDS ?? 45 * 60);
}

async function getClaim(db: Db, claimId: string): Promise<Claim | undefined> {
  const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.claim(claimId), ConsistentRead: true }));
  return res.Item ? strip<Claim>(res.Item) : undefined;
}

// ======================================================================================
// Donation in: create a bundle and add its units to onHand.
// ======================================================================================

export interface DonateInput {
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  bundleId?: string;
  idempotencyKey?: string;
  now?: Clock;
}

export async function donate(db: Db, input: DonateInput): Promise<{ bundle: Bundle; replayed: boolean }> {
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new Error('qty must be a positive integer');
  const bundleId = input.bundleId ?? ulid();
  const now = input.now ?? systemClock;
  const { result, replayed } = await runTransaction<Bundle>(
    db,
    {
      op: 'donate',
      params: { pointId: input.pointId, itemType: input.itemType, size: input.size, qty: input.qty },
      idempotencyKey: input.idempotencyKey,
    },
    async () => {
      const at = now().toISOString();
      const bundle: Bundle = {
        bundleId,
        pointId: input.pointId,
        itemType: input.itemType,
        size: input.size,
        qty: input.qty,
        status: 'AVAILABLE',
        version: 1,
        createdAt: at,
        updatedAt: at,
      };
      const { item: ledger } = ledgerPut(db, {
        type: 'DONATION_IN',
        pointId: input.pointId,
        itemType: input.itemType,
        size: input.size,
        qty: input.qty,
        delta: { onHand: input.qty },
        bundleId,
        at,
      });
      return {
        kind: 'write',
        result: bundle,
        items: [
          {
            Put: {
              TableName: db.table,
              Item: {
                ...keys.bundle(input.pointId, bundleId),
                GSI1PK: gsi.available(input.itemType, input.size),
                GSI1SK: gsi.availableSk(input.pointId, bundleId),
                entity: 'BUNDLE',
                ...bundle,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          stockUpdate(db, { pointId: input.pointId, itemType: input.itemType, size: input.size, delta: { onHand: input.qty }, at }),
          ledger,
        ],
      };
    },
  );
  forgetAvailable(db, result.itemType, result.size);
  return { bundle: result, replayed };
}

// ======================================================================================
// Claim: AVAILABLE -> CLAIMED. The hard part.
// ======================================================================================

export interface ClaimInput {
  pointId: string;
  bundleId: string;
  volunteerId: string;
  /** Version the volunteer saw on screen. If set and stale, the claim is rejected (optimistic lock). */
  expectedVersion?: number;
  idempotencyKey?: string;
  ttlSeconds?: number;
  now?: Clock;
}

async function rejection(db: Db, reason: ClaimRejection, bundle: Bundle | undefined, pointId: string): Promise<ClaimResult> {
  if (!bundle) return { ok: false, reason, alternatives: [] };
  const points = await pointsById(db);
  const alternatives = await findAlternatives(db, {
    itemType: bundle.itemType,
    size: bundle.size,
    near: points.get(pointId),
    excludeBundleId: bundle.bundleId,
  });
  return { ok: false, reason, alternatives };
}

export async function claimBundle(db: Db, input: ClaimInput): Promise<ClaimResult> {
  const now = input.now ?? systemClock;
  const ttl = input.ttlSeconds ?? claimTtlSeconds();
  // Fixed for the whole call, so every internal retry writes the same claim id.
  const claimId = ulid();

  const { result, replayed } = await runTransaction<ClaimResult>(
    db,
    {
      op: 'claim',
      params: {
        pointId: input.pointId,
        bundleId: input.bundleId,
        volunteerId: input.volunteerId,
        expectedVersion: input.expectedVersion ?? null,
      },
      idempotencyKey: input.idempotencyKey,
    },
    async (): Promise<Plan<ClaimResult>> => {
      let bundle = await getBundle(db, input.pointId, input.bundleId);
      if (!bundle) return { kind: 'done', result: await rejection(db, 'NOT_FOUND', undefined, input.pointId) };

      // Expiry check at claim time: a claim past its expiry never blocks the next volunteer, even if the
      // sweeper hasn't run yet. Release it first (its own conditional transaction), then re-read.
      // The bundle carries its claim's expiry, so a live claim costs no extra read here (this path runs for every
      // loser of a race); only a claim that looks overdue is loaded and checked properly.
      const overdue = !bundle.claimExpiresAt || bundle.claimExpiresAt <= now().toISOString();
      if (bundle.status === 'CLAIMED' && bundle.claimId && overdue) {
        const holder = await getClaim(db, bundle.claimId);
        if (holder?.status === 'CLAIMED' && holder.expiresAt <= now().toISOString()) {
          await releaseClaim(db, { claimId: holder.claimId, reason: 'EXPIRED', now });
          bundle = (await getBundle(db, input.pointId, input.bundleId))!;
        }
      }

      if (bundle.status !== 'AVAILABLE') {
        // Held by someone else: cannot be an earlier attempt of this request, so skip the idempotency re-check
        // (keeps the 19 losers of a race to two reads each).
        const notOurs = Boolean(bundle.volunteerId) && bundle.volunteerId !== input.volunteerId;
        return { kind: 'done', result: await rejection(db, 'ALREADY_CLAIMED', bundle, input.pointId), notOurs };
      }
      if (input.expectedVersion !== undefined && bundle.version !== input.expectedVersion) {
        return { kind: 'done', result: await rejection(db, 'STALE_VERSION', bundle, input.pointId) };
      }

      const t = now();
      const at = t.toISOString();
      const claim: Claim = {
        claimId,
        bundleId: bundle.bundleId,
        pointId: bundle.pointId,
        itemType: bundle.itemType,
        size: bundle.size,
        qty: bundle.qty,
        volunteerId: input.volunteerId,
        status: 'CLAIMED',
        createdAt: at,
        updatedAt: at,
        expiresAt: new Date(t.getTime() + ttl * 1000).toISOString(),
      };
      const { item: ledger } = ledgerPut(db, {
        type: 'CLAIMED',
        pointId: bundle.pointId,
        itemType: bundle.itemType,
        size: bundle.size,
        qty: bundle.qty,
        delta: { onHand: -bundle.qty, claimed: bundle.qty },
        bundleId: bundle.bundleId,
        claimId,
        volunteerId: input.volunteerId,
        at,
      });

      const items: TxItem[] = [
        {
          // Optimistic lock: only the request that saw this exact version of an AVAILABLE bundle wins.
          Update: {
            TableName: db.table,
            Key: keys.bundle(bundle.pointId, bundle.bundleId),
            UpdateExpression:
              'SET #status = :claimed, claimId = :claimId, volunteerId = :vol, claimExpiresAt = :exp, #version = :next, updatedAt = :at REMOVE GSI1PK, GSI1SK',
            ConditionExpression: '#status = :available AND #version = :v',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: {
              ':claimed': 'CLAIMED',
              ':available': 'AVAILABLE',
              ':claimId': claimId,
              ':vol': input.volunteerId,
              ':v': bundle.version,
              ':next': bundle.version + 1,
              ':at': at,
              ':exp': claim.expiresAt,
            },
          },
        },
        stockUpdate(db, {
          pointId: bundle.pointId,
          itemType: bundle.itemType,
          size: bundle.size,
          delta: { onHand: -bundle.qty, claimed: bundle.qty },
          at,
        }),
        {
          Put: {
            TableName: db.table,
            Item: {
              ...keys.claim(claimId),
              GSI1PK: gsi.volunteer(input.volunteerId),
              GSI1SK: at,
              GSI2PK: gsi.activeClaims,
              GSI2SK: claim.expiresAt,
              entity: 'CLAIM',
              ...claim,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        {
          // TTL backstop: DynamoDB deletes this after expiry; the Stream REMOVE event releases the claim.
          Put: {
            TableName: db.table,
            Item: { ...keys.lease(claimId), entity: 'LEASE', claimId, expiresAt: claim.expiresAt, ttl: Math.ceil(Date.parse(claim.expiresAt) / 1000) },
          },
        },
        ledger,
      ];
      return { kind: 'write', items, result: { ok: true, claim, replayed: false } };
    },
  );
  return result.ok ? { ...result, replayed } : result;
}

// ======================================================================================
// Transitions after a claim: release (cancel / expiry), pickup, delivery.
// ======================================================================================

export type TransitionResult =
  | { ok: true; claim: Claim; replayed: boolean }
  | { ok: false; reason: 'NOT_FOUND' | 'NOT_YOUR_CLAIM' | 'INVALID_STATE' | 'CLAIM_EXPIRED' | 'NOT_EXPIRED' | 'NO_SUCH_SUGGESTION' };

function fail(reason: Extract<TransitionResult, { ok: false }>['reason']): Plan<TransitionResult> {
  return { kind: 'done', result: { ok: false, reason } };
}

export interface ReleaseInput {
  claimId: string;
  reason: 'CANCELLED' | 'EXPIRED';
  /** Required for CANCELLED (only the owner can cancel). */
  volunteerId?: string;
  idempotencyKey?: string;
  now?: Clock;
}

/** CLAIMED -> RELEASED/EXPIRED, units go back from `claimed` to `onHand`, bundle is claimable again. */
export async function releaseClaim(db: Db, input: ReleaseInput): Promise<TransitionResult> {
  const now = input.now ?? systemClock;
  const { result, replayed } = await runTransaction<TransitionResult>(
    db,
    { op: 'release', params: { claimId: input.claimId, reason: input.reason, volunteerId: input.volunteerId ?? null }, idempotencyKey: input.idempotencyKey },
    async () => {
      const claim = await getClaim(db, input.claimId);
      if (!claim) return fail('NOT_FOUND');
      if (claim.status !== 'CLAIMED') return fail('INVALID_STATE');
      const at = now().toISOString();
      if (input.reason === 'CANCELLED' && claim.volunteerId !== input.volunteerId) return fail('NOT_YOUR_CLAIM');
      if (input.reason === 'EXPIRED' && claim.expiresAt > at) return fail('NOT_EXPIRED');

      const newStatus = input.reason === 'EXPIRED' ? 'EXPIRED' : 'RELEASED';
      const updated: Claim = { ...claim, status: newStatus, updatedAt: at };
      const { item: ledger } = ledgerPut(db, {
        type: newStatus,
        pointId: claim.pointId,
        itemType: claim.itemType,
        size: claim.size,
        qty: claim.qty,
        delta: { claimed: -claim.qty, onHand: claim.qty },
        bundleId: claim.bundleId,
        claimId: claim.claimId,
        volunteerId: claim.volunteerId,
        at,
      });

      const claimCondition =
        input.reason === 'EXPIRED' ? '#status = :claimed AND expiresAt <= :at' : '#status = :claimed AND volunteerId = :vol';
      const items: TxItem[] = [
        {
          Update: {
            TableName: db.table,
            Key: keys.claim(claim.claimId),
            UpdateExpression: 'SET #status = :new, updatedAt = :at REMOVE GSI2PK, GSI2SK',
            ConditionExpression: claimCondition,
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':new': newStatus,
              ':claimed': 'CLAIMED',
              ':at': at,
              ...(input.reason === 'CANCELLED' ? { ':vol': input.volunteerId } : {}),
            },
          },
        },
        {
          Update: {
            TableName: db.table,
            Key: keys.bundle(claim.pointId, claim.bundleId),
            UpdateExpression:
              'SET #status = :available, GSI1PK = :g1pk, GSI1SK = :g1sk, updatedAt = :at ADD #version :one REMOVE claimId, volunteerId, claimExpiresAt',
            ConditionExpression: '#status = :claimed AND claimId = :claimId',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: {
              ':available': 'AVAILABLE',
              ':claimed': 'CLAIMED',
              ':claimId': claim.claimId,
              ':g1pk': gsi.available(claim.itemType, claim.size),
              ':g1sk': gsi.availableSk(claim.pointId, claim.bundleId),
              ':at': at,
              ':one': 1,
            },
          },
        },
        stockUpdate(db, {
          pointId: claim.pointId,
          itemType: claim.itemType,
          size: claim.size,
          delta: { claimed: -claim.qty, onHand: claim.qty },
          at,
        }),
        { Delete: { TableName: db.table, Key: keys.lease(claim.claimId) } }, // claim no longer expirable
        ledger,
      ];
      return { kind: 'write', items, result: { ok: true, claim: updated, replayed: false } };
    },
  );
  if (result.ok) forgetAvailable(db, result.claim.itemType, result.claim.size); // the bundle is available again
  return result.ok ? { ...result, replayed } : result;
}

export interface PickUpInput {
  claimId: string;
  volunteerId: string;
  /** Shelter the volunteer is heading to (used by rerouting). */
  shelterId?: string;
  idempotencyKey?: string;
  now?: Clock;
}

/** CLAIMED -> PICKED_UP, units move `claimed` -> `inTransit`. Races safely against expiry. */
export async function pickUp(db: Db, input: PickUpInput): Promise<TransitionResult> {
  const now = input.now ?? systemClock;
  const { result, replayed } = await runTransaction<TransitionResult>(
    db,
    { op: 'pickup', params: { claimId: input.claimId, volunteerId: input.volunteerId, shelterId: input.shelterId ?? null }, idempotencyKey: input.idempotencyKey },
    async () => {
      const claim = await getClaim(db, input.claimId);
      if (!claim) return fail('NOT_FOUND');
      if (claim.volunteerId !== input.volunteerId) return fail('NOT_YOUR_CLAIM');
      if (claim.status === 'EXPIRED') return fail('CLAIM_EXPIRED');
      if (claim.status !== 'CLAIMED') return fail('INVALID_STATE');
      const at = now().toISOString();
      if (claim.expiresAt <= at) return fail('CLAIM_EXPIRED');

      const updated: Claim = { ...claim, status: 'PICKED_UP', updatedAt: at, ...(input.shelterId ? { shelterId: input.shelterId } : {}) };
      const { item: ledger } = ledgerPut(db, {
        type: 'PICKED_UP',
        pointId: claim.pointId,
        itemType: claim.itemType,
        size: claim.size,
        qty: claim.qty,
        delta: { claimed: -claim.qty, inTransit: claim.qty },
        bundleId: claim.bundleId,
        claimId: claim.claimId,
        volunteerId: claim.volunteerId,
        shelterId: input.shelterId,
        at,
      });
      const items: TxItem[] = [
        {
          Update: {
            TableName: db.table,
            Key: keys.claim(claim.claimId),
            // In transit to a shelter: index it under ENROUTE#<shelter> (ordered by pickup time) so a need change
            // at that shelter can find exactly the loads heading there.
            UpdateExpression: input.shelterId
              ? 'SET #status = :picked, updatedAt = :at, shelterId = :shelter, pickedUpAt = :at, GSI2PK = :enroute, GSI2SK = :at'
              : 'SET #status = :picked, updatedAt = :at, pickedUpAt = :at REMOVE GSI2PK, GSI2SK',
            ConditionExpression: '#status = :claimed AND volunteerId = :vol AND expiresAt > :at',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':picked': 'PICKED_UP',
              ':claimed': 'CLAIMED',
              ':vol': input.volunteerId,
              ':at': at,
              ...(input.shelterId ? { ':shelter': input.shelterId, ':enroute': gsi.enroute(input.shelterId) } : {}),
            },
          },
        },
        {
          Update: {
            TableName: db.table,
            Key: keys.bundle(claim.pointId, claim.bundleId),
            UpdateExpression: 'SET #status = :transit, updatedAt = :at ADD #version :one REMOVE claimExpiresAt',
            ConditionExpression: '#status = :claimed AND claimId = :claimId',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: { ':transit': 'IN_TRANSIT', ':claimed': 'CLAIMED', ':claimId': claim.claimId, ':at': at, ':one': 1 },
          },
        },
        stockUpdate(db, {
          pointId: claim.pointId,
          itemType: claim.itemType,
          size: claim.size,
          delta: { claimed: -claim.qty, inTransit: claim.qty },
          at,
        }),
        { Delete: { TableName: db.table, Key: keys.lease(claim.claimId) } }, // claim no longer expirable
        ledger,
      ];
      return { kind: 'write', items, result: { ok: true, claim: updated, replayed: false } };
    },
  );
  return result.ok ? { ...result, replayed } : result;
}

export interface DeliverInput {
  claimId: string;
  volunteerId: string;
  shelterId: string;
  idempotencyKey?: string;
  now?: Clock;
}

/** PICKED_UP -> DELIVERED, units move `inTransit` -> `delivered`, shelter's need records the delivery. */
export async function deliver(db: Db, input: DeliverInput): Promise<TransitionResult> {
  const now = input.now ?? systemClock;
  const { result, replayed } = await runTransaction<TransitionResult>(
    db,
    { op: 'deliver', params: { claimId: input.claimId, volunteerId: input.volunteerId, shelterId: input.shelterId }, idempotencyKey: input.idempotencyKey },
    async () => {
      const claim = await getClaim(db, input.claimId);
      if (!claim) return fail('NOT_FOUND');
      if (claim.volunteerId !== input.volunteerId) return fail('NOT_YOUR_CLAIM');
      if (claim.status !== 'PICKED_UP') return fail('INVALID_STATE');
      const at = now().toISOString();
      const updated: Claim = { ...claim, status: 'DELIVERED', shelterId: input.shelterId, updatedAt: at };
      const { item: ledger } = ledgerPut(db, {
        type: 'DELIVERED',
        pointId: claim.pointId,
        itemType: claim.itemType,
        size: claim.size,
        qty: claim.qty,
        delta: { inTransit: -claim.qty, delivered: claim.qty },
        bundleId: claim.bundleId,
        claimId: claim.claimId,
        volunteerId: claim.volunteerId,
        shelterId: input.shelterId,
        at,
      });
      const items: TxItem[] = [
        {
          Update: {
            TableName: db.table,
            Key: keys.claim(claim.claimId),
            UpdateExpression: 'SET #status = :delivered, shelterId = :shelter, updatedAt = :at REMOVE GSI2PK, GSI2SK, reroute',
            ConditionExpression: '#status = :picked AND volunteerId = :vol',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':delivered': 'DELIVERED', ':picked': 'PICKED_UP', ':vol': input.volunteerId, ':shelter': input.shelterId, ':at': at },
          },
        },
        {
          Update: {
            TableName: db.table,
            Key: keys.bundle(claim.pointId, claim.bundleId),
            UpdateExpression: 'SET #status = :delivered, updatedAt = :at ADD #version :one',
            ConditionExpression: '#status = :transit AND claimId = :claimId',
            ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
            ExpressionAttributeValues: { ':delivered': 'DELIVERED', ':transit': 'IN_TRANSIT', ':claimId': claim.claimId, ':at': at, ':one': 1 },
          },
        },
        stockUpdate(db, {
          pointId: claim.pointId,
          itemType: claim.itemType,
          size: claim.size,
          delta: { inTransit: -claim.qty, delivered: claim.qty },
          at,
        }),
        {
          Update: {
            TableName: db.table,
            Key: keys.need(input.shelterId, claim.itemType, claim.size),
            UpdateExpression: 'SET shelterId = :s, itemType = :it, #size = :sz, updatedAt = :at ADD delivered :q',
            ExpressionAttributeNames: { '#size': 'size' },
            ExpressionAttributeValues: { ':s': input.shelterId, ':it': claim.itemType, ':sz': claim.size, ':at': at, ':q': claim.qty },
          },
        },
        ledger,
      ];
      return { kind: 'write', items, result: { ok: true, claim: updated, replayed: false } };
    },
  );
  return result.ok ? { ...result, replayed } : result;
}

/** A9: a volunteer's claims, newest first. */
export async function listVolunteerClaims(db: Db, volunteerId: string, limit = 50): Promise<Claim[]> {
  const res = await db.doc.send(
    new QueryCommand({
      TableName: db.table,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': gsi.volunteer(volunteerId) },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  return (res.Items ?? []).map((i) => strip<Claim>(i));
}

export { getClaim };
