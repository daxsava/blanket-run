import { createDb, sweepExpiredClaims } from '@blanketrun/core';

const db = createDb();

/** EventBridge schedule rate(1 minute). */
export async function handler(): Promise<{ checked: number; expired: number; skipped: number }> {
  const result = await sweepExpiredClaims(db);
  console.log(JSON.stringify({ level: 'info', msg: 'sweep_done', ...result }));
  return result;
}
