/**
 * Rerouting mid-route.
 *
 * Triggered (via DynamoDB Streams) whenever a shelter's outstanding need for an item changes — the shelter
 * lowered it on its magic-link page, or another volunteer's delivery filled it.
 *
 * 1. Load every claim PICKED_UP and heading to that shelter for that item (sparse GSI2 ENROUTE#<shelter>),
 *    oldest pickup first. Earlier pickups keep their slot; later ones absorb any surplus.
 * 2. For each load that is now (partly) surplus, score every other shelter by how much of the surplus it can
 *    still use (its need minus loads already heading there) and how far it is from the original destination.
 * 3. Write the best option onto the claim as a suggestion. The volunteer accepts or ignores it; nothing moves
 *    without them. If nobody else needs the item, the suggestion says so ("deliver anyway").
 *
 * Every write is conditional on the claim still being in transit to that shelter, so a suggestion can never
 * land on a delivered or already-rerouted claim. Accepting re-evaluates the new destination, so two volunteers
 * sent to the same place can't silently overfill it.
 */
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { getShelterDetail, listShelters, type Need } from './catalog.ts';
import type { Db } from './db.ts';
import { distanceKm } from './geo.ts';
import { gsi, keys } from './keys.ts';
import { shelterPriority, type Priority } from './priority.ts';
import { tonightMinC } from './weather.ts';
import { getClaim, type TransitionResult } from './operations.ts';
import { queryAll, runTransaction, strip } from './tx.ts';
import type { Claim, ItemType, RerouteSuggestion, Shelter } from './types.ts';

type Clock = () => Date;

const outstanding = (n?: Pick<Need, 'requested' | 'delivered'>) => Math.max(0, (n?.requested ?? 0) - (n?.delivered ?? 0));

export async function listEnroute(db: Db, shelterId: string): Promise<Claim[]> {
  const items = await queryAll(db, {
    IndexName: 'GSI2',
    KeyConditionExpression: 'GSI2PK = :pk',
    ExpressionAttributeValues: { ':pk': gsi.enroute(shelterId) },
  });
  return items.map((i) => strip<Claim>(i)).filter((c) => c.status === 'PICKED_UP');
}

export interface Candidate {
  shelter: Shelter;
  /** Units it still needs after loads already heading there. */
  netNeed: number;
  distanceKm: number;
  priority: Priority;
  score: number;
}

/**
 * Score = 50% how much of the surplus it absorbs + 30% closeness (from the original destination, which is
 * where the volunteer is heading) + 20% urgency (tonight's cold, people, waiting time — see priority.ts).
 */
export function scoreCandidate(netNeed: number, surplus: number, km: number, urgency = 0): number {
  const coverage = Math.min(netNeed, surplus) / surplus;
  const closeness = 1 / (1 + km / 3);
  return Math.round((0.5 * coverage + 0.3 * closeness + 0.2 * (urgency / 100)) * 1000) / 1000;
}

async function rankCandidates(
  db: Db,
  args: { itemType: ItemType; size: string; from: Shelter; surplus: number; allocated: Map<string, number>; now: Clock },
): Promise<Candidate[]> {
  const shelters = (await listShelters(db)).filter((s) => s.shelterId !== args.from.shelterId);
  const rows = await Promise.all(
    shelters.map(async (s) => {
      const [detail, inbound, forecast] = await Promise.all([
        getShelterDetail(db, s.shelterId),
        listEnroute(db, s.shelterId),
        tonightMinC(db, s.lat, s.lng, { now: args.now }),
      ]);
      const priority = shelterPriority(detail?.shelter ?? s, detail?.needs ?? [], forecast.minC, forecast.source, args.now());
      const need = outstanding(detail?.needs.find((n) => n.itemType === args.itemType && n.size === args.size));
      const coming = inbound.filter((c) => c.itemType === args.itemType && c.size === args.size).reduce((n, c) => n + c.qty, 0);
      const netNeed = need - coming - (args.allocated.get(s.shelterId) ?? 0);
      const km = Math.round(distanceKm(args.from, s) * 10) / 10;
      return { shelter: s, netNeed, distanceKm: km, priority, score: netNeed > 0 ? scoreCandidate(netNeed, args.surplus, km, priority.score) : 0 };
    }),
  );
  return rows.filter((r) => r.netNeed > 0).sort((a, b) => b.score - a.score);
}

export interface RerouteOutcome {
  suggested: { claimId: string; toShelterId: string | null; surplus: number }[];
  cleared: string[];
}

