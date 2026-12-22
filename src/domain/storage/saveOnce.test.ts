import { describe, expect, it } from 'vitest';
import { createSaveOnce } from './saveOnce';

describe('createSaveOnce', () => {
  it('writes once for the same content pressed many times, and again when it changes or is gone', async () => {
    const written: string[] = [];
    let exists = true;
    const save = createSaveOnce<number>();
    const press = (key: string) =>
      save(key, async () => written.push(key), async () => exists);
    const results = await Promise.all(Array.from({ length: 8 }, () => press('a')));
    expect(written).toEqual(['a']);
    expect(new Set(results).size).toBe(1);
    await press('b');
    expect(written).toEqual(['a', 'b']);
    exists = false;
    await press('b');
    expect(written).toEqual(['a', 'b', 'b']);
  });
});
