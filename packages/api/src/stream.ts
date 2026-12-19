import { createDb, handleLeaseRecords, type StreamRecord } from '@blanketrun/core';

const db = createDb();

interface StreamEvent {
  Records: (StreamRecord & { eventID?: string })[];
}

/**
 * DynamoDB Streams → Lambda (with ReportBatchItemFailures). One record at a time so a failure only
 * retries from that record onward; the handlers themselves are idempotent.
 */
export async function handler(event: StreamEvent): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  for (const record of event.Records) {
    try {
      await handleLeaseRecords(db, [record]);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'stream_record_failed', eventID: record.eventID, err: String(err) }));
      return { batchItemFailures: [{ itemIdentifier: record.eventID ?? '' }] };
    }
  }
  return { batchItemFailures: [] };
}
