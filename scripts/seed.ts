import { mkdirSync, writeFileSync } from 'node:fs';
import { createDb, donate, dropTable, ensureTable, putPoint, putShelter, rotateShelterToken, runAudit, setNeed } from '@blanketrun/core';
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

// Magic links: printed once and saved to .local/ (gitignored). Only token hashes are in the database.
const webUrl = (process.env.WEB_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const lines = ['# Shelter magic links (secret — do not commit or share publicly)', ''];
for (const s of SHELTERS) {
  const token = await rotateShelterToken(db, s.shelterId);
  lines.push(`- **${s.name}**: ${webUrl}/shelter#t=${token}`);
}
mkdirSync('.local', { recursive: true });
writeFileSync('.local/shelter-links.md', lines.join('\n') + '\n');
console.log(`Shelter magic links written to .local/shelter-links.md`);

