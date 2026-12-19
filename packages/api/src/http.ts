import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

export type Event = APIGatewayProxyEventV2 & {
  requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt?: { claims?: Record<string, string | number | boolean> } };
  };
};
export type Result = APIGatewayProxyStructuredResultV2;

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export function json(status: number, body: unknown): Result {
  return {
    statusCode: status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  };
}

export function parseBody(event: Event): Record<string, unknown> {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* fallthrough */
  }
  throw new HttpError(400, 'INVALID_JSON');
}

export function header(event: Event, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(event.headers ?? {})) if (k.toLowerCase() === lower) return v;
  return undefined;
}

export interface Identity {
  volunteerId: string;
  name: string;
}

/**
 * In AWS the API Gateway JWT authorizer (Cognito) has already verified the token; we read its claims.
 * Locally (AUTH_MODE=local, never set in AWS) we trust an x-volunteer-id header so the UI can run
 * without Cognito.
 */
export function identity(event: Event): Identity | undefined {
  const claims = event.requestContext.authorizer?.jwt?.claims;
  if (claims?.sub) {
    return { volunteerId: String(claims.sub), name: String(claims.name ?? claims.email ?? 'Volunteer') };
  }
  if (process.env.AUTH_MODE === 'local') {
    const id = header(event, 'x-volunteer-id');
    if (id && /^[a-z0-9-]{2,40}$/.test(id)) return { volunteerId: id, name: header(event, 'x-volunteer-name') ?? id };
  }
  return undefined;
}

export function requireIdentity(event: Event): Identity {
  const who = identity(event);
  if (!who) throw new HttpError(401, 'UNAUTHENTICATED');
  return who;
}

/** Coordinators are the Cognito group `coordinators`; locally an `x-role: coordinator` header. */
export function requireCoordinator(event: Event): Identity {
  const who = requireIdentity(event);
  const groups = event.requestContext.authorizer?.jwt?.claims?.['cognito:groups'];
  const inGroup = typeof groups === 'string' && groups.replace(/[[\]]/g, '').split(/[ ,]+/).includes('coordinators');
  const localCoordinator = process.env.AUTH_MODE === 'local' && header(event, 'x-role') === 'coordinator';
  if (!inGroup && !localCoordinator) throw new HttpError(403, 'COORDINATORS_ONLY');
  return who;
}

const KEY_RE =/^[A-Za-z0-9-]{8,80}$/;
export function requireIdempotencyKey(event: Event): string {
  const key = header(event, 'idempotency-key');
  if (!key || !KEY_RE.test(key)) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (UUID) on every write');
  return key;
}

export function str(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (typeof v !== 'string' || !v || v.length > 100) throw new HttpError(400, 'INVALID_FIELD', `${field} is required`);
  return v;
}

export function optInt(body: Record<string, unknown>, field: string): number | undefined {
  const v = body[field];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new HttpError(400, 'INVALID_FIELD', `${field} must be an integer`);
  return v;
}
