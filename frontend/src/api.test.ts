import { describe, expect, it } from 'vitest';
import { unwrap } from './api';

describe('unwrap', () => {
  it('returns data on success', () => {
    expect(unwrap(200, { data: { ok: true } })).toEqual({ ok: true });
  });

  it('throws GraphQL error messages', () => {
    expect(() => unwrap(200, { errors: [{ message: 'name is required' }] })).toThrow('name is required');
  });

  it('throws on HTTP errors without data', () => {
    expect(() => unwrap(502, {})).toThrow('HTTP 502');
  });
});
