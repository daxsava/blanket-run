/**
 * Local stand-in for the AWS pieces that DynamoDB Local doesn't run for us:
 *   - EventBridge schedule   → calls the sweeper Lambda handler every SWEEP_INTERVAL_SECONDS
 *   - DynamoDB TTL service    → deletes LEASE items whose ttl has passed (DynamoDB Local never does)
 *   - Streams → Lambda trigger → polls the table's stream and calls the stream Lambda handler
 * The handlers are the exact same code that runs in AWS.
 */
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { DescribeStreamCommand, DynamoDBStreamsClient, GetRecordsCommand, GetShardIteratorCommand } from '@aws-sdk/client-dynamodb-streams';
import { DeleteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { createDb } from '@blanketrun/core';
import { handler as streamHandler } from './stream.ts';
import { handler as sweeperHandler } from './sweeper.ts';

const db = createDb();
const endpoint = process.env.DYNAMODB_ENDPOINT;
if (!endpoint) {
  console.error('local-worker only runs against DynamoDB Local (set DYNAMODB_ENDPOINT).');
  process.exit(1);
}
const streams = new DynamoDBStreamsClient({
  endpoint,
  region: process.env.AWS_REGION ?? 'ap-south-1',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});
const sweepEvery = Number(process.env.SWEEP_INTERVAL_SECONDS ?? 15) * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (msg: string) => console.log(`[worker ${new Date().toISOString().slice(11, 19)}] ${msg}`);

// ---------- EventBridge schedule → sweeper ----------
async function sweepLoop() {
  for (;;) {
    try {
      const r = await sweeperHandler();
      if (r.checked) say(`sweeper: ${r.expired} expired, ${r.skipped} skipped`);
    } catch (e) {
      say(`sweeper error: ${e}`);
    }
    await sleep(sweepEvery);
  }
}

// ---------- TTL emulator ----------
async function ttlLoop() {
  for (;;) {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await db.doc.send(
        new ScanCommand({
          TableName: db.table,
          FilterExpression: 'begins_with(PK, :p) AND #ttl <= :now',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':p': 'LEASE#', ':now': nowSec },
        }),
      );
      for (const item of res.Items ?? []) {
        await db.doc.send(new DeleteCommand({ TableName: db.table, Key: { PK: item.PK, SK: item.SK } }));
        say(`TTL emulator: deleted ${item.PK}`);
      }
    } catch (e) {
      say(`TTL emulator error: ${e}`);
    }
    await sleep(10_000);
  }
}

// ---------- Streams → Lambda ----------
const currentStreamArn = async () => (await db.client.send(new DescribeTableCommand({ TableName: db.table }))).Table?.LatestStreamArn;

/** Polls the table's stream until it errors or the table gets a new stream (e.g. `npm run seed` recreated it). */
async function streamLoop(resumed: boolean) {
  const streamArn = await currentStreamArn();
  if (!streamArn) throw new Error('Table has no stream');
  const iterators = new Map<string, string>();
  const finished = new Set<string>();
  // On first start only new events; after a restart, read the new stream from its start so nothing is missed.
  let first = !resumed;

  for (let tick = 0; ; tick++) {
    if (tick % 5 === 4 && (await currentStreamArn()) !== streamArn) {
      say('stream: table was recreated, switching to its new stream');
      return;
    }
    const desc = await streams.send(new DescribeStreamCommand({ StreamArn: streamArn }));
    for (const shard of desc.StreamDescription?.Shards ?? []) {
      const id = shard.ShardId!;
      if (iterators.has(id) || finished.has(id)) continue;
      // Shards that exist at start-up: only new events. Shards that appear later: read from the start.
      const it = await streams.send(
        new GetShardIteratorCommand({ StreamArn: streamArn, ShardId: id, ShardIteratorType: first ? 'LATEST' : 'TRIM_HORIZON' }),
      );
      if (it.ShardIterator) iterators.set(id, it.ShardIterator);
    }
    first = false;

    for (const [id, iterator] of iterators) {
      const out = await streams.send(new GetRecordsCommand({ ShardIterator: iterator, Limit: 100 }));
      const records = out.Records ?? [];
      if (records.length) {
        const res = await streamHandler({ Records: records as never });
        if (res.batchItemFailures.length) say(`stream: ${res.batchItemFailures.length} failed record(s), will retry`);
        else {
          const leases = records.filter((r) => r.eventName === 'REMOVE' && r.dynamodb?.Keys?.PK?.S?.startsWith('LEASE#')).length;
          if (leases) say(`stream: processed ${leases} lease removal(s)`);
          const needs = records.filter((r) => r.dynamodb?.Keys?.SK?.S?.startsWith('NEED#')).length;
          if (needs) say(`stream: evaluated reroutes for ${needs} need change(s)`);
        }
      }
      if (out.NextShardIterator) iterators.set(id, out.NextShardIterator);
      else {
        iterators.delete(id);
        finished.add(id);
      }
    }
    await sleep(1000);
  }
}

say(`started: sweeper every ${sweepEvery / 1000}s, TTL emulator every 10s, stream poller every 1s on ${db.table}`);
void sweepLoop();
void ttlLoop();
void (async () => {
  // Supervisor: DynamoDB Local restarts and table re-creation must not silently stop expiry and reroutes.
  for (let resumed = false; ; resumed = true) {
    try {
      await streamLoop(resumed);
    } catch (e) {
      say(`stream poller error, restarting in 3s: ${(e as Error).name ?? e}`);
      await sleep(3000);
    }
  }
})();
