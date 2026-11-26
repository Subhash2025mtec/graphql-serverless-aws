import { graphql } from 'graphql';
import { describe, expect, it } from 'vitest';
import { schema } from '../src/graphql/schema';
import { parseSubscription } from '../src/lib/subscriptions';
import { isOriginAllowed } from '../src/handlers/wsConnect';

describe('parseSubscription', () => {
  it('accepts a valid subscription and returns its topic', () => {
    const res = parseSubscription('subscription { itemCreated { id name } }');
    expect(res).toMatchObject({ topic: 'itemCreated' });
  });

  it('rejects queries and mutations', () => {
    expect(parseSubscription('{ items { id } }')).toHaveProperty('error');
    expect(parseSubscription('mutation { deleteItem(id: "x") }')).toHaveProperty('error');
  });

  it('rejects invalid documents and fields', () => {
    expect(parseSubscription('subscription { nope }')).toHaveProperty('error');
    expect(parseSubscription('not graphql')).toHaveProperty('error');
    expect(parseSubscription(42)).toHaveProperty('error');
  });
});

describe('subscription payload shaping', () => {
  it('returns only the fields the subscriber selected', async () => {
    const item = { id: '1', name: 'Book', description: 'secret', createdAt: '2026-01-01T00:00:00.000Z' };
    const result = await graphql({
      schema,
      source: 'subscription { itemCreated { id name } }',
      rootValue: { itemCreated: item },
    });
    expect(result).toEqual({ data: { itemCreated: { id: '1', name: 'Book' } } });
  });
});

describe('websocket origin check', () => {
  const allowed = 'https://d123.cloudfront.net,http://localhost:5173';
  it('allows the frontend origin and non-browser clients', () => {
    expect(isOriginAllowed('https://d123.cloudfront.net', allowed)).toBe(true);
    expect(isOriginAllowed(undefined, allowed)).toBe(true);
  });
  it('rejects foreign origins', () => {
    expect(isOriginAllowed('https://evil.example', allowed)).toBe(false);
  });
});
