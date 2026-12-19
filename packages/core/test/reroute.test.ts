import { marshall } from '@aws-sdk/util-dynamodb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptReroute,
  claimBundle,
  deliver,
  dismissReroute,
  donate,
  evaluateReroutes,
  getClaim,
  getPortalView,
  handleNeedRecords,
  pickUp,
  putPoint,
  putShelter,
  runAudit,
  setNeed,
  updateShelterNeeds,
  type Db,
} from '../src/index.ts';
import { cleanup, freshDb } from './helpers.ts';

let db: Db;
let t = Date.parse('2026-12-19T20:00:00Z');
const tick = () => new Date((t += 1000));

const A = { shelterId: 's-charbagh', name: 'Charbagh', address: 'a', lat: 26.8318, lng: 80.9225, people: 60 };
const B = { shelterId: 's-aminabad', name: 'Aminabad', address: 'b', lat: 26.846, lng: 80.9241, people: 30 }; // ~1.6 km from A
const C = { shelterId: 's-chinhat', name: 'Chinhat', address: 'c', lat: 26.8814, lng: 81.0597, people: 25 }; // ~14 km from A

beforeEach(async () => {
  db = await freshDb();
  await putPoint(db, { pointId: 'p1', name: 'Hazratganj', address: 'x', lat: 26.85, lng: 80.9462 });
  for (const s of [A, B, C]) await putShelter(db, s);
  await setNeed(db, { shelterId: A.shelterId, itemType: 'BLANKET_ADULT', size: 'STD', requested: 20 });
  await setNeed(db, { shelterId: B.shelterId, itemType: 'BLANKET_ADULT', size: 'STD', requested: 15 });
  await setNeed(db, { shelterId: C.shelterId, itemType: 'BLANKET_ADULT', size: 'STD', requested: 30 });
});
afterEach(async () => {
  await cleanup(db);
});

/** Donate a bundle of `qty`, claim it and pick it up heading to `shelterId`. */
async function onTheRoad(volunteerId: string, shelterId: string, qty = 10) {
  const { bundle } = await donate(db, { pointId: 'p1', itemType: 'BLANKET_ADULT', size: 'STD', qty });
  const c = await claimBundle(db, { pointId: 'p1', bundleId: bundle.bundleId, volunteerId, now: tick });
  if (!c.ok) throw new Error('claim failed');
  const p = await pickUp(db, { claimId: c.claim.claimId, volunteerId, shelterId, now: tick });
  if (!p.ok) throw new Error('pickup failed');
  return c.claim.claimId;
}

async function lowerNeed(shelterId: string, outstanding: number) {
  const view = await getPortalView(db, shelterId);
  const n = view!.needs.find((x) => x.itemType === 'BLANKET_ADULT')!;
  const r = await updateShelterNeeds(db, shelterId, { needs: [{ itemType: 'BLANKET_ADULT', size: 'STD', outstanding, expectedVersion: n.version }] });
  expect(r.ok).toBe(true);
}

async function expectAuditClean() {
  expect((await runAudit(db)).rows.filter((r) => !r.ok)).toEqual([]);
}

