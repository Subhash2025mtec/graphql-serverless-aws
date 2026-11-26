import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createYoga } from 'graphql-yoga';
import { closePool } from './db';
import { log } from './log';
import { schema } from './schema';

const port = Number(process.env.PORT ?? 4000);
const apiKey = process.env.INTERNAL_API_KEY ?? '';

if (!apiKey) {
  log('error', 'INTERNAL_API_KEY is not set - refusing to start');
  process.exit(1);
}

const yoga = createYoga({
  schema,
  graphqlEndpoint: '/graphql',
  graphiql: false,
  landingPage: false,
  // Unexpected errors are hidden from callers; isDev:false also stops yoga attaching stack traces.
  maskedErrors: { isDev: false },
});

/** Constant-time comparison of the internal API key header. */
export function isAuthorized(header: string | string[] | undefined, expected = apiKey): boolean {
  if (typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  if (!isAuthorized(req.headers['x-internal-api-key'])) {
    log('warn', 'unauthorized request', { url: req.url, remote: req.socket.remoteAddress });
    res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }));
    return;
  }
  void yoga(req, res);
});

server.listen(port, () => log('info', 'private GraphQL server listening', { port }));

// Graceful shutdown: ECS sends SIGTERM on deploys / scale-in.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log('info', 'shutting down', { signal });
    server.close(() => {
      closePool().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
