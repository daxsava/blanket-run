import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _clearWeatherMemory,
  getPortalView,
  putShelter,
  rankShelters,
  scorePriority,
  setNeed,
  tonightMinC,
  tonightMinFromHourly,
  updateShelterNeeds,
  type Db,
} from '../src/index.ts';
import { cleanup, freshDb } from './helpers.ts';

describe('urgency score', () => {
  it('colder, fuller and longer-waiting shelters rank higher, and the reason says why', () => {
    const base = { minC: 10, people: 30, waitingMinutes: 60, outstanding: 20 };
    const p = scorePriority(base);
    expect(scorePriority({ ...base, minC: 4 }).score).toBeGreaterThan(p.score);
    expect(scorePriority({ ...base, people: 60 }).score).toBeGreaterThan(p.score);
    expect(scorePriority({ ...base, waitingMinutes: 300 }).score).toBeGreaterThan(p.score);
    expect(scorePriority({ minC: 6, people: 40, waitingMinutes: 185, outstanding: 25 }).reason).toBe('6°C tonight · 40 people · waiting 3h');
  });

  it('is bounded 0–100, and a shelter with nothing outstanding scores 0', () => {
    expect(scorePriority({ minC: -5, people: 500, waitingMinutes: 5000, outstanding: 999 }).score).toBe(100);
    expect(scorePriority({ minC: 30, people: 10, waitingMinutes: 0, outstanding: 1 }).score).toBeLessThan(10); // warm, small, nearly met
    const met = scorePriority({ minC: 2, people: 80, waitingMinutes: 600, outstanding: 0 });
    expect(met.score).toBe(0);
    expect(met.reason).toBe('2°C tonight · all needs met');
  });
});

describe('tonight\'s forecast', () => {
  // Open-Meteo shape with timezone=auto (IST, +05:30): local wall-clock hours, no zone suffix.
  const body = (temps: Record<string, number>) => ({
    utc_offset_seconds: 19800,
    hourly: { time: Object.keys(temps), temperature_2m: Object.values(temps) },
  });
  const day = {
    '2026-12-19T06:00': 3, // this morning: not tonight once it is evening
    '2026-12-19T14:00': 19,
    '2026-12-19T20:00': 11,
    '2026-12-20T04:00': 6.4,
    '2026-12-20T06:00': 5.8,
    '2026-12-20T12:00': 2, // tomorrow midday: outside tonight
  };

  it('takes the coldest hour from evening to 09:00 next morning, local time', () => {
    const at7pmIST = new Date('2026-12-19T13:30:00Z');
    expect(tonightMinFromHourly(body(day), at7pmIST)).toBe(5.8);
  });

  it('before 09:00 it means the rest of the current night', () => {
    const at5amIST = new Date('2026-12-19T23:30:00Z'); // 05:00 on the 20th
    expect(tonightMinFromHourly(body(day), at5amIST)).toBe(5.8);
  });

  describe('fetching and caching', () => {
    let db: Db;
    let calls = 0;
    const ok = (async () => {
      calls++;
      return new Response(JSON.stringify(body(day)), { status: 200 });
    }) as unknown as typeof fetch;
    const down = (async () => {
      calls++;
      throw new Error('network down');
    }) as unknown as typeof fetch;
    let t = Date.parse('2026-12-19T13:30:00Z');
    const now = () => new Date(t);

    beforeEach(async () => {
      db = await freshDb();
      _clearWeatherMemory();
      calls = 0;
      t = Date.parse('2026-12-19T13:30:00Z');
    });
    afterEach(async () => {
      await cleanup(db);
    });

    it('fetches once, then serves the cached value for an hour (shared through the table)', async () => {
      const a = await tonightMinC(db, 26.85, 80.95, { mode: 'live', fetchImpl: ok, now });
      expect(a).toMatchObject({ minC: 5.8, source: 'live', cell: '26.9,81.0' });
      _clearWeatherMemory(); // a different Lambda: no memory, but the table has it
      const b = await tonightMinC(db, 26.86, 80.96, { mode: 'live', fetchImpl: ok, now });
      expect(b).toMatchObject({ minC: 5.8, source: 'cached' });
      expect(calls).toBe(1);
      t += 61 * 60_000;
      await tonightMinC(db, 26.85, 80.95, { mode: 'live', fetchImpl: ok, now });
      expect(calls).toBe(2);
    });

    it('Open-Meteo down: falls back to the last value (marked stale), else a seasonal estimate', async () => {
      const est = await tonightMinC(db, 26.85, 80.95, { mode: 'live', fetchImpl: down, now });
      expect(est).toMatchObject({ source: 'estimate', minC: 8 }); // December, North Indian plains

      await tonightMinC(db, 26.85, 80.95, { mode: 'live', fetchImpl: ok, now });
      t += 3 * 3600_000;
      _clearWeatherMemory();
      const stale = await tonightMinC(db, 26.85, 80.95, { mode: 'live', fetchImpl: down, now });
      expect(stale).toMatchObject({ source: 'stale', minC: 5.8 });
    });
  });
});

describe('ranking shelters', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
  });
  afterEach(async () => {
    await cleanup(db);
  });

  it('ranks by urgency; met shelters drop to the bottom; reopening a met need restarts its waiting clock', async () => {
    const now = new Date();
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
    await putShelter(db, { shelterId: 'big', name: 'Big', address: 'x', lat: 26.83, lng: 80.92, people: 60 });
    await putShelter(db, { shelterId: 'small', name: 'Small', address: 'x', lat: 26.84, lng: 80.93, people: 15 });
    await putShelter(db, { shelterId: 'met', name: 'Met', address: 'x', lat: 26.85, lng: 80.94, people: 80 });
    await setNeed(db, { shelterId: 'big', itemType: 'BLANKET_ADULT', size: 'STD', requested: 30, at: hoursAgo(4).toISOString() });
    await setNeed(db, { shelterId: 'small', itemType: 'BLANKET_ADULT', size: 'STD', requested: 5, at: hoursAgo(1).toISOString() });
    await setNeed(db, { shelterId: 'met', itemType: 'BLANKET_ADULT', size: 'STD', requested: 0, at: hoursAgo(9).toISOString() });

    const ranked = await rankShelters(db);
    expect(ranked.map((r) => r.shelter.shelterId)).toEqual(['big', 'small', 'met']);
    expect(ranked[0]!.priority.reason).toBe('6°C tonight · 60 people · waiting 4h');
    expect(ranked[2]!.priority.score).toBe(0);

    // "Met" asks again: it has waited 0 minutes, not 9 hours.
    const v = (await getPortalView(db, 'met'))!.needs.find((n) => n.itemType === 'BLANKET_ADULT')!;
    expect((await updateShelterNeeds(db, 'met', { needs: [{ itemType: 'BLANKET_ADULT', size: 'STD', outstanding: 10, expectedVersion: v.version }] })).ok).toBe(true);
    const met = (await rankShelters(db)).find((r) => r.shelter.shelterId === 'met')!;
    expect(met.priority.waitingMinutes).toBeLessThan(2);
  });
});
