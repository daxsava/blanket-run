export type ItemType = 'BLANKET_ADULT' | 'BLANKET_KIDS' | 'JACKET_ADULT' | 'JACKET_KIDS';

export interface Bundle {
  bundleId: string;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  status: string;
  version: number;
}

export interface StockCounter {
  itemType: ItemType;
  size: string;
  onHand: number;
  claimed: number;
  inTransit: number;
  delivered: number;
}

export interface PointView {
  pointId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  stock: StockCounter[];
  bundles: Bundle[];
}

export interface NeedView {
  itemType: ItemType;
  size: string;
  requested: number;
  delivered: number;
  outstanding: number;
  openedAt: string;
}

export interface ShelterView {
  shelterId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  people: number;
  needs: NeedView[];
  rank: number;
  priority: Priority;
}

export type ForecastSource = 'live' | 'cached' | 'stale' | 'estimate' | 'fixed';

export interface Priority {
  score: number;
  minC: number;
  forecast: ForecastSource;
  people: number;
  waitingMinutes: number;
  outstanding: number;
  parts: { cold: number; people: number; waiting: number; gap: number };
}

export interface Overview {
  points: PointView[];
  shelters: ShelterView[];
  serverTime: string;
}

export interface Claim {
  claimId: string;
  bundleId: string;
  pointId: string;
  itemType: ItemType;
  size: string;
  qty: number;
  status: 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'RELEASED' | 'EXPIRED';
  createdAt: string;
  expiresAt: string;
  updatedAt?: string;
  shelterId?: string;
  reroute?: RerouteSuggestion;
}

export interface RerouteSuggestion {
  fromShelterId: string;
  fromShelterName: string;
  surplus: number;
  toShelterId: string | null;
  toShelterName?: string;
  toNeed?: number;
  distanceKm?: number;
  createdAt: string;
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