export async function evaluateReroutes(db: Db, shelterId: string, itemType: ItemType, size: string, now: Clock = () => new Date()): Promise<RerouteOutcome> {
  const outcome: RerouteOutcome = { suggested: [], cleared: [] };
  const detail = await getShelterDetail(db, shelterId);
  if (!detail) return outcome;
  let remaining = outstanding(detail.needs.find((n) => n.itemType === itemType && n.size === size));

  const loads = (await listEnroute(db, shelterId))
    .filter((c) => c.itemType === itemType && c.size === size)
    .sort((a, b) => (a.pickedUpAt ?? a.updatedAt).localeCompare(b.pickedUpAt ?? b.updatedAt));

  // Units we promise to each candidate during this run, so two surplus loads don't both get sent to fill the same gap.
  const allocated = new Map<string, number>();

  for (const claim of loads) {
    if (remaining >= claim.qty) {
      remaining -= claim.qty;
      if (claim.reroute && claim.reroute.fromShelterId === shelterId) {
        if (await clearSuggestion(db, claim, shelterId)) outcome.cleared.push(claim.claimId);
      }
      continue;
    }
    const surplus = claim.qty - remaining;
    remaining = 0;

    const [best] = await rankCandidates(db, { itemType, size, from: detail.shelter, surplus, allocated, now });
    if (best) allocated.set(best.shelter.shelterId, (allocated.get(best.shelter.shelterId) ?? 0) + Math.min(surplus, best.netNeed));

    const suggestion: RerouteSuggestion = best
      ? {
          fromShelterId: shelterId,
          fromShelterName: detail.shelter.name,
          surplus,
          toShelterId: best.shelter.shelterId,
          toShelterName: best.shelter.name,
          toNeed: best.netNeed,
          distanceKm: best.distanceKm,
          toReason: best.priority.reason,
          why: `${detail.shelter.name} needs ${surplus} fewer; ${best.shelter.name} still needs ${best.netNeed} (${best.distanceKm} km away; ${best.priority.reason})`,
          createdAt: now().toISOString(),
        }
      : {
          fromShelterId: shelterId,
          fromShelterName: detail.shelter.name,
          surplus,
          toShelterId: null,
          why: `${detail.shelter.name} needs ${surplus} fewer, and no other shelter needs this item right now`,
          createdAt: now().toISOString(),
        };

    const same = claim.reroute && claim.reroute.toShelterId === suggestion.toShelterId && claim.reroute.surplus === surplus;
    const dismissed = (claim as Claim & { rerouteDismissed?: { toShelterId: string | null; surplus: number } }).rerouteDismissed;
    const alreadyDismissed = dismissed && dismissed.toShelterId === suggestion.toShelterId && dismissed.surplus === surplus;
    if (same || alreadyDismissed) continue;

    if (await writeSuggestion(db, claim, shelterId, suggestion)) {
      outcome.suggested.push({ claimId: claim.claimId, toShelterId: suggestion.toShelterId, surplus });
      console.log(JSON.stringify({ level: 'info', msg: 'reroute_suggested', claimId: claim.claimId, ...suggestion }));
    }
  }
  return outcome;
}

