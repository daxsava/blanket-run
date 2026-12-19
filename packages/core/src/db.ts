import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export interface Db {
  client: DynamoDBClient;
  doc: DynamoDBDocumentClient;
  table: string;
}

export interface DbOptions {
  table?: string;
  endpoint?: string;
  region?: string;
}

/**
 * Create a DynamoDB handle. When DYNAMODB_ENDPOINT is set (local dev / tests) we point at
 * DynamoDB Local with dummy credentials; in Lambda the default credential chain is used.
 */
export function createDb(opts: DbOptions = {}): Db {
  const endpoint = opts.endpoint ?? process.env.DYNAMODB_ENDPOINT;
  const client = new DynamoDBClient({
    region: opts.region ?? process.env.AWS_REGION ?? 'ap-south-1',
    ...(endpoint ? { endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  });
  const doc = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true },
  });
  return { client, doc, table: opts.table ?? process.env.TABLE_NAME ?? 'BlanketRun' };
}
