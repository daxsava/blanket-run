import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, donate, dropTable, ensureTable, putPoint, putShelter, type Db } from '@blanketrun/core';
import type { Event } from '../src/http.ts';
import { dispatch } from '../src/routes.ts';

let db: Db;
let bundleId: string;

function event(method: string, path: string, opts: { who?: string; key?: string; body?: unknown } = {}): Event {
  return {
    rawPath: path,
    headers: {
      ...(opts.who ? { 'x-volunteer-id': opts.who } : {}),
      ...(opts.key ? { 'idempotency-key': opts.key } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  } as unknown as Event;
}

async function call(method: string, path: string, opts?: Parameters<typeof event>[2]) {
  const res = await dispatch(event(method, path, opts), db);
  return { status: res.statusCode, body: JSON.parse(String(res.body)) };
}

beforeAll(async () => {
  process.env.AUTH_MODE = 'local';
  db = createDb({ table: `api-${randomUUID().slice(0, 8)}`, endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000' });
  await ensureTable(db);
  await putPoint(db, { pointId: 'p1', name: 'Hazratganj', address: 'x', lat: 26.85, lng: 80.946 });
  await putPoint(db, { pointId: 'p2', name: 'Aliganj', address: 'y', lat: 26.89, lng: 80.94 });
  await putShelter(db, { shelterId: 's1', name: 'Charbagh', address: 'z', lat: 26.83, lng: 80.92, people: 60 });
  bundleId = (await donate(db, { pointId: 'p1', itemType: 'BLANKET_ADULT', size: 'STD', qty: 10 })).bundle.bundleId;
  await donate(db, { pointId: 'p2', itemType: 'BLANKET_ADULT', size: 'STD', qty: 12 });
});
afterAll(async () => {
  await dropTable(db);
});

describe('HTTP API (same handler that runs in Lambda)', () => {
  it('requires identity and an idempotency key on writes', async () => {
    expect((await call('GET', '/api/me/claims')).status).toBe(401);
    const noKey = await call('POST', '/api/claims', { who: 'ravi', body: { pointId: 'p1', bundleId } });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('claim → retry (same key) → loser gets 409 with alternatives → pickup → deliver', async () => {
    const key = randomUUID();
    const first = await call('POST', '/api/claims', { who: 'ravi', key, body: { pointId: 'p1', bundleId, expectedVersion: 1 } });
    expect(first.status).toBe(201);
    const retry = await call('POST', '/api/claims', { who: 'ravi', key, body: { pointId: 'p1', bundleId, expectedVersion: 1 } });
    expect(retry.status).toBe(200);
    expect(retry.body.replayed).toBe(true);
    expect(retry.body.claim.claimId).toBe(first.body.claim.claimId);

    const reuse = await call('POST', '/api/claims', { who: 'ravi', key, body: { pointId: 'p2', bundleId: 'other' } });
    expect(reuse.status).toBe(422);

    const loser = await call('POST', '/api/claims', { who: 'meera', key: randomUUID(), body: { pointId: 'p1', bundleId } });
    expect(loser.status).toBe(409);
    expect(loser.body.reason).toBe('ALREADY_CLAIMED');
    expect(loser.body.alternatives[0].pointName).toBe('Aliganj');

    const claimId = first.body.claim.claimId;
    expect((await call('POST', `/api/claims/${claimId}/pickup`, { who: 'meera', key: randomUUID(), body: {} })).status).toBe(403);
    expect((await call('POST', `/api/claims/${claimId}/pickup`, { who: 'ravi', key: randomUUID(), body: { shelterId: 's1' } })).status).toBe(200);
    expect((await call('POST', `/api/claims/${claimId}/deliver`, { who: 'ravi', key: randomUUID(), body: { shelterId: 's1' } })).status).toBe(200);

    const mine = await call('GET', '/api/me/claims', { who: 'ravi' });
    expect(mine.body.claims[0].status).toBe('DELIVERED');
    const audit = await call('GET', '/api/audit');
    expect(audit.body.ok).toBe(true);
  });

  it('overview returns points with available bundles and shelters', async () => {
    const o = await call('GET', '/api/overview');
    expect(o.status).toBe(200);
    expect(o.body.points).toHaveLength(2);
    expect(o.body.shelters).toHaveLength(1);
  });
});
