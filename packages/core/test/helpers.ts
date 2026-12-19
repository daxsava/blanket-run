import { randomUUID } from 'node:crypto';
import { createDb, donate, dropTable, ensureTable, putPoint, type Db } from '../src/index.ts';

export async function freshDb(): Promise<Db> {
  const db = createDb({
    table: `test-${randomUUID().slice(0, 8)}`,
    endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
  });
  await ensureTable(db);
  return db;
}

export async function cleanup(db: Db) {
  await dropTable(db);
}

export const POINTS = [
  { pointId: 'p-hazratganj', name: 'Hazratganj', address: 'Hazratganj, Lucknow', lat: 26.8500, lng: 80.9462 },
  { pointId: 'p-aliganj', name: 'Aliganj', address: 'Aliganj, Lucknow', lat: 26.8937, lng: 80.9425 },
  { pointId: 'p-gomti', name: 'Gomti Nagar', address: 'Gomti Nagar, Lucknow', lat: 26.8524, lng: 81.0060 },
];

/** 3 points, each with two bundles of 10 adult blankets. Returns the bundles. */
export async function seedSmall(db: Db) {
  for (const p of POINTS) await putPoint(db, p);
  const bundles = [];
  for (const p of POINTS) {
    for (let i = 0; i < 2; i++) {
      bundles.push((await donate(db, { pointId: p.pointId, itemType: 'BLANKET_ADULT', size: 'STD', qty: 10 })).bundle);
    }
  }
  return bundles;
}
