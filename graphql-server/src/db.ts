import { Pool, type QueryResultRow } from 'pg';
import { log } from './log';

function ssl() {
  const mode = process.env.DB_SSL ?? 'verify';
  if (mode === 'off') return false;
  // NODE_EXTRA_CA_CERTS (set in the Dockerfile) contains the Amazon RDS CA bundle.
  return { rejectUnauthorized: mode === 'verify' };
}

// DB_USER / DB_PASSWORD are injected by ECS from AWS Secrets Manager.
const pool = new Pool({
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME ?? 'appdb',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: ssl(),
  max: Number(process.env.DB_POOL_MAX ?? 5),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => log('error', 'idle postgres client error', { error: err.message }));

export function query<T extends QueryResultRow>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export function closePool() {
  return pool.end();
}
