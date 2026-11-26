type Handler = (data: Record<string, unknown>) => void;
export type ConnectionState = 'connecting' | 'open' | 'closed';

/**
 * Minimal GraphQL-subscriptions client for the API Gateway WebSocket API.
 * Re-subscribes automatically after reconnects (exponential back-off).
 */
export class SubscriptionClient {
  private ws?: WebSocket;
  private handlers = new Map<string, { query: string; onData: Handler }>();
  private retry = 0;
  private stopped = false;

  constructor(
    private url: string,
    private onState: (s: ConnectionState) => void = () => {},
  ) {
    this.connect();
  }

  subscribe(id: string, query: string, onData: Handler) {
    this.handlers.set(id, { query, onData });
    this.send({ action: 'subscribe', id, query });
  }

  close() {
    this.stopped = true;
    this.ws?.close();
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private connect() {
    this.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.onState('open');
      for (const [id, h] of this.handlers) this.send({ action: 'subscribe', id, query: h.query });
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as {
        type: string;
        id?: string;
        payload?: { data?: Record<string, unknown>; message?: string };
      };
      if (msg.type === 'next' && msg.id && msg.payload?.data) this.handlers.get(msg.id)?.onData(msg.payload.data);
      if (msg.type === 'error') console.warn('subscription error', msg.payload?.message);
    };

    ws.onclose = () => {
      this.onState('closed');
      if (this.stopped) return;
      const delay = Math.min(30_000, 1_000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
