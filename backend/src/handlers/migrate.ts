import type { PoolClient } from 'pg';
import { migrations } from '../db/migrations';
import { log, required } from '../lib/config';
import { getPool } from '../lib/db';
import { getSecretJson } from '../lib/secrets';

/**
 * Invoked by CI/CD after each backend deploy (RDS is private, so CI cannot reach it directly).
 * 1. Applies pending schema migrations as the RDS master user.
 * 2. Ensures the least-privilege runtime role (DML only) exists with the password from Secrets Manager.
 */
export async function handler() {
  const pool = await getPool('admin');
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    integer PRIMARY KEY,
        name       text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

    const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const ran: number[] = [];

    for (const m of migrations) {
      if (applied.has(m.version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
        await client.query('COMMIT');
        ran.push(m.version);
        log('info', 'migration applied', { version: m.version, name: m.name });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    const app = await getSecretJson(required('APP_SECRET_ARN'));
    await ensureAppRole(client, app.DB_APP_USER, app.DB_APP_PASSWORD);

    return { ok: true, applied: ran, total: migrations.length };
  } finally {
    client.release();
  }
}

async function ensureAppRole(client: PoolClient, user: string, password: string) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(user)) throw new Error('Invalid application DB user name');
  if (!password) throw new Error('Application DB password is empty');

  const role = client.escapeIdentifier(user);
  const pw = client.escapeLiteral(password);
  const db = client.escapeIdentifier(required('DB_NAME'));

  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
  await client.query(`${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} WITH LOGIN PASSWORD ${pw}`);
  await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${role}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await client.query(`REVOKE ALL ON schema_migrations FROM ${role}`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`);
  log('info', 'application role ensured', { role: user });
}
