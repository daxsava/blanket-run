import {
  acceptReroute,
  claimBundle,
  deliver,
  dismissReroute,
  DomainError,
  getClaim,
  getPortalView,
  getPointDetail,
  getShelterDetail,
  listPoints,
  listShelters,
  listVolunteerClaims,
  pickUp,
  releaseClaim,
  resolveShelterToken,
  rotateShelterToken,
  runAudit,
  updateShelterNeeds,
  type Db,
  type NeedChange,
  type TransitionResult,
} from '@blanketrun/core';
import { header, HttpError, json, optInt, parseBody, requireCoordinator, requireIdempotencyKey, requireIdentity, str, type Event, type Result } from './http.ts';

type Handler = (event: Event, params: Record<string, string>, db: Db) => Promise<Result>;
interface Route {
  method: string;
  pattern: RegExp;
  handler: Handler;
}

const routes: Route[] = [];
function route(method: string, path: string, handler: Handler) {
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[A-Za-z0-9_-]+)')}/?$`);
  routes.push({ method, pattern, handler });
}

function transition(result: TransitionResult): Result {
  if (result.ok) return json(200, result);
  const status = result.reason === 'NOT_FOUND' ? 404 : result.reason === 'NOT_YOUR_CLAIM' ? 403 : 409;
  return json(status, result);
}

// ---------- reads ----------

/** Everything the volunteer home screen needs, in one round trip. */
route('GET', '/api/overview', async (_e, _p, db) => {
  const [points, shelters] = await Promise.all([listPoints(db), listShelters(db)]);
  const [pointDetails, shelterDetails] = await Promise.all([
    Promise.all(points.map((p) => getPointDetail(db, p.pointId))),
    Promise.all(shelters.map((s) => getShelterDetail(db, s.shelterId))),
  ]);
  return json(200, {
    points: pointDetails.flatMap((d) =>
      d ? [{ ...d.point, stock: d.stock, bundles: d.bundles.filter((b) => b.status === 'AVAILABLE') }] : [],
    ),
    shelters: shelterDetails.flatMap((d) =>
      d
        ? [
            {
              ...d.shelter,
              needs: d.needs.map((n) => ({ ...n, outstanding: Math.max(0, n.requested - n.delivered) })),
            },
          ]
        : [],
    ),
    serverTime: new Date().toISOString(),
  });
});

route('GET', '/api/me/claims', async (e, _p, db) => {
  const who = requireIdentity(e);
  return json(200, { claims: await listVolunteerClaims(db, who.volunteerId) });
});

route('GET', '/api/claims/:claimId', async (e, p, db) => {
  const who = requireIdentity(e);
  const claim = await getClaim(db, p.claimId!);
  if (!claim || claim.volunteerId !== who.volunteerId) throw new HttpError(404, 'NOT_FOUND');
  return json(200, { claim });
});

route('GET', '/api/audit', async (_e, _p, db) => json(200, await runAudit(db)));

// ---------- writes (all require an Idempotency-Key) ----------

route('POST', '/api/claims', async (e, _p, db) => {
  const who = requireIdentity(e);
  const idempotencyKey = requireIdempotencyKey(e);
  const body = parseBody(e);
  const result = await claimBundle(db, {
    pointId: str(body, 'pointId'),
    bundleId: str(body, 'bundleId'),
    expectedVersion: optInt(body, 'expectedVersion'),
    volunteerId: who.volunteerId,
    idempotencyKey,
  });
  if (result.ok) return json(result.replayed ? 200 : 201, result);
  return json(result.reason === 'NOT_FOUND' ? 404 : 409, result);
});

route('POST', '/api/claims/:claimId/cancel', async (e, p, db) => {
  const who = requireIdentity(e);
  return transition(
    await releaseClaim(db, { claimId: p.claimId!, reason: 'CANCELLED', volunteerId: who.volunteerId, idempotencyKey: requireIdempotencyKey(e) }),
  );
});

