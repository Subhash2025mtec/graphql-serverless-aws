import { getPool } from '../lib/db';
import { callPrivateServer } from '../lib/privateServer';
import { publish } from '../lib/pubsub';

/** Errors whose message is safe to show to API clients. Everything else is masked. */
export class UserInputError extends Error {}

export interface Item {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

type ItemRow = {
  id: string;
  name: string;
  description: string | null;
  created_at: Date | string;
};

const ITEM_FIELDS = 'id name description createdAt';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rowToItem(row: ItemRow): Item {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function clampLimit(limit: number | undefined | null): number {
  if (limit == null || Number.isNaN(limit)) return 20;
  return Math.min(Math.max(Math.trunc(limit), 1), 100);
}

function settle(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'ok',
    (err: Error) => `error: ${err.message}`,
  );
}

export const rootValue = {
  health: async () => {
    const [database, graphqlServer] = await Promise.all([
      settle(getPool().then((pool) => pool.query('SELECT 1'))),
      settle(callPrivateServer('{ __typename }')),
    ]);
    return {
      // ROLLBACK DEMO: simulated faulty release - health always reports "degraded".
      // The post-deploy smoke test must catch this and roll the Lambda stack back.
      status: database === 'ok' && graphqlServer === 'ok' ? 'degraded' : 'degraded',
      lambda: process.env.AWS_LAMBDA_FUNCTION_NAME ?? 'local',
      region: process.env.AWS_REGION ?? 'local',
      database,
      graphqlServer,
    };
  },

  // ---- Queries served directly from RDS by Lambda ----
  items: async ({ limit }: { limit?: number }) => {
    const pool = await getPool();
    const { rows } = await pool.query<ItemRow>(
      'SELECT id, name, description, created_at FROM items ORDER BY created_at DESC LIMIT $1',
      [clampLimit(limit)],
    );
    return rows.map(rowToItem);
  },

  item: async ({ id }: { id: string }) => {
    if (!UUID_RE.test(id)) throw new UserInputError('id must be a UUID');
    const pool = await getPool();
    const { rows } = await pool.query<ItemRow>(
      'SELECT id, name, description, created_at FROM items WHERE id = $1',
      [id],
    );
    return rows[0] ? rowToItem(rows[0]) : null;
  },

  // ---- Delegated to the private GraphQL server on ECS Fargate ----
  stats: async () => {
    const data = await callPrivateServer<{ stats: { totalItems: number; servedBy: string } }>(
      '{ stats { totalItems servedBy } }',
    );
    return data.stats;
  },

  createItem: async ({ name, description }: { name: string; description?: string | null }) => {
    if (!name?.trim()) throw new UserInputError('name is required');
    const data = await callPrivateServer<{ createItem: Item }>(
      `mutation Create($name: String!, $description: String) {
        createItem(name: $name, description: $description) { ${ITEM_FIELDS} }
      }`,
      { name, description: description ?? null },
    );
    await publish('itemCreated', data.createItem);
    return data.createItem;
  },

  deleteItem: async ({ id }: { id: string }) => {
    if (!UUID_RE.test(id)) throw new UserInputError('id must be a UUID');
    const data = await callPrivateServer<{ deleteItem: boolean }>(
      'mutation Delete($id: ID!) { deleteItem(id: $id) }',
      { id },
    );
    if (data.deleteItem) await publish('itemDeleted', id);
    return data.deleteItem;
  },
};
