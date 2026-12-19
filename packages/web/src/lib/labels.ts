import type { Priority } from './types';
import { t } from './i18n';
import type { ItemType } from './types';

const ITEM_LABELS: Record<ItemType, string> = {
  BLANKET_ADULT: 'Adult blanket',
  BLANKET_KIDS: "Kids' blanket",
  JACKET_ADULT: 'Adult jacket',
  JACKET_KIDS: "Kids' jacket",
};

const ITEM_ICONS: Record<ItemType, string> = {
  BLANKET_ADULT: '🛏️',
  BLANKET_KIDS: '🧸',
  JACKET_ADULT: '🧥',
  JACKET_KIDS: '🧒',
};

export function itemLabel(itemType: ItemType, size: string): string {
  const name = t(ITEM_LABELS[itemType]);
  if (size === 'STD') return name;
  if (itemType === 'JACKET_KIDS') return `${name} · ${t(size === 'S' ? 'age 4–7' : 'age 8–12')}`;
  return `${name} · ${size}`;
}

export const itemIcon = (itemType: ItemType) => ITEM_ICONS[itemType];

export function timeAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 60) return t('{m}m', { m: mins });
  const h = Math.floor(mins / 60);
  return mins % 60 ? t('{h}h {m}m', { h, m: mins % 60 }) : t('{h}h', { h });
}

export function countdown(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((Date.parse(iso) - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "6°C tonight · 40 people · waiting 3h" — built from the score's parts so it translates. */
export function priorityReason(p: Priority): string {
  const cold = t('{c}°C tonight', { c: Math.round(p.minC) }) + (p.forecast === 'estimate' || p.forecast === 'stale' ? '*' : '');
  if (p.outstanding === 0) return `${cold} · ${t('all needs met')}`;
  const wait = p.waitingMinutes < 60 ? t('{m}m', { m: p.waitingMinutes }) : t('{h}h', { h: Math.floor(p.waitingMinutes / 60) });
  return `${cold} · ${t('{n} people', { n: p.people })} · ${t('waiting {t}', { t: wait })}`;
}

/** What sets this shelter apart from the others (the part furthest above the average), for a short label. */
export function topDriver(p: Priority, all: Priority[]): string | undefined {
  const W = { cold: 0.4, people: 0.25, waiting: 0.2, gap: 0.15 } as const;
  const open = all.filter((x) => x.score > 0);
  const keys = Object.keys(W) as (keyof typeof W)[];
  const lead = keys
    .map((k) => [k, W[k] * (p.parts[k] - open.reduce((n, x) => n + x.parts[k], 0) / Math.max(1, open.length))] as const)
    .sort((a, b) => b[1] - a[1])[0]!;
  if (lead[1] <= 0.01) return undefined;
  return { cold: t('Coldest'), people: t('Most people'), waiting: t('Waiting longest'), gap: t('Biggest gap') }[lead[0]];
}
