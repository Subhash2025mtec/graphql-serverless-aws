import { hostname } from 'node:os';
import { createGraphQLError, createSchema } from 'graphql-yoga';
import { query } from './db';
import { log } from './log';

export const typeDefs = /* GraphQL */ `
  type Item {
    id: ID!
    name: String!
    description: String
    createdAt: String!
  }

  type Stats {
    totalItems: Int!
    servedBy: String!
  }

  type Query {
    items(limit: Int = 20): [Item!]!
    stats: Stats!
  }

  type Mutation {
    createItem(name: String!, description: String): Item!
    deleteItem(id: ID!): Boolean!
  }
`;

type ItemRow = {
  id: string;
  name: string;
  description: string | null;
  created_at: Date;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function badInput(message: string) {
  // createGraphQLError uses the same graphql instance as yoga, so yoga shows it to clients unmasked.
  return createGraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

export function validateItemInput(name: string, description?: string | null) {
  const cleanName = (name ?? '').trim();
  const cleanDescription = description?.trim() || null;
  if (!cleanName) throw badInput('name must not be empty');
  if (cleanName.length > 200) throw badInput('name must be at most 200 characters');
  if (cleanDescription && cleanDescription.length > 2000) throw badInput('description must be at most 2000 characters');
  return { name: cleanName, description: cleanDescription };
}

function isUserError(err: unknown): boolean {
  return (err as { extensions?: { code?: string } })?.extensions?.code === 'BAD_USER_INPUT';
}

/**
 * Error boundary for every resolver: user-input errors pass through, anything else
 * (DB failures, bugs) is logged with full detail and returned to the caller as a
 * generic message, so hostnames, SQL or stack traces never leak.
 */
function safe<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (isUserError(err)) throw err;
      log('error', 'resolver failed', { resolver: name, error: (err as Error)?.message });
      throw createGraphQLError('Internal server error', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
    }
  };
}

const toItem = (r: ItemRow) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  createdAt: new Date(r.created_at).toISOString(),
});

export const resolvers = {
  Query: {
    items: safe('items', async (_: unknown, { limit }: { limit?: number }) => {
      const n = Math.min(Math.max(Math.trunc(limit ?? 20), 1), 100);
      const { rows } = await query<ItemRow>(
        'SELECT id, name, description, created_at FROM items ORDER BY created_at DESC LIMIT $1',
        [n],
      );
      return rows.map(toItem);
    }),
    stats: safe('stats', async () => {
      const { rows } = await query<{ count: string }>('SELECT count(*)::text AS count FROM items');
      return { totalItems: Number(rows[0]?.count ?? 0), servedBy: hostname() };
    }),
  },
  Mutation: {
    createItem: safe('createItem', async (_: unknown, args: { name: string; description?: string | null }) => {
      const { name, description } = validateItemInput(args.name, args.description);
      const { rows } = await query<ItemRow>(
        'INSERT INTO items (name, description) VALUES ($1, $2) RETURNING id, name, description, created_at',
        [name, description],
      );
      return toItem(rows[0]);
    }),
    deleteItem: safe('deleteItem', async (_: unknown, { id }: { id: string }) => {
      if (!UUID_RE.test(id)) throw badInput('id must be a UUID');
      const { rowCount } = await query('DELETE FROM items WHERE id = $1', [id]);
      return (rowCount ?? 0) > 0;
    }),
  },
};

export const schema = createSchema({ typeDefs, resolvers });
