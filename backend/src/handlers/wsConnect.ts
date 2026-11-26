import { log } from '../lib/config';

interface ConnectEvent {
  headers?: Record<string, string | undefined>;
  requestContext: { connectionId: string };
}

export function isOriginAllowed(origin: string | undefined, allowedCsv = process.env.ALLOWED_ORIGINS ?? ''): boolean {
  // Browsers always send Origin; non-browser clients (CLI tools, tests) don't and can't be CSRF'd.
  if (!origin) return true;
  const allowed = allowedCsv.split(',').map((s) => s.trim()).filter(Boolean);
  return allowed.length === 0 || allowed.includes(origin);
}

/** WebSocket $connect: access control by Origin. */
export async function handler(event: ConnectEvent) {
  const origin = event.headers?.Origin ?? event.headers?.origin;
  if (!isOriginAllowed(origin)) {
    log('warn', 'rejected websocket connection', { origin, connectionId: event.requestContext.connectionId });
    return { statusCode: 403 };
  }
  log('info', 'websocket connected', { connectionId: event.requestContext.connectionId });
  return { statusCode: 200 };
}
