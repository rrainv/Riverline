/**
 * Lightweight O(1) Map-backed LRU cache for cross-room Equity, Runout, and Solver results.
 */
export interface LruCache<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): void;
  has(key: K): boolean;
  clear(): void;
  readonly size: number;
  readonly hits: number;
  readonly misses: number;
}

export function createLruCache<K, V>(maxEntries = 64): LruCache<K, V> {
  const map = new Map<K, V>();
  let hits = 0;
  let misses = 0;

  return {
    get(key: K): V | undefined {
      const val = map.get(key);
      if (val === undefined) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      // Refresh recency
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key: K, value: V): void {
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) {
          map.delete(oldest);
        }
      }
      map.set(key, value);
    },
    has(key: K): boolean {
      return map.has(key);
    },
    clear(): void {
      map.clear();
      hits = 0;
      misses = 0;
    },
    get size(): number {
      return map.size;
    },
    get hits(): number {
      return hits;
    },
    get misses(): number {
      return misses;
    },
  };
}
