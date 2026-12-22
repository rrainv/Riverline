import type { StreetNodeStrategy, StreetSolve } from '../../engine-api';

/**
 * Keeps solved streets so a hand is solved once however many of its decisions are checked.
 * A solver only holds its latest solve, so each entry is a copy of every node's strategy, and
 * solves run one at a time to keep one from replacing another before it has been copied.
 */
const caches = new WeakMap<object, Map<string, Promise<StreetSolve>>>();
let queue: Promise<unknown> = Promise.resolve();

/** A few hands' worth of streets; a flop entry is a few hundred kilobytes. */
const KEPT_STREETS = 9;

async function copyOfSolve(solve: StreetSolve): Promise<StreetSolve> {
  const byNode = new Map<number, StreetNodeStrategy>();
  for (let id = 0; id < solve.tree.length; id += 1) {
    const node = solve.tree[id];
    if (!node || node.terminal) continue;
    const strategy = await solve.strategyAt(id);
    // Missing means another solve replaced this one while it was being read.
    if (!strategy) throw new Error('Solve cancelled');
    byNode.set(id, strategy);
  }
  return {
    street: solve.street,
    tree: solve.tree,
    ...(solve.neuralStats ? { neuralStats: solve.neuralStats } : {}),
    strategyAt: async (nodeId) => byNode.get(nodeId) ?? null,
  };
}

/** `owner` is the solver that would do the work; `key` describes everything it would be given. */
export function cachedStreetSolve(
  owner: object,
  key: string,
  solve: () => Promise<StreetSolve>,
): Promise<StreetSolve> {
  const cache = caches.get(owner) ?? new Map<string, Promise<StreetSolve>>();
  caches.set(owner, cache);
  const known = cache.get(key);
  if (known) {
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const job = queue.then(async () => copyOfSolve(await solve()));
  queue = job.catch(() => {});
  cache.set(key, job);
  job.catch(() => cache.delete(key));
  if (cache.size > KEPT_STREETS) cache.delete(cache.keys().next().value!);
  return job;
}
