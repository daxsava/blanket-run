import type { Db } from './db.ts';
import { keys } from './keys.ts';
import type { TxItem } from './tx.ts';
import { BUCKETS, type BundleStatus, type Bucket, type Delta, type ItemType } from './types.ts';

export const BUCKET_FOR_STATUS: Record<BundleStatus, Bucket> = {
  AVAILABLE: 'onHand',
  CLAIMED: 'claimed',
  IN_TRANSIT: 'inTransit',
  DELIVERED: 'delivered',
};

/**
 * Builds the stock-counter update for a transaction. Every bucket that decreases gets a
 * `bucket >= :qty` condition, so DynamoDB itself refuses any write that would make stock negative.
 */
export function stockUpdate(
  db: Db,
  args: { pointId: string; itemType: ItemType; size: string; delta: Delta; at: string },
): TxItem {
  const names: Record<string, string> = { '#version': 'version', '#size': 'size' };
  const values: Record<string, unknown> = {
    ':one': 1,
    ':pointId': args.pointId,
    ':itemType': args.itemType,
    ':size': args.size,
    ':at': args.at,
  };
  const adds = ['#version :one'];
  const conditions: string[] = [];

  for (const bucket of BUCKETS) {
    const d = args.delta[bucket];
    if (!d) continue;
    names[`#${bucket}`] = bucket;
    values[`:${bucket}`] = d;
    adds.push(`#${bucket} :${bucket}`);
    if (d < 0) {
      values[`:min_${bucket}`] = -d;
      conditions.push(`#${bucket} >= :min_${bucket}`);
    }
  }

  return {
    Update: {
      TableName: db.table,
      Key: keys.stock(args.pointId, args.itemType, args.size),
      UpdateExpression: `SET pointId = :pointId, itemType = :itemType, #size = :size, updatedAt = :at ADD ${adds.join(', ')}`,
      ...(conditions.length ? { ConditionExpression: conditions.join(' AND ') } : {}),
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
}
