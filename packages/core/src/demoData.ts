import { BatchWriteCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { putPoint, setNeed } from './catalog.ts';
import type { Db } from './db.ts';
import { gsi, keys } from './keys.ts';
import { donate } from './operations.ts';
import type { CollectionPoint, ItemType, Shelter } from './types.ts';

/**
 * Demo data for Lucknow. Coordinates are real neighbourhood locations; the organisations,
 * people counts and stock are illustrative.
 */
export const POINTS: CollectionPoint[] = [
  {
    pointId: 'p-hazratganj',
    name: 'Hazratganj Collection Point',
    address: 'Community Hall, Halwasiya Market, Hazratganj, Lucknow 226001',
    lat: 26.8504,
    lng: 80.9462,
  },
  {
    pointId: 'p-gomtinagar',
    name: 'Gomti Nagar Collection Point',
    address: 'Vipin Khand Park Gate, Gomti Nagar, Lucknow 226010',
    lat: 26.8530,
    lng: 81.0063,
  },
  {
    pointId: 'p-aliganj',
    name: 'Aliganj Collection Point',
    address: 'Sector K Market, Aliganj, Lucknow 226024',
    lat: 26.8937,
    lng: 80.9425,
  },
  {
    pointId: 'p-alambagh',
    name: 'Alambagh Collection Point',
    address: 'Near Alambagh Bus Terminal, Kanpur Road, Lucknow 226005',
    lat: 26.8146,
    lng: 80.9070,
  },
];

export const SHELTERS: Shelter[] = [
  { shelterId: 's-charbagh', name: 'Rain Basera, Charbagh Station', address: 'Charbagh Railway Station Road, Lucknow 226004', lat: 26.8318, lng: 80.9225, people: 60 },
  { shelterId: 's-kaiserbagh', name: 'Night Shelter, Kaiserbagh Bus Stand', address: 'Kaiserbagh, Lucknow 226001', lat: 26.8573, lng: 80.9327, people: 35 },
  { shelterId: 's-chowk', name: 'Rain Basera, Chowk (near KGMU)', address: 'Shah Mina Road, Chowk, Lucknow 226003', lat: 26.8706, lng: 80.9136, people: 40 },
  { shelterId: 's-aminabad', name: 'Night Shelter, Aminabad', address: 'Aminabad Road, Lucknow 226018', lat: 26.8460, lng: 80.9241, people: 30 },
  { shelterId: 's-indiranagar', name: 'Rain Basera, Indira Nagar', address: 'Munshi Pulia Chauraha, Indira Nagar, Lucknow 226016', lat: 26.8848, lng: 81.0008, people: 45 },
  { shelterId: 's-chinhat', name: 'Rain Basera, Chinhat', address: 'Faizabad Road, Chinhat, Lucknow 226028', lat: 26.8814, lng: 81.0597, people: 25 },
];

/** [pointId, itemType, size, qty per bundle, number of bundles] */
export const STOCK: [string, ItemType, string, number, number][] = [
  ['p-hazratganj', 'BLANKET_ADULT', 'STD', 10, 4],
  ['p-hazratganj', 'JACKET_ADULT', 'L', 5, 2],
  ['p-hazratganj', 'JACKET_KIDS', 'M', 6, 2],
  ['p-gomtinagar', 'BLANKET_ADULT', 'STD', 10, 3],
  ['p-gomtinagar', 'BLANKET_KIDS', 'STD', 8, 2],
  ['p-gomtinagar', 'JACKET_ADULT', 'M', 5, 2],
  ['p-gomtinagar', 'JACKET_ADULT', 'XL', 4, 1],
  ['p-aliganj', 'BLANKET_ADULT', 'STD', 12, 2],
  ['p-aliganj', 'JACKET_KIDS', 'S', 6, 2],
  ['p-aliganj', 'JACKET_ADULT', 'L', 5, 1],
  ['p-alambagh', 'BLANKET_ADULT', 'STD', 10, 3],
  ['p-alambagh', 'BLANKET_KIDS', 'STD', 8, 1],
  ['p-alambagh', 'JACKET_KIDS', 'M', 6, 1],
];

/** [shelterId, itemType, size, requested, hours the request has been open] */
export const NEEDS: [string, ItemType, string, number, number][] = [
  ['s-charbagh', 'BLANKET_ADULT', 'STD', 40, 3],
  ['s-charbagh', 'JACKET_ADULT', 'L', 10, 2],
  ['s-kaiserbagh', 'BLANKET_ADULT', 'STD', 20, 5],
  ['s-kaiserbagh', 'JACKET_KIDS', 'M', 8, 1],
  ['s-chowk', 'BLANKET_ADULT', 'STD', 25, 1],
  ['s-chowk', 'BLANKET_KIDS', 'STD', 10, 4],
  ['s-aminabad', 'JACKET_ADULT', 'M', 10, 6],
  ['s-aminabad', 'BLANKET_ADULT', 'STD', 15, 2],
  ['s-indiranagar', 'BLANKET_ADULT', 'STD', 30, 2],
  ['s-indiranagar', 'JACKET_KIDS', 'S', 12, 3],
  ['s-chinhat', 'BLANKET_ADULT', 'STD', 20, 8],
  ['s-chinhat', 'JACKET_ADULT', 'XL', 4, 1],
];

/**
 * Loads the demo data. Stock goes in through donate() so every unit has a DONATION_IN ledger event from day one.
 * Shelters are only created if missing, so an existing shelter keeps its magic-link token across a reset.
 */
export async function loadDemoData(db: Db, now = Date.now()): Promise<{ bundles: number }> {
  for (const p of POINTS) await putPoint(db, p);
  for (const s of SHELTERS) {
    try {
      await db.doc.send(
        new PutCommand({
          TableName: db.table,
          Item: { ...keys.shelter(s.shelterId), GSI1PK: gsi.shelters, GSI1SK: s.name, entity: 'SHELTER', ...s },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
    } catch (err) {
      if ((err as { name?: string }).name !== 'ConditionalCheckFailedException') throw err;
    }
  }
  let bundles = 0;
  for (const [pointId, itemType, size, qty, count] of STOCK) {
    for (let i = 0; i < count; i++) {
      await donate(db, { pointId, itemType, size, qty });
      bundles++;
    }
  }
  for (const [shelterId, itemType, size, requested, hoursOpen] of NEEDS) {
    await setNeed(db, { shelterId, itemType, size, requested, at: new Date(now - hoursOpen * 3600_000).toISOString() });
  }
  return { bundles };
}

/** Deletes every item for which `keep` returns false. Used on tables we may not drop (the deployed one). */
export async function clearTable(db: Db, keep: (pk: string, sk: string) => boolean = () => false): Promise<number> {
  let deleted = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const page = await db.doc.send(
      new ScanCommand({ TableName: db.table, ProjectionExpression: 'PK, SK', ExclusiveStartKey: start, ConsistentRead: true }),
    );
    const doomed = (page.Items ?? []).filter((i) => !keep(String(i.PK), String(i.SK))).map((i) => ({ PK: i.PK, SK: i.SK }));
    for (let i = 0; i < doomed.length; i += 25) {
      let batch: { DeleteRequest: { Key: Record<string, unknown> } }[] = doomed.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
      while (batch.length) {
        const res = await db.doc.send(new BatchWriteCommand({ RequestItems: { [db.table]: batch } }));
        batch = (res.UnprocessedItems?.[db.table] ?? []) as typeof batch;
      }
    }
    deleted += doomed.length;
    start = page.LastEvaluatedKey;
  } while (start);
  return deleted;
}

/**
 * Demo reset: back to the seeded state between rehearsals, without a redeploy or new magic links.
 * Keeps shelters and their link tokens (so the printed links keep working) and the weather cache;
 * everything else — stock, bundles, claims, leases, needs, ledger, idempotency records — starts fresh.
 * Only behind DEMO_TOOLS. Deleted leases reach the stream handler as REMOVEs of claims that no longer
 * exist, which it treats as no-ops.
 */
export async function resetDemo(db: Db): Promise<{ deleted: number; bundles: number; ms: number }> {
  const started = Date.now();
  const keep = (pk: string, sk: string) =>
    pk.startsWith('TOKEN#') || pk.startsWith('WEATHER#') || (pk.startsWith('SHELTER#') && sk === 'META');
  const deleted = await clearTable(db, keep);
  const { bundles } = await loadDemoData(db);
  console.info(JSON.stringify({ level: 'info', msg: 'demo_reset', deleted, bundles }));
  return { deleted, bundles, ms: Date.now() - started };
}
