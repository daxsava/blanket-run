import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { Db } from './db.ts';
import { distanceKm } from './geo.ts';
import { gsi, keys } from './keys.ts';
import { queryAll, strip } from './tx.ts';
import type { Alternative, Bundle, CollectionPoint, GeoPoint, ItemType, Shelter, StockCounter } from './types.ts';

// ---------- collection points ----------

export async function putPoint(db: Db, p: CollectionPoint): Promise<void> {
  await db.doc.send(
    new PutCommand({
      TableName: db.table,
      Item: { ...keys.point(p.pointId), GSI1PK: gsi.points, GSI1SK: p.name, entity: 'POINT', ...p },
    }),
  );
  pointCache.delete(db);
}

export async function listPoints(db: Db): Promise<CollectionPoint[]> {
  const items = await queryAll(db, {
    IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk',
    ExpressionAttributeValues: { ':pk': gsi.points },
  });
  return items.map((i) => strip<CollectionPoint>(i));
}

/** Points change rarely; cache them for alternative lookups so a rejection stays well under 1 s. */
// Caches the promise, so concurrent callers (a burst of race losers) share one in-flight read.
const pointCache = new WeakMap<Db, { at: number; byId: Promise<Map<string, CollectionPoint>> }>();
export function pointsById(db: Db): Promise<Map<string, CollectionPoint>> {
  const hit = pointCache.get(db);
  if (hit && Date.now() - hit.at < 60_000) return hit.byId;
  const byId = listPoints(db).then((points) => new Map(points.map((p) => [p.pointId, p])));
  pointCache.set(db, { at: Date.now(), byId });
  byId.catch(() => pointCache.delete(db));
  return byId;
}

export interface PointDetail {
  point: CollectionPoint;
  stock: StockCounter[];
  bundles: Bundle[];
}

/** A2: one Query returns the point, its stock counters and its bundles. */
export async function getPointDetail(db: Db, pointId: string): Promise<PointDetail | undefined> {
  const items = await queryAll(db, {
    KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': `POINT#${pointId}` },
  });
  const meta = items.find((i) => i.SK === 'META');
  if (!meta) return undefined;
  return {
    point: strip<CollectionPoint>(meta),
    stock: items.filter((i) => String(i.SK).startsWith('STOCK#')).map((i) => strip<StockCounter>(i)),
    bundles: items.filter((i) => String(i.SK).startsWith('BUNDLE#')).map((i) => strip<Bundle>(i)),
  };
}

export async function getBundle(db: Db, pointId: string, bundleId: string): Promise<Bundle | undefined> {
  const res = await db.doc.send(
    new GetCommand({ TableName: db.table, Key: keys.bundle(pointId, bundleId), ConsistentRead: true }),
  );
  return res.Item ? strip<Bundle>(res.Item) : undefined;
}

// ---------- shelters ----------

export async function putShelter(db: Db, s: Shelter): Promise<void> {
  await db.doc.send(
    new PutCommand({
      TableName: db.table,
      Item: { ...keys.shelter(s.shelterId), GSI1PK: gsi.shelters, GSI1SK: s.name, entity: 'SHELTER', ...s },
    }),
  );
}

export async function listShelters(db: Db): Promise<Shelter[]> {
  const items = await queryAll(db, {
    IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk',
    ExpressionAttributeValues: { ':pk': gsi.shelters },
  });
  return items.map((i) => toShelter(i));
}

export interface Need {
  shelterId: string;
  itemType: ItemType;
  size: string;
  requested: number;
  delivered: number;
  openedAt: string;
  updatedAt: string;
  version: number;
}

export async function getShelterDetail(db: Db, shelterId: string): Promise<{ shelter: Shelter; needs: Need[] } | undefined> {
  const items = await queryAll(db, {
    KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': `SHELTER#${shelterId}` },
  });
  const meta = items.find((i) => i.SK === 'META');
  if (!meta) return undefined;
  return {
    shelter: toShelter(meta),
    needs: items
      .filter((i) => String(i.SK).startsWith('NEED#'))
      .map((i) => {
        const n = strip<Partial<Need>>(i);
        return { ...n, delivered: n.delivered ?? 0, requested: n.requested ?? 0 } as Need;
      }),
  };
}

