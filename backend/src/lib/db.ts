import { Pool, type PoolConfig } from 'pg';
import { log, required } from './config';
import { clearSecretCache, getSecretJson } from './secrets';

/** 'app' = least-privilege runtime user, 'admin' = RDS master user (migrations only). */
export type DbRole = 'app' | 'admin';

const pools = new Map<DbRole, Pool>();

export function sslConfig(mode = process.env.DB_SSL ?? 'verify'): PoolConfig['ssl'] {
  if (mode === 'off') return false;
  // 'verify' validates the RDS certificate chain (NODE_EXTRA_CA_CERTS points at the RDS CA bundle).
  return { rejectUnauthorized: mode === 'verify' };
}

async function credentials(role: DbRole): Promise<{ user: string; password: string }> {
  if (role === 'admin') {
    const s = await getSecretJson(required('DB_SECRET_ARN'));
    return { user: s.username, password: s.password };
  }
  const s = await getSecretJson(required('APP_SECRET_ARN'));
  return { user: s.DB_APP_USER, password: s.DB_APP_PASSWORD };
}

/**
 * One small pool per Lambda container, reused across invocations.
 * max=2 keeps total RDS connections bounded when Lambda scales out.
 */
export async function getPool(role: DbRole = 'app'): Promise<Pool> {
  const existing = pools.get(role);
  if (existing) return existing;

  const { user, password } = await credentials(role);
  const pool = new Pool({
    host: required('DB_HOST'),
    port: Number(process.env.DB_PORT ?? 5432),
    database: required('DB_NAME'),
    user,
    password,
    ssl: sslConfig(),
    max: Number(process.env.DB_POOL_MAX ?? 2),
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 5_000,
  });

  pool.on('error', (err) => {
    log('error', 'postgres pool error - recreating pool', { error: err.message });
    pools.delete(role);
    clearSecretCache(); // password may have been rotated
  });

  pools.set(role, pool);
  return pool;
}
