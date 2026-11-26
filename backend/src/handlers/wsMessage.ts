import { log } from '../lib/config';
import { deleteSubscription, saveSubscription, sendToConnection } from '../lib/pubsub';
import { parseSubscription } from '../lib/subscriptions';

interface MessageEvent {
  body?: string | null;
  requestContext: { connectionId: string };
}

/**
 * WebSocket $default route. Client protocol (JSON):
 *   { "action": "subscribe",   "id": "1", "query": "subscription { itemCreated { id name } }" }
 *   { "action": "unsubscribe", "id": "1" }
 *   { "action": "ping" }
 * Server -> client: { type: "ack" | "next" | "error" | "pong", id, payload }
 */
export async function handler(event: MessageEvent) {
  const { connectionId } = event.requestContext;
  let msg: { action?: string; id?: unknown; query?: unknown };
  try {
    msg = JSON.parse(event.body ?? '{}');
  } catch {
    await sendToConnection(connectionId, { type: 'error', payload: { message: 'Message must be JSON' } });
    return { statusCode: 400 };
  }

  const id = typeof msg.id === 'string' && msg.id.length <= 64 ? msg.id : '1';

  switch (msg.action) {
    case 'subscribe': {
      const parsed = parseSubscription(msg.query);
      if ('error' in parsed) {
        await sendToConnection(connectionId, { type: 'error', id, payload: { message: parsed.error } });
        return { statusCode: 400 };
      }
      await saveSubscription(connectionId, id, parsed.topic, msg.query as string);
      log('info', 'subscribed', { connectionId, id, topic: parsed.topic });
      await sendToConnection(connectionId, { type: 'ack', id, payload: { topic: parsed.topic } });
      return { statusCode: 200 };
    }
    case 'unsubscribe':
      await deleteSubscription(connectionId, id);
      await sendToConnection(connectionId, { type: 'complete', id });
      return { statusCode: 200 };
    case 'ping':
      await sendToConnection(connectionId, { type: 'pong' });
      return { statusCode: 200 };
    default:
      await sendToConnection(connectionId, { type: 'error', id, payload: { message: 'Unknown action' } });
      return { statusCode: 400 };
  }
}
