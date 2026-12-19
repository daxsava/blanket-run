import { listPoints } from './catalog.ts';
import type { Db } from './db.ts';
import { BUCKET_FOR_STATUS } from './stock.ts';
import { queryAll, strip } from './tx.ts';
import { BUCKETS, type Bucket, type Buckets, type Bundle, type ItemType, type LedgerEvent, type StockCounter } from './types.ts';

export interface AuditRow {
  pointId: string;
  pointName: string;
  itemType: ItemType;
  size: string;
  /** What the live stock counter says. */
  counter: Buckets;
  /** What replaying every ledger event from zero says. */
  replayed: Buckets;
  /** What summing the bundles by status says (independent third view). */
  fromBundles: Buckets;
  events: number;
  ok: boolean;
}

export interface AuditReport {
  ok: boolean;
  checkedAt: string;
  totalEvents: number;
  rows: AuditRow[];
}

const zero = (): Buckets => ({ onHand: 0, claimed: 0, inTransit: 0, delivered: 0 });
const same = (a: Buckets, b: Buckets) => BUCKETS.every((k) => a[k] === b[k]);

/**
 * Proof of accuracy: for every (point, item, size), replay the ledger from zero and compare it with the
 * live counter AND with the bundles themselves. All three must agree, and no bucket may be negative.
 */
export async function runAudit(db: Db): Promise<AuditReport> {
  const points = await listPoints(db);
  const rows: AuditRow[] = [];
  let totalEvents = 0;

  for (const point of points) {
    const [ledgerItems, pointItems] = await Promise.all([
      queryAll(db, {
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `LEDGER#${point.pointId}` },
        ConsistentRead: true,
      }),
      queryAll(db, {
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `POINT#${point.pointId}` },
        ConsistentRead: true,
      }),
    ]);

    const groups = new Map<string, { itemType: ItemType; size: string; counter: Buckets; replayed: Buckets; fromBundles: Buckets; events: number }>();
    const group = (itemType: ItemType, size: string) => {
      const k = `${itemType}#${size}`;
      let g = groups.get(k);
      if (!g) {
        g = { itemType, size, counter: zero(), replayed: zero(), fromBundles: zero(), events: 0 };
        groups.set(k, g);
      }
      return g;
    };

    for (const raw of ledgerItems) {
      const e = strip<LedgerEvent>(raw);
      const g = group(e.itemType, e.size);
      g.events++;
      for (const [bucket, d] of Object.entries(e.delta) as [Bucket, number][]) g.replayed[bucket] += d;
    }
    totalEvents += ledgerItems.length;

    for (const raw of pointItems) {
      const sk = String(raw.SK);
      if (sk.startsWith('STOCK#')) {
        const s = strip<StockCounter>(raw);
        const g = group(s.itemType, s.size);
        for (const b of BUCKETS) g.counter[b] = s[b] ?? 0;
      } else if (sk.startsWith('BUNDLE#')) {
        const b = strip<Bundle>(raw);
        group(b.itemType, b.size).fromBundles[BUCKET_FOR_STATUS[b.status]] += b.qty;
      }
    }

    for (const g of groups.values()) {
      const nonNegative = BUCKETS.every((b) => g.counter[b] >= 0);
      rows.push({
        pointId: point.pointId,
        pointName: point.name,
        ...g,
        ok: nonNegative && same(g.counter, g.replayed) && same(g.counter, g.fromBundles),
      });
    }
  }

  rows.sort((a, b) => a.pointName.localeCompare(b.pointName) || a.itemType.localeCompare(b.itemType) || a.size.localeCompare(b.size));
  return { ok: rows.every((r) => r.ok), checkedAt: new Date().toISOString(), totalEvents, rows };
}
