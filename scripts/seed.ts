import { createDb, donate, dropTable, ensureTable, putPoint, putShelter, runAudit, setNeed } from '@blanketrun/core';
import { NEEDS, POINTS, SHELTERS, STOCK } from './seed-data.ts';

const db = createDb();
const isLocal = Boolean(process.env.DYNAMODB_ENDPOINT);
if (!isLocal && !process.argv.includes('--force')) {
  console.error('Refusing to reset a non-local table. Set DYNAMODB_ENDPOINT or pass --force.');
  process.exit(1);
}

console.log(`Resetting table ${db.table} at ${process.env.DYNAMODB_ENDPOINT ?? 'AWS'}…`);
await dropTable(db);
await ensureTable(db);

for (const p of POINTS) await putPoint(db, p);
for (const s of SHELTERS) await putShelter(db, s);

// Stock goes in through donate() so every unit has a DONATION_IN ledger event from day one.
let bundles = 0;
for (const [pointId, itemType, size, qty, count] of STOCK) {
  for (let i = 0; i < count; i++) {
    await donate(db, { pointId, itemType, size, qty });
    bundles++;
  }
}

const now = Date.now();
for (const [shelterId, itemType, size, requested, hoursOpen] of NEEDS) {
  await setNeed(db, { shelterId, itemType, size, requested, at: new Date(now - hoursOpen * 3600_000).toISOString() });
}

const audit = await runAudit(db);
console.log(`Seeded ${POINTS.length} points, ${SHELTERS.length} shelters, ${bundles} bundles, ${NEEDS.length} needs.`);
console.log(`Audit: ${audit.ok ? 'OK' : 'MISMATCH'} (${audit.totalEvents} ledger events)`);
