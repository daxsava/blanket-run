/**
 * Shelter magic links: a shelter updates its needs without an account.
 *
 * - The link carries a random 256-bit token. Only its SHA-256 hash is stored (TOKEN#<hash>), so a
 *   leaked table backup does not leak working links.
 * - The shelter item records the hash of its *current* token; rotating a link writes a new token and
 *   deletes the old one in one transaction, so old links stop working immediately.
 * - Need edits are optimistic-locked per item (version), so two staff members editing at once cannot
 *   silently overwrite each other.
 */
import { createHash, randomBytes } from 'node:crypto';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { getShelterDetail, type Need } from './catalog.ts';
import type { Db } from './db.ts';
import { keys } from './keys.ts';
import type { TxItem } from './tx.ts';
import { ITEM_TYPES, SIZES, type ItemType, type Shelter } from './types.ts';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Create (or rotate) a shelter's magic-link token. Returns the raw token — show it once, store only the hash. */
export async function rotateShelterToken(db: Db, shelterId: string): Promise<string> {
  const shelter = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.shelter(shelterId), ConsistentRead: true }));
  if (!shelter.Item) throw new Error(`Unknown shelter ${shelterId}`);
  const oldHash = shelter.Item.tokenHash as string | undefined;

  const token = randomBytes(32).toString('base64url');
  const hash = hashToken(token);
  const at = new Date().toISOString();
  const items: TxItem[] = [
    { Put: { TableName: db.table, Item: { ...keys.token(hash), entity: 'TOKEN', shelterId, createdAt: at }, ConditionExpression: 'attribute_not_exists(PK)' } },
    {
      Update: {
        TableName: db.table,
        Key: keys.shelter(shelterId),
        UpdateExpression: 'SET tokenHash = :h, tokenRotatedAt = :at',
        // Guard against two coordinators rotating at once: only replace the hash we saw.
        ConditionExpression: oldHash ? 'tokenHash = :old' : 'attribute_not_exists(tokenHash)',
        ExpressionAttributeValues: { ':h': hash, ':at': at, ...(oldHash ? { ':old': oldHash } : {}) },
      },
    },
  ];
  if (oldHash) items.push({ Delete: { TableName: db.table, Key: keys.token(oldHash) } });
  await db.doc.send(new TransactWriteCommand({ TransactItems: items }));
  return token;
}

/** Returns the shelter id for a valid, current token; undefined otherwise. */
export async function resolveShelterToken(db: Db, token: string): Promise<string | undefined> {
  if (!TOKEN_RE.test(token)) return undefined;
  const hash = hashToken(token);
  const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.token(hash), ConsistentRead: true }));
  const shelterId = res.Item?.shelterId as string | undefined;
  if (!shelterId) return undefined;
  const shelter = await db.doc.send(new GetCommand({ TableName: db.table, Key: keys.shelter(shelterId), ConsistentRead: true }));
  return shelter.Item?.tokenHash === hash ? shelterId : undefined;
}

export interface PortalNeed {
  itemType: ItemType;
  size: string;
  requested: number;
  delivered: number;
  outstanding: number;
  /** 0 = no need recorded yet. */
  version: number;
}

/** Every item/size the shelter could ask for, merged with what it has asked for so far. */
export async function getPortalView(db: Db, shelterId: string): Promise<{ shelter: Shelter; needs: PortalNeed[] } | undefined> {
  const detail = await getShelterDetail(db, shelterId);
  if (!detail) return undefined;
  const byKey = new Map<string, Need>(detail.needs.map((n) => [`${n.itemType}#${n.size}`, n]));
  const needs: PortalNeed[] = ITEM_TYPES.flatMap((itemType) =>
    SIZES[itemType].map((size) => {
      const n = byKey.get(`${itemType}#${size}`);
      const requested = n?.requested ?? 0;
      const delivered = n?.delivered ?? 0;
      return { itemType, size, requested, delivered, outstanding: Math.max(0, requested - delivered), version: n?.version ?? 0 };
    }),
  );
  const { tokenHash, tokenRotatedAt, ...shelter } = detail.shelter as Shelter & { tokenHash?: string; tokenRotatedAt?: string };
  void tokenHash, tokenRotatedAt;
  return { shelter, needs };
}

export interface NeedChange {
  itemType: ItemType;
  size: string;
  /** "How many more do you need tonight?" — stored as requested = delivered + outstanding. */
  outstanding: number;
  /** Version the shelter saw; 0 when it saw no record. */
  expectedVersion: number;
}

export type NeedsUpdateResult = { ok: true } | { ok: false; reason: 'CONFLICT' | 'INVALID' };

export async function updateShelterNeeds(
  db: Db,
  shelterId: string,
  input: { people?: number; needs: NeedChange[] },
): Promise<NeedsUpdateResult> {
  const valid =
    input.needs.length <= 20 &&
    input.needs.every(
      (n) =>
        (ITEM_TYPES as readonly string[]).includes(n.itemType) &&
        SIZES[n.itemType]?.includes(n.size) &&
        Number.isInteger(n.outstanding) &&
        n.outstanding >= 0 &&
        n.outstanding <= 10_000 &&
        Number.isInteger(n.expectedVersion) &&
        n.expectedVersion >= 0,
    ) &&
    (input.people === undefined || (Number.isInteger(input.people) && input.people >= 0 && input.people <= 10_000));
  if (!valid) return { ok: false, reason: 'INVALID' };
  if (input.needs.length === 0 && input.people === undefined) return { ok: true };

  const at = new Date().toISOString();
  // Outstanding before this edit: when a need goes from met (0) to open again, the waiting clock restarts.
  // Safe to read first: every write below is conditioned on the version we read.
  const current = await getPortalView(db, shelterId);
  const wasOpen = new Map(current?.needs.map((x) => [`${x.itemType}#${x.size}`, x.outstanding > 0]) ?? []);
  const items: TxItem[] = input.needs.map((n) => ({
    Update: {
      TableName: db.table,
      Key: keys.need(shelterId, n.itemType, n.size),
      UpdateExpression:
        'SET shelterId = :s, itemType = :it, #size = :sz, requested = if_not_exists(delivered, :zero) + :out, ' +
        `openedAt = ${n.outstanding > 0 && !wasOpen.get(`${n.itemType}#${n.size}`) ? ':at' : 'if_not_exists(openedAt, :at)'}, ` +
        'updatedAt = :at, #version = if_not_exists(#version, :zero) + :one',
      ConditionExpression: n.expectedVersion === 0 ? 'attribute_not_exists(#version)' : '#version = :v',
      ExpressionAttributeNames: { '#size': 'size', '#version': 'version' },
      ExpressionAttributeValues: {
        ':s': shelterId,
        ':it': n.itemType,
        ':sz': n.size,
        ':out': n.outstanding,
        ':zero': 0,
        ':one': 1,
        ':at': at,
        ...(n.expectedVersion === 0 ? {} : { ':v': n.expectedVersion }),
      },
    },
  }));
  if (input.people !== undefined) {
    items.push({
      Update: {
        TableName: db.table,
        Key: keys.shelter(shelterId),
        UpdateExpression: 'SET people = :p, updatedAt = :at',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':p': input.people, ':at': at },
      },
    });
  }
  try {
    await db.doc.send(new TransactWriteCommand({ TransactItems: items }));
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.name === 'TransactionCanceledException') return { ok: false, reason: 'CONFLICT' };
    throw err;
  }
}