async function writeSuggestion(db: Db, claim: Claim, shelterId: string, suggestion: RerouteSuggestion): Promise<boolean> {
  try {
    await db.doc.send(
      new UpdateCommand({
        TableName: db.table,
        Key: keys.claim(claim.claimId),
        UpdateExpression: 'SET reroute = :r',
        // Only while the load is still in transit to the shelter whose need changed.
        ConditionExpression: '#status = :picked AND shelterId = :s',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':r': suggestion, ':picked': 'PICKED_UP', ':s': shelterId },
      }),
    );
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

async function clearSuggestion(db: Db, claim: Claim, shelterId: string): Promise<boolean> {
  try {
    await db.doc.send(
      new UpdateCommand({
        TableName: db.table,
        Key: keys.claim(claim.claimId),
        UpdateExpression: 'REMOVE reroute',
        ConditionExpression: '#status = :picked AND shelterId = :s AND attribute_exists(reroute)',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':picked': 'PICKED_UP', ':s': shelterId },
      }),
    );
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

// ---------- volunteer decisions ----------

export type RerouteDecision = TransitionResult | { ok: false; reason: 'NO_SUCH_SUGGESTION' };

/** Volunteer accepts: destination changes to the suggested shelter (only if that is still the live suggestion). */
export async function acceptReroute(
  db: Db,
  input: { claimId: string; volunteerId: string; toShelterId: string; idempotencyKey?: string; now?: Clock },
): Promise<RerouteDecision> {
  const now = input.now ?? (() => new Date());
  const { result, replayed } = await runTransaction<RerouteDecision>(
    db,
    { op: 'reroute', params: { claimId: input.claimId, volunteerId: input.volunteerId, toShelterId: input.toShelterId }, idempotencyKey: input.idempotencyKey },
    async () => {
      const claim = await getClaim(db, input.claimId);
      if (!claim) return { kind: 'done', result: { ok: false, reason: 'NOT_FOUND' } };
      if (claim.volunteerId !== input.volunteerId) return { kind: 'done', result: { ok: false, reason: 'NOT_YOUR_CLAIM' } };
      if (claim.status !== 'PICKED_UP') return { kind: 'done', result: { ok: false, reason: 'INVALID_STATE' } };
      if (claim.reroute?.toShelterId !== input.toShelterId) return { kind: 'done', result: { ok: false, reason: 'NO_SUCH_SUGGESTION' } };
      const at = now().toISOString();
      const { reroute, ...rest } = claim;
      const updated: Claim = { ...rest, shelterId: input.toShelterId, updatedAt: at };
      void reroute;
      return {
        kind: 'write',
        result: { ok: true, claim: updated, replayed: false },
        items: [
          {
            Update: {
              TableName: db.table,
              Key: keys.claim(claim.claimId),
              UpdateExpression: 'SET shelterId = :to, GSI2PK = :enroute, updatedAt = :at ADD rerouteCount :one REMOVE reroute, rerouteDismissed',
              ConditionExpression: '#status = :picked AND volunteerId = :vol AND reroute.toShelterId = :to',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':to': input.toShelterId,
                ':enroute': gsi.enroute(input.toShelterId),
                ':at': at,
                ':one': 1,
                ':picked': 'PICKED_UP',
                ':vol': input.volunteerId,
              },
            },
          },
        ],
      };
    },
  );
  if (result.ok && !replayed) {
    console.log(JSON.stringify({ level: 'info', msg: 'reroute_accepted', claimId: input.claimId, toShelterId: input.toShelterId }));
    // If two volunteers were sent to fill the same gap, the later one gets a fresh suggestion.
    await evaluateReroutes(db, input.toShelterId, result.claim.itemType, result.claim.size, now);
  }
  return result.ok ? { ...result, replayed } : result;
}

/** Volunteer ignores the suggestion and keeps going. The same suggestion won't be shown again. */
export async function dismissReroute(db: Db, input: { claimId: string; volunteerId: string }): Promise<RerouteDecision> {
  const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.claim(input.claimId), ConsistentRead: true }));
  const claim = res.Item ? strip<Claim>(res.Item) : undefined;
  if (!claim) return { ok: false, reason: 'NOT_FOUND' };
  if (claim.volunteerId !== input.volunteerId) return { ok: false, reason: 'NOT_YOUR_CLAIM' };
  if (!claim.reroute) return { ok: false, reason: 'NO_SUCH_SUGGESTION' };
  try {
    await db.doc.send(
      new UpdateCommand({
        TableName: db.table,
        Key: keys.claim(input.claimId),
        UpdateExpression: 'SET rerouteDismissed = :d REMOVE reroute',
        ConditionExpression: 'volunteerId = :vol AND reroute.createdAt = :created',
        ExpressionAttributeValues: {
          ':d': { toShelterId: claim.reroute.toShelterId, surplus: claim.reroute.surplus },
          ':vol': input.volunteerId,
          ':created': claim.reroute.createdAt,
        },
      }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') return { ok: false, reason: 'NO_SUCH_SUGGESTION' };
    throw err;
  }
  const { reroute, ...rest } = claim;
  void reroute;
  return { ok: true, claim: rest, replayed: false };
}

// ---------- stream trigger ----------

interface NeedImage {
  PK?: string;
  SK?: string;
  shelterId?: string;
  itemType?: ItemType;
  size?: string;
  requested?: number;
  delivered?: number;
}

/** Handles NEED# inserts/updates from the table stream: any change in outstanding need re-evaluates loads en route. */
export async function handleNeedRecords(
  db: Db,
  records: { eventName?: string; dynamodb?: { NewImage?: Record<string, unknown>; OldImage?: Record<string, unknown> } }[],
  now: Clock = () => new Date(),
): Promise<RerouteOutcome[]> {
  const out: RerouteOutcome[] = [];
  for (const r of records) {
    if (r.eventName !== 'MODIFY' && r.eventName !== 'INSERT') continue;
    const n = r.dynamodb?.NewImage ? (unmarshall(r.dynamodb.NewImage as never) as NeedImage) : undefined;
    if (!n?.PK?.startsWith('SHELTER#') || !n.SK?.startsWith('NEED#') || !n.shelterId || !n.itemType || !n.size) continue;
    const o = r.dynamodb?.OldImage ? (unmarshall(r.dynamodb.OldImage as never) as NeedImage) : undefined;
    if (o && outstanding({ requested: o.requested ?? 0, delivered: o.delivered ?? 0 }) === outstanding({ requested: n.requested ?? 0, delivered: n.delivered ?? 0 })) continue;
    out.push(await evaluateReroutes(db, n.shelterId, n.itemType, n.size, now));
  }
  return out;
}
