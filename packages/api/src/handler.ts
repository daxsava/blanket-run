import { createDb } from '@blanketrun/core';
import type { Event, Result } from './http.ts';
import { dispatch } from './routes.ts';

// Created once per Lambda container and reused across invocations.
const db = createDb();

/** API Gateway HTTP API (payload v2) entry point. */
export async function handler(event: Event): Promise<Result> {
  return dispatch(event, db);
}
