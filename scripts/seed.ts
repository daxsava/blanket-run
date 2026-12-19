import { BatchWriteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createDb, donate, dropTable, ensureTable, putPoint, putShelter, rotateShelterToken, runAudit, setNeed, type Db } from '@blanketrun/core';
import { NEEDS, POINTS, SHELTERS, STOCK } from './seed-data.ts';

/**
 * Local (default): drop and recreate the DynamoDB Local table, then seed.
 * --aws: seed the deployed table named in .local/cdk-outputs.json (written by `npm run deploy`). The table is
 *        owned by CloudFormation, so it is emptied item by item instead of dropped. Asks for --yes to confirm.
 */
const aws = process.argv.includes('--aws');
let webUrl = process.env.WEB_URL ?? 'http://localhost:5173';
let db: Db;
if (aws) {
  const file = '.local/cdk-outputs.json';
  if (!existsSync(file)) throw new Error(`${file} not found: run \`npm run deploy\` first`);
  const out = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, string>>).BlanketRun!;
  db = createDb({ table: out.TableName, region: out.Region, endpoint: undefined });
  process.env.DYNAMODB_ENDPOINT = '';
  webUrl = out.WebUrl!;
  if (!process.argv.includes('--yes')) {
    console.error(`This deletes every item in ${out.TableName} (${out.Region}) and reseeds it. Re-run with --yes to confirm.`);
    process.exit(1);
  }
} else {
  db = createDb();
  if (!process.env.DYNAMODB_ENDPOINT) {
    console.error('Refusing: DYNAMODB_ENDPOINT is not set. Use `npm run seed:aws` for the deployed table.');
    process.exit(1);
  }
}

console.log(`Resetting table ${db.table} at ${aws ? 'AWS' : process.env.DYNAMODB_ENDPOINT}…`);
if (aws) {
  await emptyTable(db);
} else {
  await dropTable(db);
  await ensureTable(db);
}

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
webUrl = webUrl.replace(/\/$/, '');
const lines = ['# Shelter magic links (secret — do not commit or share publicly)', ''];
for (const s of SHELTERS) {
  const token = await rotateShelterToken(db, s.shelterId);
  lines.push(`- **${s.name}**: ${webUrl}/shelter#t=${token}`);
}
mkdirSync('.local', { recursive: true });
const linksFile = aws ? '.local/shelter-links-aws.md' : '.local/shelter-links.md';
writeFileSync(linksFile, lines.join('\n') + '\n');
console.log(`Shelter magic links written to ${linksFile}`);

async function emptyTable(target: Db) {
  let deleted = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const page = await target.doc.send(
      new ScanCommand({ TableName: target.table, ProjectionExpression: 'PK, SK', ExclusiveStartKey: start, ConsistentRead: true }),
    );
    const keys = (page.Items ?? []).map((i) => ({ PK: i.PK, SK: i.SK }));
    for (let i = 0; i < keys.length; i += 25) {
      let batch: { DeleteRequest: { Key: Record<string, unknown> } }[] = keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
      while (batch.length) {
        const res = await target.doc.send(new BatchWriteCommand({ RequestItems: { [target.table]: batch } }));
        batch = (res.UnprocessedItems?.[target.table] ?? []) as typeof batch;
      }
    }
    deleted += keys.length;
    start = page.LastEvaluatedKey;
  } while (start);
  console.log(`Emptied ${deleted} items.`);
}