describe('rerouting mid-route', () => {
  it('shelter lowers its need → surplus loads get the best nearby shelter; earlier pickups keep their slot', async () => {
    const first = await onTheRoad('ravi', A.shelterId);
    const second = await onTheRoad('meera', A.shelterId);
    await lowerNeed(A.shelterId, 5);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);

    const c1 = (await getClaim(db, first))!;
    const c2 = (await getClaim(db, second))!;
    expect(c1.reroute).toMatchObject({ fromShelterId: A.shelterId, surplus: 5, toShelterId: B.shelterId });
    expect(c2.reroute).toMatchObject({ fromShelterId: A.shelterId, surplus: 10, toShelterId: B.shelterId });
    expect(c2.reroute!.distanceKm).toBeGreaterThan(1);
    expect(c2.reroute!.distanceKm).toBeLessThan(2.5);
    await expectAuditClean(); // rerouting never touches stock
  });

  it('one run never sends two loads to fill the same gap; accepting changes the destination', async () => {
    const first = await onTheRoad('ravi', A.shelterId);
    const second = await onTheRoad('meera', A.shelterId);
    await lowerNeed(A.shelterId, 0);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    // B (1.6 km) needs 15: it takes the first 10. Only 5 of its need is left, so the second load scores
    // better at C, which can absorb all 10 despite being further.
    expect((await getClaim(db, first))!.reroute).toMatchObject({ toShelterId: B.shelterId, surplus: 10 });
    expect((await getClaim(db, second))!.reroute).toMatchObject({ toShelterId: C.shelterId, surplus: 10 });

    const a1 = await acceptReroute(db, { claimId: first, volunteerId: 'ravi', toShelterId: B.shelterId, now: tick });
    expect(a1.ok).toBe(true);
    const moved = (await getClaim(db, first))!;
    expect(moved.shelterId).toBe(B.shelterId);
    expect(moved.reroute).toBeUndefined();

    expect((await deliver(db, { claimId: first, volunteerId: 'ravi', shelterId: B.shelterId, now: tick })).ok).toBe(true);
    await expectAuditClean();
  });

  it('suggestions from separate need changes that both point at one shelter self-correct on accept', async () => {
    const x = await onTheRoad('ravi', A.shelterId); // picked up first
    const y = await onTheRoad('meera', C.shelterId); // picked up second
    await lowerNeed(A.shelterId, 0);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    await lowerNeed(C.shelterId, 0);
    await evaluateReroutes(db, C.shelterId, 'BLANKET_ADULT', 'STD', tick);
    // Each run saw B needing 15 with nothing inbound, so both point at B.
    expect((await getClaim(db, x))!.reroute!.toShelterId).toBe(B.shelterId);
    expect((await getClaim(db, y))!.reroute!.toShelterId).toBe(B.shelterId);

    await acceptReroute(db, { claimId: x, volunteerId: 'ravi', toShelterId: B.shelterId, now: tick });
    await acceptReroute(db, { claimId: y, volunteerId: 'meera', toShelterId: B.shelterId, now: tick });
    // 20 now heading to B, which needs 15: the later pickup is told about its 5 surplus (nobody else needs any).
    expect((await getClaim(db, x))!.reroute).toBeUndefined();
    expect((await getClaim(db, y))!.reroute).toMatchObject({ fromShelterId: B.shelterId, surplus: 5, toShelterId: null });
    await expectAuditClean();
  });

  it('stream trigger: only a change in outstanding need re-evaluates', async () => {
    const claimId = await onTheRoad('ravi', A.shelterId);
    const img = (requested: number, delivered = 0) =>
      marshall({ PK: `SHELTER#${A.shelterId}`, SK: 'NEED#BLANKET_ADULT#STD', shelterId: A.shelterId, itemType: 'BLANKET_ADULT', size: 'STD', requested, delivered });

    // Unchanged outstanding (e.g. updatedAt touched) → nothing.
    expect(await handleNeedRecords(db, [{ eventName: 'MODIFY', dynamodb: { OldImage: img(20), NewImage: img(20) } }], tick)).toEqual([]);

    await lowerNeed(A.shelterId, 4);
    const out = await handleNeedRecords(db, [{ eventName: 'MODIFY', dynamodb: { OldImage: img(20), NewImage: img(4) } }], tick);
    expect(out[0]!.suggested).toEqual([{ claimId, toShelterId: B.shelterId, surplus: 6 }]);
  });

  it('shelter raises its need again → the suggestion is withdrawn', async () => {
    const claimId = await onTheRoad('ravi', A.shelterId);
    await lowerNeed(A.shelterId, 2);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect((await getClaim(db, claimId))!.reroute).toBeDefined();
    await lowerNeed(A.shelterId, 25);
    const out = await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect(out.cleared).toEqual([claimId]);
    expect((await getClaim(db, claimId))!.reroute).toBeUndefined();
  });

  it('ignored suggestions are not shown again; stale or late accepts are refused', async () => {
    const claimId = await onTheRoad('ravi', A.shelterId);
    await lowerNeed(A.shelterId, 0);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect((await acceptReroute(db, { claimId, volunteerId: 'ravi', toShelterId: C.shelterId, now: tick })).ok).toBe(false); // not the suggestion
    expect((await dismissReroute(db, { claimId, volunteerId: 'meera' })).ok).toBe(false); // not their claim
    expect((await dismissReroute(db, { claimId, volunteerId: 'ravi' })).ok).toBe(true);

    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect((await getClaim(db, claimId))!.reroute).toBeUndefined();

    await deliver(db, { claimId, volunteerId: 'ravi', shelterId: A.shelterId, now: tick });
    const late = await acceptReroute(db, { claimId, volunteerId: 'ravi', toShelterId: B.shelterId, now: tick });
    expect(late).toEqual({ ok: false, reason: 'INVALID_STATE' });
  });

  it('when no other shelter needs the item, the volunteer is told to deliver anyway', async () => {
    await lowerNeed(B.shelterId, 0);
    await lowerNeed(C.shelterId, 0);
    const claimId = await onTheRoad('ravi', A.shelterId);
    await lowerNeed(A.shelterId, 3);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect((await getClaim(db, claimId))!.reroute).toMatchObject({ toShelterId: null, surplus: 7 });
  });

  it('another volunteer delivering first also triggers a reroute for the later load', async () => {
    await lowerNeed(A.shelterId, 10);
    const early = await onTheRoad('ravi', A.shelterId);
    const late = await onTheRoad('meera', A.shelterId);
    await deliver(db, { claimId: early, volunteerId: 'ravi', shelterId: A.shelterId, now: tick });
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    expect((await getClaim(db, late))!.reroute).toMatchObject({ toShelterId: B.shelterId, surplus: 10 });
  });

  it('accept racing a delivery: never both, stock stays consistent', async () => {
    const claimId = await onTheRoad('ravi', A.shelterId);
    await lowerNeed(A.shelterId, 0);
    await evaluateReroutes(db, A.shelterId, 'BLANKET_ADULT', 'STD', tick);
    const [acc, del] = await Promise.all([
      acceptReroute(db, { claimId, volunteerId: 'ravi', toShelterId: B.shelterId, now: tick }),
      deliver(db, { claimId, volunteerId: 'ravi', shelterId: A.shelterId, now: tick }),
    ]);
    expect(del.ok).toBe(true); // delivery is never blocked by a suggestion
    const final = (await getClaim(db, claimId))!;
    expect(final.status).toBe('DELIVERED');
    expect(final.reroute).toBeUndefined();
    void acc;
    await expectAuditClean();
  });
});
