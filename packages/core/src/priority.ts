/**
 * Cold-based priority: which shelter should the next bundle go to?
 *
 * score (0–100) = 40% cold      — tonight's minimum: 16°C → 0, 2°C → full
 *               + 25% people    — people sleeping there tonight, 60+ → full
 *               + 20% waiting   — age of its oldest open request, 8h+ → full
 *               + 15% gap       — share of people still without an item (outstanding ÷ people)
 * A shelter with nothing outstanding scores 0. Every part is returned, so the UI can say *why*:
 * "6°C tonight · 40 people · waiting 3h".
 */
import { getShelterDetail, listShelters, type Need } from './catalog.ts';
import type { Db } from './db.ts';
import type { Shelter } from './types.ts';
import { tonightMinC, type ForecastSource, type WeatherOptions } from './weather.ts';

export const WEIGHTS = { cold: 0.4, people: 0.25, waiting: 0.2, gap: 0.15 } as const;

export interface Priority {
  score: number;
  minC: number;
  forecast: ForecastSource;
  people: number;
  waitingMinutes: number;
  outstanding: number;
  parts: { cold: number; people: number; waiting: number; gap: number };
  /** English one-liner for logs and the API; the app builds a translated one from the parts. */
  reason: string;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round2 = (x: number) => Math.round(x * 100) / 100;

export function formatWait(minutes: number): string {
  if (minutes < 60) return `${Math.max(0, Math.round(minutes))}m`;
  return `${Math.floor(minutes / 60)}h`;
}

export function scorePriority(input: { minC: number; forecast?: ForecastSource; people: number; waitingMinutes: number; outstanding: number }): Priority {
  const parts = {
    cold: round2(clamp01((16 - input.minC) / 14)),
    people: round2(clamp01(input.people / 60)),
    waiting: round2(clamp01(input.waitingMinutes / 480)),
    gap: round2(clamp01(input.outstanding / Math.max(1, input.people))),
  };
  const raw =
    WEIGHTS.cold * parts.cold + WEIGHTS.people * parts.people + WEIGHTS.waiting * parts.waiting + WEIGHTS.gap * parts.gap;
  const score = input.outstanding > 0 ? Math.round(raw * 100) : 0;
  const minC = Math.round(input.minC);
  return {
    score,
    minC: input.minC,
    forecast: input.forecast ?? 'fixed',
    people: input.people,
    waitingMinutes: Math.round(input.waitingMinutes),
    outstanding: input.outstanding,
    parts,
    reason:
      input.outstanding > 0
        ? `${minC}°C tonight · ${input.people} people · waiting ${formatWait(input.waitingMinutes)}`
        : `${minC}°C tonight · all needs met`,
  };
}

export function shelterPriority(shelter: Shelter, needs: Need[], minC: number, forecast: ForecastSource, now: Date): Priority {
  const open = needs.filter((n) => n.requested - n.delivered > 0);
  const outstanding = open.reduce((s, n) => s + (n.requested - n.delivered), 0);
  const oldest = open.reduce((m, n) => Math.min(m, Date.parse(n.openedAt)), Infinity);
  const waitingMinutes = Number.isFinite(oldest) ? (now.getTime() - oldest) / 60_000 : 0;
  return scorePriority({ minC, forecast, people: shelter.people, waitingMinutes, outstanding });
}

export interface RankedShelter {
  shelter: Shelter;
  needs: Need[];
  priority: Priority;
  rank: number;
}

/** All shelters with their needs and priority, most urgent first. Forecasts are fetched once per grid cell. */
export async function rankShelters(db: Db, opts: WeatherOptions = {}): Promise<RankedShelter[]> {
  const now = (opts.now ?? (() => new Date()))();
  const shelters = await listShelters(db);
  const forecasts = new Map<string, ReturnType<typeof tonightMinC>>();
  const forecastFor = (s: Shelter) => {
    const k = `${s.lat.toFixed(1)},${s.lng.toFixed(1)}`;
    if (!forecasts.has(k)) forecasts.set(k, tonightMinC(db, s.lat, s.lng, opts));
    return forecasts.get(k)!;
  };
  const rows = await Promise.all(
    shelters.map(async (s) => {
      const [detail, f] = await Promise.all([getShelterDetail(db, s.shelterId), forecastFor(s)]);
      const needs = detail?.needs ?? [];
      return { shelter: detail?.shelter ?? s, needs, priority: shelterPriority(detail?.shelter ?? s, needs, f.minC, f.source, now) };
    }),
  );
  return rows
    .sort((a, b) => b.priority.score - a.priority.score || a.shelter.name.localeCompare(b.shelter.name))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}
