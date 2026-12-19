import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, dropTable, ensureTable, putShelter, type Db } from '@blanketrun/core';
import type { Event } from '../src/http.ts';
import { dispatch } from '../src/routes.ts';

let db: Db;

function event(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Event {
  return {
    rawPath: path,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  } as unknown as Event;
}
async function call(method: string, path: string, headers?: Record<string, string>, body?: unknown) {
  const res = await dispatch(event(method, path, headers, body), db);
  return { status: res.statusCode, body: JSON.parse(String(res.body)) };
}
const coordinator = { 'x-volunteer-id': 'coord-1', 'x-role': 'coordinator' };

beforeAll(async () => {
  process.env.AUTH_MODE = 'local';
  db = createDb({ table: `portal-${randomUUID().slice(0, 8)}`, endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000' });
  await ensureTable(db);
  await putShelter(db, { shelterId: 's1', name: 'Charbagh', address: 'z', lat: 26.83, lng: 80.92, people: 60 });
});
afterAll(async () => {
  await dropTable(db);
});

describe('shelter magic links', () => {
  it('only coordinators can create links', async () => {
    expect((await call('POST', '/api/admin/shelters/s1/link', { 'x-volunteer-id': 'ravi' })).status).toBe(403);
    expect((await call('POST', '/api/admin/shelters/s1/link')).status).toBe(401);
  });

  it('a link works without an account; rotating it kills the old one', async () => {
    const first = await call('POST', '/api/admin/shelters/s1/link', coordinator);
    expect(first.status).toBe(200);
    const view = await call('GET', '/api/portal', { 'x-shelter-token': first.body.token });
    expect(view.status).toBe(200);
    expect(view.body.shelter.name).toBe('Charbagh');
    expect(view.body.shelter.tokenHash).toBeUndefined();
    expect(view.body.needs.length).toBeGreaterThan(4);

    const second = await call('POST', '/api/admin/shelters/s1/link', coordinator);
    expect((await call('GET', '/api/portal', { 'x-shelter-token': first.body.token })).status).toBe(401);
    expect((await call('GET', '/api/portal', { 'x-shelter-token': second.body.token })).status).toBe(200);
    expect((await call('GET', '/api/portal', { 'x-shelter-token': 'x'.repeat(43) })).status).toBe(401);
    expect((await call('GET', '/api/portal')).status).toBe(401);
  });

  it('two staff saving the same need at once: one wins, the other gets 409 with fresh numbers', async () => {
    const { body } = await call('POST', '/api/admin/shelters/s1/link', coordinator);
    const h = { 'x-shelter-token': body.token };
    const before = await call('GET', '/api/portal', h);
    const blanket = before.body.needs.find((n: { itemType: string }) => n.itemType === 'BLANKET_ADULT');

    const [a, b] = await Promise.all([
      call('POST', '/api/portal/needs', h, { needs: [{ itemType: 'BLANKET_ADULT', size: 'STD', outstanding: 30, expectedVersion: blanket.version }] }),
      call('POST', '/api/portal/needs', h, { needs: [{ itemType: 'BLANKET_ADULT', size: 'STD', outstanding: 45, expectedVersion: blanket.version }] }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    const winner = a.status === 200 ? a : b;
    const latest = loser.body.needs.find((n: { itemType: string }) => n.itemType === 'BLANKET_ADULT');
    expect(latest.outstanding).toBe(winner === a ? 30 : 45);
    expect(latest.version).toBe(blanket.version + 1);
  });

  it('people count updates and bad input is rejected', async () => {
    const { body } = await call('POST', '/api/admin/shelters/s1/link', coordinator);
    const h = { 'x-shelter-token': body.token };
    expect((await call('POST', '/api/portal/needs', h, { people: 72, needs: [] })).body.shelter.people).toBe(72);
    expect((await call('POST', '/api/portal/needs', h, { needs: [{ itemType: 'GOLD', size: 'STD', outstanding: 1, expectedVersion: 0 }] })).status).toBe(400);
    expect((await call('POST', '/api/portal/needs', h, { needs: [{ itemType: 'BLANKET_ADULT', size: 'STD', outstanding: -5, expectedVersion: 1 }] })).status).toBe(400);
  });
});
