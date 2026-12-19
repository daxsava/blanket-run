import { monotonicFactory } from 'ulid';
import type { Db } from './db.ts';
import { gsi, keys } from './keys.ts';
import type { TxItem } from './tx.ts';
import type { LedgerEvent } from './types.ts';

const ulid = monotonicFactory();

/**
 * The ledger event that goes into the SAME transaction as the stock change it describes.
 * If the transaction is cancelled, neither the event nor the stock change exists.
 */
export function ledgerPut(db: Db, e: Omit<LedgerEvent, 'eventId'>): { item: TxItem; event: LedgerEvent } {
  const event: LedgerEvent = { ...e, eventId: ulid(Date.parse(e.at)) };
  return {
    event,
    item: {
      Put: {
        TableName: db.table,
        Item: {
          ...keys.ledger(event.pointId, event.itemType, event.size, event.eventId),
          GSI2PK: gsi.ledger,
          GSI2SK: `${event.at}#${event.eventId}`,
          entity: 'LEDGER',
          ...event,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
  };
}
