import { log } from '../lib/config';
import { deleteConnection } from '../lib/pubsub';

/** WebSocket $disconnect: remove every subscription that belonged to this connection. */
export async function handler(event: { requestContext: { connectionId: string } }) {
  const { connectionId } = event.requestContext;
  await deleteConnection(connectionId);
  log('info', 'websocket disconnected', { connectionId });
  return { statusCode: 200 };
}
