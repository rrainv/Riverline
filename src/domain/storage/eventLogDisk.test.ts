import { afterEach, expect, it, vi } from 'vitest';
import type { StudyEvent } from './types';

const event = (id: string, seq: number): StudyEvent =>
  ({
    id,
    seq,
    ts: '2026-12-24T00:00:00.000Z',
    domain: 'savedObjects',
    objectId: `matchup-${id}`,
    type: 'saved_matchup.archived',
    payload: {},
  }) as unknown as StudyEvent;

/** The smallest IndexedDB that can lose a read and run out of space. */
function fakeDisk(stored: StudyEvent[]) {
  const faults = { read: false, full: false };
  const later = (fn: () => void) => void Promise.resolve().then(fn);
  const db = {
    transaction() {
      const tx: Record<string, unknown> = { error: null };
      tx.objectStore = () => ({
        getAll() {
          const req: Record<string, unknown> = { result: [...stored], error: null };
          const fail = faults.read;
          later(() => (req[fail ? 'onerror' : 'onsuccess'] as () => void)());
          return req;
        },
        put(e: StudyEvent) {
          if (!faults.full) stored.push(e);
          later(() => (tx[faults.full ? 'onabort' : 'oncomplete'] as (() => void) | undefined)?.());
        },
      });
      return tx;
    },
  };
  return {
    faults,
    indexedDB: {
      open() {
        const req: Record<string, unknown> = { result: db };
        later(() => (req.onsuccess as () => void)());
        return req;
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('asks the disk again after a failed read, and keeps what a full disk refused', async () => {
  const disk = fakeDisk([event('a', 1)]);
  vi.stubGlobal('indexedDB', disk.indexedDB);
  vi.resetModules();
  const { createIndexedDbStudyBackend, getStudyStorageHealth } = await import('./eventLog');
  const backend = createIndexedDbStudyBackend();

  disk.faults.read = true;
  expect(await backend.readAllEvents()).toEqual([]);
  expect(getStudyStorageHealth()).toBe('degraded');
  disk.faults.read = false;
  expect((await backend.readAllEvents()).map((e) => e.id)).toEqual(['a']);

  disk.faults.full = true;
  await backend.appendEvent(event('b', 2));
  expect((await createIndexedDbStudyBackend().readAllEvents()).map((e) => e.id)).toEqual(['a', 'b']);
});
