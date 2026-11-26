import {
  ApiGatewayManagementApiClient,
  GoneException,
  PostToConnectionCommand,
} from '@aws-sdk/client-apigatewaymanagementapi';
import {
  DeleteItemCommand,
  DynamoDBClient,
  PutItemCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/client-dynamodb';
import { graphql } from 'graphql';
import { schema, type Topic } from '../graphql/schema';
import { log, required } from './config';

const ddb = new DynamoDBClient({});
let mgmt: ApiGatewayManagementApiClient | undefined;

function mgmtClient(): ApiGatewayManagementApiClient {
  mgmt ??= new ApiGatewayManagementApiClient({ endpoint: required('WS_ENDPOINT') });
  return mgmt;
}

const table = () => required('CONNECTIONS_TABLE');

/** Sends a JSON message to one WebSocket connection. Returns false if the client is gone. */
export async function sendToConnection(connectionId: string, message: unknown): Promise<boolean> {
  try {
    await mgmtClient().send(
      new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(message)) }),
    );
    return true;
  } catch (err) {
    if (err instanceof GoneException || (err as { name?: string }).name === 'GoneException') return false;
    throw err;
  }
}

export async function saveSubscription(connectionId: string, subscriptionId: string, topic: Topic, query: string) {
  const ttl = Math.floor(Date.now() / 1000) + 2 * 60 * 60; // auto-expire stale rows after 2h
  await ddb.send(
    new PutItemCommand({
      TableName: table(),
      Item: {
        connectionId: { S: connectionId },
        subscriptionId: { S: subscriptionId },
        topic: { S: topic },
        query: { S: query },
        ttl: { N: String(ttl) },
      },
    }),
  );
}

export async function deleteSubscription(connectionId: string, subscriptionId: string) {
  await ddb.send(
    new DeleteItemCommand({
      TableName: table(),
      Key: { connectionId: { S: connectionId }, subscriptionId: { S: subscriptionId } },
    }),
  );
}

export async function deleteConnection(connectionId: string) {
  const res = await ddb.send(
    new QueryCommand({
      TableName: table(),
      KeyConditionExpression: 'connectionId = :c',
      ExpressionAttributeValues: { ':c': { S: connectionId } },
    }),
  );
  await Promise.all(
    (res.Items ?? []).map((it) => deleteSubscription(connectionId, it.subscriptionId?.S ?? '')),
  );
}

/**
 * Publishes an event to every subscriber of `topic`.
 * Each subscriber's own GraphQL selection set is executed against the payload,
 * so clients receive exactly the fields they asked for.
 * Never throws - a failed broadcast must not fail the mutation.
 */
export async function publish(topic: Topic, payload: unknown): Promise<number> {
  if (!process.env.CONNECTIONS_TABLE || !process.env.WS_ENDPOINT) return 0;

  try {
    const res = await ddb.send(
      new ScanCommand({
        TableName: table(),
        FilterExpression: 'topic = :t',
        ExpressionAttributeValues: { ':t': { S: topic } },
      }),
    );

    let delivered = 0;
    await Promise.all(
      (res.Items ?? []).map(async (it) => {
        const connectionId = it.connectionId?.S;
        const subscriptionId = it.subscriptionId?.S;
        const query = it.query?.S;
        if (!connectionId || !subscriptionId || !query) return;

        const result = await graphql({ schema, source: query, rootValue: { [topic]: payload } });
        try {
          const ok = await sendToConnection(connectionId, { type: 'next', id: subscriptionId, payload: result });
          if (ok) delivered++;
          else await deleteSubscription(connectionId, subscriptionId);
        } catch (err) {
          log('error', 'postToConnection failed', { connectionId, error: (err as Error).message });
        }
      }),
    );

    log('info', 'published subscription event', { topic, delivered });
    return delivered;
  } catch (err) {
    log('error', 'publish failed', { topic, error: (err as Error).message });
    return 0;
  }
}
