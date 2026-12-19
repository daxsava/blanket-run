export const ITEM_TYPES = ['BLANKET_ADULT', 'BLANKET_KIDS', 'JACKET_ADULT', 'JACKET_KIDS'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** Sizes used per item type. Blankets are one size ("STD"). */
export const SIZES: Record<ItemType, readonly string[]> = {
  BLANKET_ADULT: ['STD'],
  BLANKET_KIDS: ['STD'],
  JACKET_ADULT: ['M', 'L', 'XL'],
  JACKET_KIDS: ['S', 'M'],
};

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface CollectionPoint extends GeoPoint {
  pointId: string;
  name: string;
  address: string;
}

export interface Shelter extends GeoPoint {
  shelterId: string;
  name: string;
  address: string;
  people: number;
}

export type Bucket = 'onHand' | 'claimed' | 'inTransit' | 'delivered';
export const BUCKETS: readonly Bucket[] = ['onHand', 'claimed', 'inTransit', 'delivered'];
export type Buckets = Record<Bucket, number>;
export type Delta = Partial<Buckets>;

export interface StockCounter extends Buckets {
  pointId: string;
  itemType: ItemType;
  size: string;
  version: number;
}

export type BundleStatus = 'AVAILABLE' | 'CLAIMED' | 'IN_TRANSIT' | 'DELIVERED';

export interface Bundle {
  bundleId: string;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  status: BundleStatus;
  version: number;
  claimId?: string;
  volunteerId?: string;
  createdAt: string;
  updatedAt: string;
  /** Set while CLAIMED: the claim's expiry, so claim-time expiry checks need no extra read. */
  claimExpiresAt?: string;
}

export type ClaimStatus = 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'RELEASED' | 'EXPIRED';

export interface Claim {
  claimId: string;
  bundleId: string;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  volunteerId: string;
  status: ClaimStatus;
  createdAt: string;
  expiresAt: string;
  shelterId?: string;
  pickedUpAt?: string;
  reroute?: RerouteSuggestion;
  updatedAt: string;
}

export interface RerouteSuggestion {
  /** Shelter the volunteer is heading to, whose need dropped. */
  fromShelterId: string;
  fromShelterName: string;
  /** Units of this load the destination no longer needs. */
  surplus: number;
  /** Best other shelter, or null when no other shelter needs this item right now. */
  toShelterId: string | null;
  toShelterName?: string;
  toNeed?: number;
  distanceKm?: number;
  /** Why the new shelter is urgent, e.g. "6°C tonight · 40 people · waiting 3h". */
  toReason?: string;
  why: string;
  createdAt: string;
}

export type LedgerEventType = 'DONATION_IN' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'RELEASED' | 'EXPIRED';

export interface LedgerEvent {
  eventId: string;
  type: LedgerEventType;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  delta: Delta;
  bundleId: string;
  claimId?: string;
  volunteerId?: string;
  shelterId?: string;
  at: string;
}

export interface Alternative {
  bundleId: string;
  pointId: string;
  pointName: string;
  itemType: ItemType;
  size: string;
  qty: number;
  version: number;
  distanceKm: number;
}

export type ClaimRejection = 'ALREADY_CLAIMED' | 'STALE_VERSION' | 'NOT_FOUND' | 'INSUFFICIENT_STOCK';

export type ClaimResult =
  | { ok: true; claim: Claim; replayed: boolean }
  | { ok: false; reason: ClaimRejection; alternatives: Alternative[] };
