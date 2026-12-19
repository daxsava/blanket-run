import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimBundle, createDb, donate, dropTable, ensureTable, findAlternatives, getPortalView, putPoint, resolveShelterToken, rotateShelterToken, runAudit, SHELTERS, STOCK, type Db } from '@blanketrun/core';
import type { Event } from '../src/http.ts';
import { dispatch } from '../src/routes.ts';

let db: Db;

function event(method: string, path: string, opts: { role?: string; key?: string; body?: unknown; query?: Record<string, string> } = {}): Event {
  return {
    rawPath: path,
    headers: {
      'x-volunteer-id': 'coord-1',
      ...(opts.role ? { 'x-role': opts.role } : {}),
      ...(opts.key ? { 'idempotency-key': opts.key } : {}),
    },
    queryStringParameters: opts.query,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  } as unknown as Event;
}

async function call(method: string, path: string, opts?: Parameters<typeof event>[2]) {
  const res = await dispatch(event(method, path, { role: 'coordinator', ...opts }), db);
  return { status: res.statusCode, body: JSON.parse(String(res.body)) };
}

beforeAll(async () => {
  process.env.AUTH_MODE = 'local';
  db = createDb({ table: `admin-${randomUUID().slice(0, 8)}`, endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000' });
  await ensureTable(db);
  await putPoint(db, { pointId: 'p1', name: 'Hazratganj', address: 'x', lat: 26.85, lng: 80.946 });
  await putPoint(db, { pointId: 'p2', name: 'Aliganj', address: 'y', lat: 26.89, lng: 80.94 });
  await donate(db, { pointId: 'p1', itemType: 'BLANKET_ADULT', size: 'STD', qty: 10 });
  await donate(db, { pointId: 'p2', itemType: 'BLANKET_ADULT', size: 'STD', qty: 12 });
  await donate(db, { pointId: 'p2', itemType: 'BLANKET_ADULT', size: 'STD', qty: 8 });
});
afterAll(async () => {
  await dropTable(db);
});

describe('coordinator tools', () => {
  it('are coordinators only', async () => {
    const res = await dispatch(event('POST', '/api/admin/race/target', { body: {} }), db);
    expect(res.statusCode).toBe(403);
  });

  it('race test: 20 racers through the real route → exactly 1 winner, 19 rejections each with alternatives; repeatable', async () => {
    for (let round = 0; round < 2; round++) {
      const target = await call('POST', '/api/admin/race/target', { body: { pointId: 'p1' } });
      expect(target.status).toBe(200);
      const { bundle, runId } = target.body;

      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          call('POST', '/api/admin/race/claim', {
            key: randomUUID(),
            body: { runId, racer: i + 1, pointId: bundle.pointId, bundleId: bundle.bundleId, expectedVersion: bundle.version },
          }),
        ),
      );
      const winners = results.filter((r) => r.status === 201);
      const losers = results.filter((r) => r.status === 409);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(19);
      for (const l of losers) {
        expect(['ALREADY_CLAIMED', 'STALE_VERSION']).toContain(l.body.reason);
        expect(l.body.alternatives.length).toBeGreaterThan(0);
        expect(l.body.alternatives[0].pointId).toBe('p2');
        // Wall-clock against DynamoDB Local depends on the machine and whatever else is using Local; this is a
        // sanity bound. The machine-independent guarantee (requests per loser) is in core/test/concurrency.test.ts.
        expect(l.body.serverMs).toBeLessThan(5000);
      }

      const release = await call('POST', '/api/admin/race/release', { body: { claimId: winners[0]!.body.claim.claimId } });
      expect(release.body.ok).toBe(true);
    }
    const audit = await call('GET', '/api/audit');
    expect(audit.body.ok).toBe(true);
    const ledger = await call('GET', '/api/admin/ledger', { query: { limit: '4' } });
    expect(ledger.body.events.map((e: { type: string }) => e.type)).toEqual(['RELEASED', 'CLAIMED', 'RELEASED', 'CLAIMED']);
  });

  it('release only touches race claims', async () => {
    const r = await call('POST', '/api/admin/race/release', { body: { claimId: 'not-a-claim' } });
    expect(r.status).toBe(409);
  });

  it('tamper is refused unless DEMO_TOOLS=true; when on, the audit catches it and undo restores it', async () => {
    const body = { pointId: 'p1', itemType: 'BLANKET_ADULT', size: 'STD', delta: 1 };
    delete process.env.DEMO_TOOLS;
    expect((await call('POST', '/api/admin/tamper', { body })).status).toBe(403);

    process.env.DEMO_TOOLS = 'true';
    try {
      expect((await call('POST', '/api/admin/tamper', { body })).status).toBe(200);
      const bad = await call('GET', '/api/audit');
      expect(bad.body.ok).toBe(false);
      const row = bad.body.rows.find((r: { pointId: string; ok: boolean }) => r.pointId === 'p1' && !r.ok);
      expect(row.counter.onHand - row.replayed.onHand).toBe(1);

      await call('POST', '/api/admin/tamper', { body: { ...body, delta: -1 } });
      expect((await call('GET', '/api/audit')).body.ok).toBe(true);
    } finally {
      delete process.env.DEMO_TOOLS;
    }
  });

  it('warm-up answers with its instance id', async () => {
    const r = await call('POST', '/api/admin/warm');
    expect(r.status).toBe(200);
    expect(r.body.instanceId).toMatch(/^[a-z0-9]+$/);
  });

  it('demo reset: back to seed data, audit OK, magic links still work, refused without DEMO_TOOLS', async () => {
    process.env.DEMO_TOOLS = 'false';
    expect((await call('POST', '/api/admin/reset')).status).toBe(403);
    process.env.DEMO_TOOLS = 'true';

    // First reset loads the demo data into this table; then make a link and some mess.
    expect((await call('POST', '/api/admin/reset')).status).toBe(200);
    const shelterId = SHELTERS[0]!.shelterId;
    const token = await rotateShelterToken(db, shelterId);
    const bundle = (await findAlternatives(db, { itemType: STOCK[0]![1], size: STOCK[0]![2] }))[0]!;
    expect((await claimBundle(db, { pointId: bundle.pointId, bundleId: bundle.bundleId, volunteerId: 'v-mess', idempotencyKey: randomUUID() })).ok).toBe(true);

    const r = await call('POST', '/api/admin/reset');
    expect(r.status).toBe(200);
    expect(r.body.bundles).toBe(STOCK.reduce((n, s) => n + s[4], 0));
    const audit = await runAudit(db);
    expect(audit.ok).toBe(true);
    expect(audit.totalEvents).toBe(r.body.bundles); // only the fresh DONATION_IN events
    expect((await call('GET', '/api/admin/ledger', { query: { limit: '100' } })).body.events.every((e: { type: string }) => e.type === 'DONATION_IN')).toBe(true);
    // Same magic link still resolves to the shelter, with its needs reloaded.
    expect(await resolveShelterToken(db, token)).toBe(shelterId);
    expect((await getPortalView(db, shelterId))!.needs.length).toBeGreaterThan(0);
    process.env.DEMO_TOOLS = 'false';
  });
});