route('POST', '/api/claims/:claimId/pickup', async (e, p, db) => {
  const who = requireIdentity(e);
  const body = parseBody(e);
  return transition(
    await pickUp(db, {
      claimId: p.claimId!,
      volunteerId: who.volunteerId,
      shelterId: typeof body.shelterId === 'string' ? body.shelterId : undefined,
      idempotencyKey: requireIdempotencyKey(e),
    }),
  );
});

route('POST', '/api/claims/:claimId/deliver', async (e, p, db) => {
  const who = requireIdentity(e);
  const body = parseBody(e);
  return transition(
    await deliver(db, { claimId: p.claimId!, volunteerId: who.volunteerId, shelterId: str(body, 'shelterId'), idempotencyKey: requireIdempotencyKey(e) }),
  );
});

route('POST', '/api/claims/:claimId/reroute', async (e, p, db) => {
  const who = requireIdentity(e);
  const body = parseBody(e);
  const result = await acceptReroute(db, {
    claimId: p.claimId!,
    volunteerId: who.volunteerId,
    toShelterId: str(body, 'shelterId'),
    idempotencyKey: requireIdempotencyKey(e),
  });
  return transition(result as TransitionResult);
});

route('POST', '/api/claims/:claimId/reroute-dismiss', async (e, p, db) => {
  const who = requireIdentity(e);
  requireIdempotencyKey(e);
  return transition((await dismissReroute(db, { claimId: p.claimId!, volunteerId: who.volunteerId })) as TransitionResult);
});

// ---------- shelter magic-link portal (no account; token in a header, never in the URL path) ----------

async function shelterFromToken(e: Event, db: Db): Promise<string> {
  const token = header(e, 'x-shelter-token');
  const shelterId = token ? await resolveShelterToken(db, token) : undefined;
  if (!shelterId) throw new HttpError(401, 'INVALID_LINK');
  return shelterId;
}

route('GET', '/api/portal', async (e, _p, db) => {
  const view = await getPortalView(db, await shelterFromToken(e, db));
  if (!view) throw new HttpError(404, 'NOT_FOUND');
  return json(200, view);
});

route('POST', '/api/portal/needs', async (e, _p, db) => {
  const shelterId = await shelterFromToken(e, db);
  const body = parseBody(e);
  const needs = Array.isArray(body.needs) ? (body.needs as NeedChange[]) : [];
  const people = body.people === undefined ? undefined : (body.people as number);
  const result = await updateShelterNeeds(db, shelterId, { people, needs });
  if (result.ok) return json(200, { ok: true, ...(await getPortalView(db, shelterId)) });
  if (result.reason === 'INVALID') throw new HttpError(400, 'INVALID_NEEDS');
  // Someone else saved first: send the latest numbers so the page can show them.
  return json(409, { ok: false, reason: 'CONFLICT', ...(await getPortalView(db, shelterId)) });
});

// ---------- coordinator ----------

route('POST', '/api/admin/shelters/:shelterId/link', async (e, p, db) => {
  requireCoordinator(e);
  const token = await rotateShelterToken(db, p.shelterId!);
  return json(200, { shelterId: p.shelterId, token, path: `/shelter#t=${token}` });
});

// ---------- dispatch ----------

export async function dispatch(event: Event, db: Db): Promise<Result> {
  const method = event.requestContext.http.method.toUpperCase();
  const path = event.rawPath;
  try {
    for (const r of routes) {
      const m = r.pattern.exec(path);
      if (m && r.method === method) return await r.handler(event, { ...m.groups }, db);
    }
    return json(404, { error: 'ROUTE_NOT_FOUND' });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
    if (err instanceof DomainError) {
      const status = err.code === 'IDEMPOTENCY_KEY_REUSED' ? 422 : err.code === 'TOO_MUCH_CONTENTION' ? 503 : 400;
      return json(status, { error: err.code, message: err.message });
    }
    console.error(JSON.stringify({ level: 'error', msg: 'unhandled', path, method, err: String(err), stack: (err as Error).stack }));
    return json(500, { error: 'INTERNAL' });
  }
}
