import { createYoga } from 'graphql-yoga';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('../src/db', () => ({ query: (...args: unknown[]) => query(...args), closePool: vi.fn() }));

const { schema, resolvers, validateItemInput } = await import('../src/schema');
const yoga = createYoga({ schema, maskedErrors: { isDev: false } });

async function run(source: string, variables?: Record<string, unknown>) {
  const res = await yoga.fetch('http://test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: source, variables }),
  });
  return res.json();
}

beforeEach(() => query.mockReset());

describe('validateItemInput', () => {
  it('trims and normalises values', () => {
    expect(validateItemInput('  Laptop ', '  ')).toEqual({ name: 'Laptop', description: null });
  });
  it('rejects empty or oversized names', () => {
    expect(() => validateItemInput('   ')).toThrow('name must not be empty');
    expect(() => validateItemInput('x'.repeat(201))).toThrow('at most 200');
  });
});

describe('private GraphQL server', () => {
  it('creates an item with a parameterised INSERT', async () => {
    query.mockResolvedValue({
      rows: [{ id: '0b1c', name: 'Desk', description: null, created_at: new Date('2026-01-01T00:00:00Z') }],
    });
    const body = await run('mutation($n: String!) { createItem(name: $n) { id name createdAt } }', { n: ' Desk ' });
    expect(body.data.createItem).toEqual({ id: '0b1c', name: 'Desk', createdAt: '2026-01-01T00:00:00.000Z' });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO items'), ['Desk', null]);
  });

  it('returns stats with the serving host', async () => {
    query.mockResolvedValue({ rows: [{ count: '3' }] });
    const body = await run('{ stats { totalItems servedBy } }');
    expect(body.data.stats.totalItems).toBe(3);
    expect(typeof body.data.stats.servedBy).toBe('string');
  });

  it('masks database errors', async () => {
    query.mockImplementation(() => {
      throw new Error('connection refused 10.0.0.1');
    });
    const err = await resolvers.Query.items(undefined, {}).catch((e: unknown) => e);
    expect((err as Error).message).toBe('Internal server error');
    expect(JSON.stringify(err)).not.toContain('10.0.0.1');
  });

  it('diagnostic: yoga response for a failing resolver', async () => {
    query.mockImplementation(() => {
      throw new Error('db down');
    });
    try {
      const body = await run('{ items { id } }');
      console.log('YOGA-DIAG body', JSON.stringify(body));
    } catch (e) {
      console.log('YOGA-DIAG threw', (e as Error)?.constructor?.name, (e as Error)?.message, (e as Error)?.stack);
    }
  });

  it('rejects invalid ids without touching the database', async () => {
    const body = await run('mutation { deleteItem(id: "abc") }');
    expect(body.errors[0].message).toBe('id must be a UUID');
    expect(query).not.toHaveBeenCalled();
  });
});
