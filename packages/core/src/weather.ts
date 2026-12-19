/**
 * Tonight's minimum temperature from Open-Meteo (free, no key).
 *
 * - One forecast per 0.1° grid cell (~10 km), so all shelters in one part of the city share a call.
 * - Cached for an hour in the table (shared by every Lambda) and in memory (per warm Lambda).
 * - If Open-Meteo is slow or down: use the last cached value however old, else a seasonal estimate.
 *   The `source` field says which, so the UI never presents an estimate as a forecast.
 * - WEATHER_MODE=fixed (tests, offline demos) skips the network and uses WEATHER_FIXED_C.
 *
 * "Tonight" = from now (or 18:00 if earlier) until 09:00 the next morning, local time.
 */
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { Db } from './db.ts';

export type ForecastSource = 'live' | 'cached' | 'stale' | 'estimate' | 'fixed';

export interface TonightForecast {
  minC: number;
  source: ForecastSource;
  fetchedAt: string;
  cell: string;
}

export interface WeatherOptions {
  now?: () => Date;
  fetchImpl?: typeof fetch;
  /** Overrides WEATHER_MODE (tests). */
  mode?: 'live' | 'fixed';
  fixedC?: number;
}

const FRESH_MS = 60 * 60_000;
const TIMEOUT_MS = 2500;
const memory = new Map<string, TonightForecast>();

export function cellFor(lat: number, lng: number): string {
  return `${lat.toFixed(1)},${lng.toFixed(1)}`;
}

/** Seasonal estimate for the North Indian plains when no forecast is available at all. */
export function seasonalEstimateC(now: Date): number {
  const m = now.getUTCMonth(); // 0 = Jan
  return [7, 10, 15, 20, 25, 27, 26, 26, 24, 19, 13, 8][m]!;
}

export function _clearWeatherMemory(): void {
  memory.clear();
}

export async function tonightMinC(db: Db, lat: number, lng: number, opts: WeatherOptions = {}): Promise<TonightForecast> {
  const now = (opts.now ?? (() => new Date()))();
  const cell = cellFor(lat, lng);
  const mode = opts.mode ?? (process.env.WEATHER_MODE === 'fixed' ? 'fixed' : 'live');
  if (mode === 'fixed') {
    const minC = opts.fixedC ?? Number(process.env.WEATHER_FIXED_C ?? 6);
    return { minC, source: 'fixed', fetchedAt: now.toISOString(), cell };
  }

  const fresh = (f?: TonightForecast) => f && now.getTime() - Date.parse(f.fetchedAt) < FRESH_MS;
  const mem = memory.get(cell);
  if (fresh(mem)) return { ...mem!, source: 'cached' };

  const key = { PK: `WEATHER#${cell}`, SK: 'TONIGHT' };
  let stored: TonightForecast | undefined;
  try {
    const res = await db.doc.send(new GetCommand({ TableName: db.table, Key: key }));
    if (res.Item) stored = { minC: res.Item.minC, fetchedAt: res.Item.fetchedAt, source: 'cached', cell };
  } catch {
    /* cache read failure is not fatal */
  }
  if (fresh(stored)) {
    memory.set(cell, stored!);
    return stored!;
  }

  try {
    const minC = await fetchTonightMin(lat, lng, now, opts.fetchImpl ?? fetch);
    const f: TonightForecast = { minC, source: 'live', fetchedAt: now.toISOString(), cell };
    memory.set(cell, f);
    await db.doc
      .send(
        new PutCommand({
          TableName: db.table,
          Item: { ...key, entity: 'WEATHER', cell, minC, fetchedAt: f.fetchedAt, ttl: Math.floor(now.getTime() / 1000) + 2 * 86400 },
        }),
      )
      .catch(() => undefined);
    return f;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'forecast_unavailable', cell, err: String(err) }));
    if (stored) return { ...stored, source: 'stale' };
    return { minC: seasonalEstimateC(now), source: 'estimate', fetchedAt: now.toISOString(), cell };
  }
}

interface OpenMeteoHourly {
  utc_offset_seconds?: number;
  hourly?: { time?: string[]; temperature_2m?: (number | null)[] };
}

export async function fetchTonightMin(lat: number, lng: number, now: Date, fetchImpl: typeof fetch): Promise<number> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}` +
    `&hourly=temperature_2m&timezone=auto&forecast_days=2`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`open-meteo ${res.status}`);
  return tonightMinFromHourly((await res.json()) as OpenMeteoHourly, now);
}

/** Pure: picks the coldest hour between max(now, 18:00 local) and 09:00 the next morning. */
export function tonightMinFromHourly(body: OpenMeteoHourly, now: Date): number {
  const times = body.hourly?.time ?? [];
  const temps = body.hourly?.temperature_2m ?? [];
  const offsetMs = (body.utc_offset_seconds ?? 0) * 1000;
  const local = new Date(now.getTime() + offsetMs); // wall clock as UTC fields
  const y = local.getUTCFullYear();
  const mo = local.getUTCMonth();
  const d = local.getUTCDate();
  const h = local.getUTCHours();
  // Before 09:00 we are still inside last night; otherwise tonight starts at 18:00.
  const start = h < 9 ? Date.UTC(y, mo, d, h) : Math.max(Date.UTC(y, mo, d, h), Date.UTC(y, mo, d, 18));
  const end = h < 9 ? Date.UTC(y, mo, d, 9) : Date.UTC(y, mo, d + 1, 9);
  let min = Infinity;
  times.forEach((t, i) => {
    const at = Date.parse(`${t}:00Z`); // Open-Meteo local times, no zone
    const v = temps[i];
    if (at >= start && at <= end && typeof v === 'number') min = Math.min(min, v);
  });
  if (!Number.isFinite(min)) throw new Error('no forecast hours for tonight');
  return Math.round(min * 10) / 10;
}
