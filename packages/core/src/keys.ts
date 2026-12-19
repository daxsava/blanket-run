import type { ItemType } from './types.ts';

/** All key construction lives here so the table design is in one place (see docs/data-model.md). */
export const keys = {
  point: (pointId: string) => ({ PK: `POINT#${pointId}`, SK: 'META' }),
  stock: (pointId: string, itemType: ItemType, size: string) => ({
    PK: `POINT#${pointId}`,
    SK: `STOCK#${itemType}#${size}`,
  }),
  bundle: (pointId: string, bundleId: string) => ({ PK: `POINT#${pointId}`, SK: `BUNDLE#${bundleId}` }),
  shelter: (shelterId: string) => ({ PK: `SHELTER#${shelterId}`, SK: 'META' }),
  need: (shelterId: string, itemType: ItemType, size: string) => ({
    PK: `SHELTER#${shelterId}`,
    SK: `NEED#${itemType}#${size}`,
  }),
  token: (tokenHash: string) => ({ PK: `TOKEN#${tokenHash}`, SK: 'META' }),
  claim: (claimId: string) => ({ PK: `CLAIM#${claimId}`, SK: 'META' }),
  ledger: (pointId: string, itemType: ItemType, size: string, eventId: string) => ({
    PK: `LEDGER#${pointId}`,
    SK: `${itemType}#${size}#${eventId}`,
  }),
  idempotency: (key: string) => ({ PK: `IDEMP#${key}`, SK: 'IDEMP' }),
  /** Short-lived item whose TTL deletion (→ Stream) is the backstop for claim expiry. */
  lease: (claimId: string) => ({ PK: `LEASE#${claimId}`, SK: 'LEASE' }),
};

export const gsi = {
  points: 'POINTS',
  shelters: 'SHELTERS',
  available: (itemType: ItemType, size: string) => `AVAIL#${itemType}#${size}`,
  availableSk: (pointId: string, bundleId: string) => `POINT#${pointId}#${bundleId}`,
  volunteer: (volunteerId: string) => `VOL#${volunteerId}`,
  activeClaims: 'CLAIMS#ACTIVE',
  /** Claims picked up and heading to a shelter (sparse). */
  enroute: (shelterId: string) => `ENROUTE#${shelterId}`,
  ledger: 'LEDGER',
};
