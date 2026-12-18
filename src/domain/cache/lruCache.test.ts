import { describe, expect, it } from 'vitest';
import { createLruCache } from './lruCache';

describe('createLruCache', () => {
  it('evicts the least-recently-used entry and refreshes recency on get()', () => {
    const cache = createLruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // 'a' becomes MRU, 'b' is LRU
    cache.set('c', 3); // evicts 'b'
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.hits).toBe(3);
    expect(cache.misses).toBe(0);
  });
});