/** Shelter sets how many of an item it still wants. `openedAt` is kept from the first request. */
export async function setNeed(
  db: Db,
  args: { shelterId: string; itemType: ItemType; size: string; requested: number; at?: string },
): Promise<void> {
  const at = args.at ?? new Date().toISOString();
  await db.doc.send(
    new UpdateCommand({
      TableName: db.table,
      Key: keys.need(args.shelterId, args.itemType, args.size),
      UpdateExpression:
        'SET shelterId = :s, itemType = :it, #size = :sz, requested = :r, openedAt = if_not_exists(openedAt, :at), updatedAt = :at ADD #version :one',
      ExpressionAttributeNames: { '#size': 'size', '#version': 'version' },
      ExpressionAttributeValues: {
        ':s': args.shelterId,
        ':it': args.itemType,
        ':sz': args.size,
        ':r': args.requested,
        ':at': at,
        ':one': 1,
      },
    }),
  );
}

// ---------- alternatives ----------

/**
 * A4: the sparse AVAIL# index only contains bundles that are AVAILABLE right now,
 * so this is one Query plus an in-memory distance sort.
 */
/**
 * Available bundles of one item. When many claims lose at once (19 losers of a race), they share one query:
 * concurrent callers join the in-flight read, and its result is reused for 300 ms. Alternatives are only
 * suggestions (claiming one is still fully checked), so a few hundred ms of staleness is harmless.
 */
const availableCache = new WeakMap<Db, Map<string, { at: number; items: Promise<Record<string, unknown>[]> }>>();
function availableOf(db: Db, itemType: ItemType, size: string): Promise<Record<string, unknown>[]> {
  let byKey = availableCache.get(db);
  if (!byKey) availableCache.set(db, (byKey = new Map()));
  const key = `${itemType}#${size}`;
  const hit = byKey.get(key);
  if (hit && Date.now() - hit.at < 300) return hit.items;
  const items = queryAll(db, {
    IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :pk',
    ExpressionAttributeValues: { ':pk': gsi.available(itemType, size) },
  });
  byKey.set(key, { at: Date.now(), items });
  items.catch(() => byKey!.delete(key));
  return items;
}

/**
 * Drops this process's cached list for one item, so a bundle that just became available (donation, cancel, expiry)
 * is offered at once by this instance. Other Lambda instances still see it within 300 ms.
 */
export function forgetAvailable(db: Db, itemType: ItemType, size: string): void {
  availableCache.get(db)?.delete(`${itemType}#${size}`);
}

export async function findAlternatives(
  db: Db,
  args: { itemType: ItemType; size: string; near?: GeoPoint; excludeBundleId?: string; limit?: number },
): Promise<Alternative[]> {
  const [items, points] = await Promise.all([availableOf(db, args.itemType, args.size), pointsById(db)]);
  return items
    .map((i) => strip<Bundle>(i))
    .filter((b) => b.status === 'AVAILABLE' && b.bundleId !== args.excludeBundleId)
    .map((b) => {
      const p = points.get(b.pointId);
      return {
        bundleId: b.bundleId,
        pointId: b.pointId,
        pointName: p?.name ?? b.pointId,
        itemType: b.itemType,
        size: b.size,
        qty: b.qty,
        version: b.version,
        distanceKm: p && args.near ? Math.round(distanceKm(args.near, p) * 10) / 10 : 0,
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm || b.qty - a.qty)
    .slice(0, args.limit ?? 3);
}

/** Shelter items also hold the magic-link token hash; it never leaves the server. */
function toShelter(item: Record<string, unknown>): Shelter {
  const { tokenHash, tokenRotatedAt, ...rest } = strip<Shelter & { tokenHash?: string; tokenRotatedAt?: string }>(item);
  void tokenHash, tokenRotatedAt;
  return rest;
}
