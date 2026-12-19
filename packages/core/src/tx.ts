import { createHash } from 'node:crypto';
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type QueryCommandInput,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { Db } from './db.ts';
import { keys } from './keys.ts';

export type TxItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * A plan is computed from a fresh, strongly-consistent read on every attempt.
 * - `write`: run these items as one transaction; on success return `result`.
 * - `done`:  nothing to write (e.g. a clean rejection); return `result` as is.
 */
export type Plan<T> =
  | { kind: 'write'; items: TxItem[]; result: T }
  /**
   * `notOurs: true` = the plan can prove the state it saw was not made by an earlier attempt of this request
   * (e.g. the bundle is held by a different volunteer), so the idempotency re-check can be skipped.
   */
  | { kind: 'done'; result: T; notOurs?: boolean };

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

export function requestHash(op: string, params: unknown): string {
  return createHash('sha256').update(JSON.stringify({ op, params })).digest('hex');
}

interface IdempotencyRecord<T> {
  op: string;
  requestHash: string;
  result: T;
}

async function readIdempotency<T>(db: Db, key: string): Promise<IdempotencyRecord<T> | undefined> {
  const res = await db.doc.send(
    new GetCommand({ TableName: db.table, Key: keys.idempotency(key), ConsistentRead: true }),
  );
  return res.Item as IdempotencyRecord<T> | undefined;
}

function cancellationCodes(err: unknown): string[] | undefined {
  if (!(err instanceof Error) || err.name !== 'TransactionCanceledException') return undefined;
  const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
  return reasons.map((r) => r.Code ?? 'None');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RunOptions {
  op: string;
  params: unknown;
  idempotencyKey?: string;
  maxAttempts?: number;
}

/**
 * Runs a state change as a single TransactWriteItems with:
 *  - an optional idempotency record in the SAME transaction (attribute_not_exists), so a retried
 *    request is applied at most once and later retries get the original result back;
 *  - re-planning on cancellation: TransactionConflict (another tx touching the same items) is retried
 *    with jittered backoff, ConditionalCheckFailed re-reads state so the plan can return a clean rejection.
 */
export async function runTransaction<T>(
  db: Db,
  opts: RunOptions,
  plan: () => Promise<Plan<T>>,
): Promise<{ result: T; replayed: boolean }> {
  const hash = requestHash(opts.op, opts.params);
  const key = opts.idempotencyKey;
  const maxAttempts = opts.maxAttempts ?? 10;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (key) {
      const prior = await readIdempotency<T>(db, key);
      if (prior) {
        if (prior.requestHash !== hash || prior.op !== opts.op) {
          throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used for a different request');
        }
        return { result: prior.result, replayed: true };
      }
    }

    const p = await plan();
    if (p.kind === 'done') {
      // The plan may have observed the effects of an earlier attempt of THIS request that committed
      // after our idempotency check above (e.g. "bundle already claimed" — by us). The transaction that
      // made those effects visible also wrote the idempotency record, so re-check before rejecting.
      if (key && !p.notOurs) {
        const prior = await readIdempotency<T>(db, key);
        if (prior && prior.requestHash === hash && prior.op === opts.op) return { result: prior.result, replayed: true };
      }
      return { result: p.result, replayed: false };
    }

    const items: TxItem[] = key
      ? [
          {
            Put: {
              TableName: db.table,
              Item: {
                ...keys.idempotency(key),
                op: opts.op,
                requestHash: hash,
                result: p.result,
                ttl: Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SECONDS,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          ...p.items,
        ]
      : p.items;

    try {
      await db.doc.send(new TransactWriteCommand({ TransactItems: items }));
      return { result: p.result, replayed: false };
    } catch (err) {
      const codes = cancellationCodes(err);
      if (!codes) throw err;
      // Our idempotency record already exists: loop round and return the stored result.
      if (key && codes[0] === 'ConditionalCheckFailed') continue;
      if (codes.includes('TransactionConflict')) {
        await sleep(Math.min(250, 10 * 2 ** attempt) * (0.5 + Math.random()));
      }
      // ConditionalCheckFailed elsewhere: state changed under us — re-plan from a fresh read.
    }
  }
  throw new DomainError('TOO_MUCH_CONTENTION', `Gave up after ${maxAttempts} attempts`);
}

/** Query with pagination. */
export async function queryAll<T = Record<string, unknown>>(db: Db, input: Omit<QueryCommandInput, 'TableName'>): Promise<T[]> {
  const out: T[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const res = await db.doc.send(new QueryCommand({ ...input, TableName: db.table, ExclusiveStartKey }));
    out.push(...((res.Items ?? []) as T[]));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}

/** Remove key/index attributes before returning an item to callers. */
export function strip<T>(item: Record<string, unknown>): T {
  const { PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, ttl, ...rest } = item;
  void PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, ttl;
  return rest as T;
}
