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
  if (size === 'STD') return ITEM_LABELS[itemType];
  if (itemType === 'JACKET_KIDS') return `${ITEM_LABELS[itemType]} · ${size === 'S' ? 'age 4–7' : 'age 8–12'}`;
  return `${ITEM_LABELS[itemType]} · ${size}`;
}

export const itemIcon = (itemType: ItemType) => ITEM_ICONS[itemType];

export function timeAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return `${h}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
}

export function countdown(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((Date.parse(iso) - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
