import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const callPrivateServer = vi.fn();
const publish = vi.fn();

vi.mock('../src/lib/db', () => ({ getPool: async () => ({ query }) }));
vi.mock('../src/lib/privateServer', () => ({
  callPrivateServer: (...args: unknown[]) => callPrivateServer(...args),
  PrivateServerError: class PrivateServerError extends Error {},
}));
vi.mock('../src/lib/pubsub', () => ({ publish: (...args: unknown[]) => publish(...args) }));

const { handler } = await import('../src/handlers/graphql');
const { clampLimit } = await import('../src/graphql/resolvers');

function event(body: unknown): APIGatewayProxyEventV2 {
  return {
    body: typeof body === 'string' ? body : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: { requestId: 'test' },
  } as unknown as APIGatewayProxyEventV2;
}

const parse = (res: Awaited<ReturnType<typeof handler>>) => JSON.parse(res.body as string);

beforeEach(() => {
  query.mockReset();
  callPrivateServer.mockReset();
  publish.mockReset();
});

describe('graphql handler', () => {
  it('reads items directly from RDS', async () => {
    query.mockResolvedValue({
      rows: [{ id: 'a', name: 'Pen', description: null, created_at: new Date('2026-01-01T00:00:00Z') }],
    });
    const res = await handler(event({ query: '{ items(limit: 5) { id name createdAt } }' }));
    expect(res.statusCode).toBe(200);
    expect(parse(res).data.items).toEqual([{ id: 'a', name: 'Pen', createdAt: '2026-01-01T00:00:00.000Z' }]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM items'), [5]);
  });

  it('forwards mutations to the private Fargate server and publishes the event', async () => {
    const item = { id: 'b', name: 'Cup', description: 'blue', createdAt: '2026-01-01T00:00:00.000Z' };
    callPrivateServer.mockResolvedValue({ createItem: item });
    const res = await handler(event({ query: 'mutation { createItem(name: "Cup", description: "blue") { id name } }' }));
    expect(parse(res).data.createItem).toEqual({ id: 'b', name: 'Cup' });
    expect(callPrivateServer).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('itemCreated', item);
  });

  it('masks internal errors', async () => {
    query.mockRejectedValue(new Error('password authentication failed for user app_user'));
    const body = parse(await handler(event({ query: '{ items { id } }' })));
    expect(body.errors[0].message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('app_user');
  });

  it('shows user input errors', async () => {
    const body = parse(await handler(event({ query: '{ item(id: "not-a-uuid") { id } }' })));
    expect(body.errors[0].message).toBe('id must be a UUID');
  });

  it('rejects bad requests', async () => {
    expect((await handler(event('not json'))).statusCode).toBe(400);
    expect((await handler(event({}))).statusCode).toBe(400);
    expect((await handler(event({ query: '{ doesNotExist }' }))).statusCode).toBe(400);
    expect((await handler(event({ query: 'subscription { itemDeleted }' }))).statusCode).toBe(400);
  });
});

describe('clampLimit', () => {
  it('keeps limits within 1..100', () => {
    expect(clampLimit(undefined)).toBe(20);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(1000)).toBe(100);
  });
});
