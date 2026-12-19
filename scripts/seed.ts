import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { clearTable, createDb, dropTable, ensureTable, loadDemoData, NEEDS, POINTS, rotateShelterToken, runAudit, SHELTERS, type Db } from '@blanketrun/core';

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
  console.log(`Emptied ${await clearTable(db)} items.`);
} else {
  await dropTable(db);
  await ensureTable(db);
}
const { bundles } = await loadDemoData(db);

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
