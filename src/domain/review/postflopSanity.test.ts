/**
 * Thousands of postflop spots through the desktop app's own solving code and native solvers, asking
 * of every hand at every decision what no correct answer can do. The solvers' answers are saved under
 * `data/saved-spots`, so a changed rule is checked again without solving (`npm run check:spots`).
 * With `SOLVE_SERVER` (the `solve_server` example) and `SOLVE_MODEL` set, whatever is missing or
 * came from an older solver is solved and saved. `FAULTS_OUT` is where faults are written.
 */
import { describe, expect, it, vi } from 'vitest';
import { evaluateSevenScore } from '../../../engine/evaluator';
import { clearFaults, keepFault, savedSolver, settings } from '../../../tools/solve-bridge.mjs';
import {
  buildPreflopRangesAtFlop,
  getSharedSolverClient,
  HOLDEM_COMBOS,
  HOLDEM_DECK,
  RARE_LINE_SHARE,
  solveExactStreet,
  solveFlopBaseline,
  streetSolveFromFlop,
  type ComboRange,
  type StreetSolve,
} from '../../engine-api';

const server = vi.hoisted(() => ({
  call: null as null | ((command: string, args?: unknown) => Promise<unknown>),
}));

vi.mock('../desktop/desktopBridge', async (original) => ({
  ...(await original<object>()),
  isTauriDesktop: () => true,
  tauriInvoke: (command: string, args?: unknown) => server.call!(command, args),
  readNativeSolveProgress: async () => null,
}));

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CARDS_OF = new Map(HOLDEM_COMBOS.map((c) => [c.id, c.cards] as const));
const SEATS = {
  6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  8: ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
} as const;

interface Spot {
  readonly name: string;
  readonly potBb: number;
  readonly stackBb: number;
  readonly board: string[];
  readonly ranges: [ComboRange, ComboRange];
}

/** A heads-up pot as Review would build it: an open, sometimes a 3-bet, and a call. */
function dealSpot(random: () => number): Spot | null {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const seatCount = pick([6, 8] as const);
  const seats = SEATS[seatCount];
  const stack = pick([15, 25, 40, 100, 100, 200]);
  const openerAt = Math.floor(random() * (seats.length - 1));
  const callerAt = openerAt + 1 + Math.floor(random() * (seats.length - 1 - openerAt));
  const opener = seats[openerAt]!;
  const caller = seats[callerAt]!;
  const threeBet = random() < 0.25 && stack >= 25;
  const open = 2.5;
  const reraise = Math.min(stack / 3, pick([8, 10]));
  const actions = seats.map((positionLabel, i) => {
    if (i === openerAt) return { positionLabel, type: 'raise' as const, amountToMilliBb: open * 1000 };
    if (i === callerAt) {
      return threeBet
        ? { positionLabel, type: 'raise' as const, amountToMilliBb: Math.round(reraise * 1000) }
        : { positionLabel, type: 'call' as const };
    }
    return { positionLabel, type: 'fold' as const };
  });
  const all = threeBet ? [...actions, { positionLabel: opener, type: 'call' as const }] : actions;
  const deck = [...HOLDEM_DECK];
  const draw = () => deck.splice(Math.floor(random() * deck.length), 1)[0]!;
  const board = [draw(), draw(), draw()];
  const heroCards: [string, string] = [draw(), draw()];
  const ranges = buildPreflopRangesAtFlop({
    actions: all,
    seatCount,
    stackBb: stack,
    heroPositionLabel: opener,
    heroCards,
    board,
    format: 'cash_norake',
  });
  if (ranges.status !== 'ready') return null;
  const invested = threeBet ? reraise : open;
  const dead = (opener === 'SB' || caller === 'SB' ? 0 : 0.5) + (opener === 'BB' || caller === 'BB' ? 0 : 1);
  return {
    name: `${seatCount}-max ${stack}bb ${opener} v ${caller}${threeBet ? ' 3-bet' : ''}`,
    potBb: Math.round((invested * 2 + dead) * 10) / 10,
    stackBb: Math.round((stack - invested) * 10) / 10,
    board,
    ranges: [ranges.oopRange, ranges.ipRange],
  };
}

interface Fault {
  readonly rule: string;
  /** Whether the app shows this answer as a normal one, without the note about rarely played lines. */
  readonly reached: boolean;
  /** How often both players take the line. */
  readonly share?: number;
  readonly size: number;
  readonly street: string;
  readonly spot: string;
  readonly board: string;
  readonly trust?: string;
  readonly hand: string;
  readonly line: string;
  readonly detail: string;
}

/** Found and written down in `docs/BUG_INBOX.md`: counted, not failed, so that new ones stand out. */
const KNOWN = new Set<string>([]);

/** The solver's own values are estimates: how often its mix disagrees with them is counted, not failed. */
const COUNTED_ONLY = 'plays against its own values';

describe.skipIf(!settings.enabled)('random postflop spots through the native solvers', () => {
  it(
    'gives no answer that no correct strategy could give',
    async () => {
      const solver = savedSolver();
      server.call = (command, args) => solver.call(command, args);
      const faults: Fault[] = [];
      const checked = { spots: 0, streets: 0, decisions: 0, hands: 0, failed: 0 };
      clearFaults();

      // Each spot has its own dice, one set for what is solved and one for what is sampled, so that a
      // changed rule never changes which questions the solvers are asked.
      const set = settings.seeds.flatMap((seed) => {
        const deal = seeded(seed);
        const spots: { spot: Spot; seed: number }[] = [];
        while (spots.length < settings.spots) {
          const spot = dealSpot(deal);
          if (spot) spots.push({ spot, seed: seed * 1000 + spots.length });
        }
        return spots;
      });
      for (const [n, { spot, seed }] of set.entries()) {
        if (n % settings.shards !== settings.shard) continue;
        const path = seeded(seed);
        const sample = seeded(seed + 500_000);
        checked.spots++;
        let { potBb, stackBb } = spot;
        const board = [...spot.board];
        let ranges = spot.ranges;
        try {
          for (const street of ['flop', 'turn', 'river'] as const) {
            const [oopRange, ipRange] = ranges;
            const solve: StreetSolve =
              street === 'flop'
                ? streetSolveFromFlop(
                    await solveFlopBaseline({ board: board as [string, string, string], potBb, effectiveStackBb: stackBb, oopRange, ipRange }),
                  )
                : await solveExactStreet(getSharedSolverClient(), {
                    street,
                    board,
                    potBb,
                    effectiveStackBb: stackBb,
                    oopRange,
                    ipRange,
                    spotId: `sanity-${n}-${street}`,
                  });
            checked.streets++;
            const where = { street, spot: `#${n} ${spot.name} pot ${potBb} stack ${stackBb}`, board: board.join(''), trust: solve.neuralStats?.trust ?? '' };
            const next = await checkStreet(solve, ranges, board, potBb, { path, sample }, checked, (fault) => {
              const full = { ...fault, ...where };
              faults.push(full);
              keepFault(full);
            });
            if (!next || street === 'river') break;
            potBb = Math.round((potBb + 2 * next.invest) * 10) / 10;
            stackBb = Math.round((stackBb - next.invest) * 10) / 10;
            if (stackBb < 1) break;
            ranges = next.ranges;
            let card = '';
            do card = HOLDEM_DECK[Math.floor(path() * HOLDEM_DECK.length)]!;
            while (board.includes(card));
            board.push(card);
            ranges = [dropCard(ranges[0], card), dropCard(ranges[1], card)];
          }
        } catch (error) {
          checked.failed++;
          const detail = error instanceof Error ? error.message : String(error);
          const full: Fault = { rule: 'solve failed', reached: true, size: 1, street: '', spot: `#${n} ${spot.name} pot ${potBb} stack ${stackBb}`, board: board.join(''), hand: '', line: '', detail };
          faults.push(full);
          keepFault(full);
        }
        if (checked.spots % 25 === 0) console.log(JSON.stringify(checked), 'faults', faults.length);
      }

      solver.stop();
      console.log('answers', JSON.stringify(solver.count), 'solver', solver.stamp);
      const byRule: Record<string, number> = {};
      for (const f of faults) {
        const key = `${f.street} ${f.rule}${f.reached ? '' : ' (line rarely taken)'}`;
        byRule[key] = (byRule[key] ?? 0) + 1;
      }
      console.log(JSON.stringify(checked), byRule);
      expect(solver.count.stale, 'saved answers come from an older solver: solve them again').toBe(0);
      expect(faults.filter((f) => f.reached && f.rule !== COUNTED_ONLY && !KNOWN.has(`${f.board} ${f.hand} ${f.rule}`)).length, JSON.stringify(byRule)).toBe(0);
    },
    24 * 3600_000,
  );
});

function dropCard(range: ComboRange, card: string): ComboRange {
  return Object.fromEntries(Object.entries(range).filter(([id]) => !CARDS_OF.get(id)!.includes(card)));
}

type Report = (fault: Omit<Fault, 'street' | 'spot' | 'board' | 'trust'>) => void;

interface Walk {
  readonly nodeId: number;
  readonly ranges: [ComboRange, ComboRange];
  readonly line: string;
}

function total(range: ComboRange): number {
  let sum = 0;
  for (const w of Object.values(range)) sum += w;
  return sum;
}

function totalDisjoint(range: ComboRange, hand: readonly [string, string]): number {
  let sum = 0;
  for (const [id, w] of Object.entries(range)) {
    const cards = CARDS_OF.get(id)!;
    if (cards[0] === hand[0] || cards[0] === hand[1] || cards[1] === hand[0] || cards[1] === hand[1]) continue;
    sum += w;
  }
  return sum;
}

const ALL_IDS = HOLDEM_COMBOS.map((c) => c.id);
const INDEX_OF = new Map(ALL_IDS.map((id, i) => [id, i] as const));

/** Every hand's strength on each full board, -1 where the hand uses one of its cards. Worked out once. */
function scoreTables(board: readonly string[], runouts: readonly string[][]): () => Float64Array[] {
  let tables: Float64Array[] | null = null;
  return () =>
    (tables ??= runouts.map((rest) => {
      const full = [...board, ...rest];
      return Float64Array.from(ALL_IDS, (id) => {
        const cards = CARDS_OF.get(id)!;
        return cards.some((c) => full.includes(c)) ? -1 : evaluateSevenScore([...cards, ...full]);
      });
    }));
}

/** All-in equity of a hand against the opponent's range on a flop or turn board, on the given runouts. */
function equity(id: string, opp: ComboRange, runouts: readonly string[][], tables: readonly Float64Array[]): number {
  const hand = CARDS_OF.get(id)!;
  let won = 0;
  let all = 0;
  const villains = Object.entries(opp)
    .filter(([other, w]) => w > 0 && !CARDS_OF.get(other)!.some((c) => hand.includes(c)))
    .map(([other, w]) => [INDEX_OF.get(other)!, w] as const);
  const me = INDEX_OF.get(id)!;
  for (let r = 0; r < runouts.length; r++) {
    if (runouts[r]!.some((c) => hand.includes(c))) continue;
    const scores = tables[r]!;
    const mine = scores[me]!;
    for (const [other, w] of villains) {
      const theirs = scores[other]!;
      if (theirs < 0) continue;
      won += mine > theirs ? w : mine === theirs ? w / 2 : 0;
      all += w;
    }
  }
  return all > 0 ? won / all : NaN;
}

/**
 * Checks every decision of one solved street and returns how one likely line through it ends, for the
 * next street: what each player added and the ranges that take that line.
 */
async function checkStreet(
  solve: StreetSolve,
  start: [ComboRange, ComboRange],
  board: readonly string[],
  potBb: number,
  random: { path: () => number; sample: () => number },
  checked: { decisions: number; hands: number },
  report: Report,
): Promise<{ invest: number; ranges: [ComboRange, ComboRange] } | null> {
  const river = board.length === 5;
  const score = new Map<string, number>();
  if (river) {
    for (const id of new Set([...Object.keys(start[0]), ...Object.keys(start[1])])) {
      score.set(id, evaluateSevenScore([...CARDS_OF.get(id)!, ...board]));
    }
  }
  const unseen = HOLDEM_DECK.filter((c) => !board.includes(c));
  let runouts: string[][] = [];
  if (board.length === 4) runouts = unseen.map((c) => [c]);
  if (board.length === 3) {
    runouts = Array.from({ length: 60 }, () => {
      const a = unseen[Math.floor(random.sample() * unseen.length)]!;
      let b = a;
      while (b === a) b = unseen[Math.floor(random.sample() * unseen.length)]!;
      return [a, b];
    });
  }

  const tables = scoreTables(board, runouts);

  const startTotals = [total(start[0]), total(start[1])] as const;
  const ends: { invest: number; ranges: [ComboRange, ComboRange]; weight: number }[] = [];
  const queue: Walk[] = [{ nodeId: 0, ranges: start, line: '' }];
  while (queue.length) {
    const { nodeId, ranges, line } = queue.pop()!;
    const node = solve.tree[nodeId]!;
    const chance = (total(ranges[0]) / startTotals[0]) * (total(ranges[1]) / startTotals[1]);
    if (node.terminal) {
      // A showdown with chips behind goes on to the next card.
      if (node.reason === 'showdown') ends.push({ invest: Math.max(node.invest0, node.invest1), ranges, weight: chance });
      continue;
    }
    const strategy = await solve.strategyAt(nodeId);
    if (!strategy) throw new Error(`no strategy at node ${nodeId} after "${line}"`);
    checked.decisions++;
    const actor = node.player;
    const mine = ranges[actor]!;
    const theirs = ranges[1 - actor]!;
    const actions = node.actions;
    const foldAt = actions.findIndex((a) => a.kind === 'fold');
    const callAt = actions.findIndex((a) => a.kind === 'call');
    const opponents = Object.entries(theirs).filter(([, w]) => w > 1e-6);
    const started = Object.entries(start[1 - actor]!).filter(([, w]) => w > 1e-6);
    const held = Object.entries(mine).filter(([, w]) => w > 1e-6);
    const sampled = new Set(Array.from({ length: 12 }, () => held[Math.floor(random.sample() * held.length)]?.[0]));

    for (const [id] of held) {
      const freqs = strategy.byCombo.get(id);
      const hand = CARDS_OF.get(id)!;
      const oppStart = totalDisjoint(start[1 - actor]!, hand);
      const oppNow = totalDisjoint(theirs, hand);
      const handChance = (oppStart > 0 ? oppNow / oppStart : 0) * (total(mine) / startTotals[actor]!);
      const reached = chance >= RARE_LINE_SHARE && handChance >= RARE_LINE_SHARE && mine[id]! >= 0.05 * (start[actor]![id] ?? 1);
      // On a line hardly anybody takes, who is left is rounding noise: judge against all they started with.
      const faced = (reached ? opponents : started).filter(([other]) => !CARDS_OF.get(other)!.some((c) => hand.includes(c)));
      if (faced.length === 0) continue;
      checked.hands++;
      const fault = (rule: string, size: number, detail: string) =>
        report({ rule, reached, share: Math.round(chance * 1e4) / 1e4, size: Math.round(size * 1000) / 1000, hand: hand.join(''), line, detail });
      if (!freqs || freqs.some((f) => !Number.isFinite(f) || f < -0.001)) {
        fault('no answer', 1, String(freqs));
        continue;
      }
      const sum = freqs.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1) > 0.02) fault('mix does not add up', Math.abs(sum - 1), freqs.join('/'));
      const fold = foldAt >= 0 ? freqs[foldAt]! : 0;
      const call = callAt >= 0 ? freqs[callAt]! : 0;
      const shown = actions.map((a, i) => `${a.label} ${freqs[i]!.toFixed(2)}`).join(', ');

      if (river && foldAt >= 0) {
        const s = score.get(id)!;
        const others = faced.map(([other]) => score.get(other)!);
        if (fold > 0.05 && others.every((o) => o <= s) && others.some((o) => o < s)) fault('folds the best hand', fold, shown);
        if (call > 0.05 && others.every((o) => o > s)) fault('calls with a hand that beats nothing', call, shown);
      }
      if (!river && foldAt >= 0 && sampled.has(id) && (fold > 0.05 || call > 0.05)) {
        const eq = equity(id, reached ? theirs : start[1 - actor]!, runouts, tables());
        if (fold > 0.05 && eq >= 0.9) fault('folds with 90% equity', fold, `${shown}; equity ${eq.toFixed(3)}`);
        if (board.length === 4 && call > 0.05 && eq === 0) fault('calls drawing dead', call, shown);
      }
      // What it plays against what its own numbers say: a real share on an action worth clearly less.
      const evs = strategy.evsByCombo?.get(id);
      if (evs && evs.every((v) => v !== undefined && Number.isFinite(v))) {
        const best = Math.max(...(evs as number[]));
        const lost = actions.reduce((acc, _, i) => acc + freqs[i]! * (best - evs[i]!), 0);
        const pot = potBb + node.invest0 + node.invest1;
        if (lost > 0.15 * pot) {
          fault(COUNTED_ONLY, lost / pot, `${shown}; values ${evs.map((v) => v!.toFixed(2)).join('/')}; pot ${pot.toFixed(1)}`);
        }
      }
    }

    actions.forEach((action, i) => {
      const next: ComboRange = {};
      for (const [id, w] of Object.entries(mine)) {
        const kept = w * (strategy.byCombo.get(id)?.[i] ?? 0);
        if (kept > 1e-6) (next as Record<string, number>)[id] = kept;
      }
      if (Object.keys(next).length === 0) return;
      queue.push({
        nodeId: action.nextNodeId,
        ranges: actor === 0 ? [next, theirs] : [theirs, next],
        line: line ? `${line} / ${action.label}` : action.label,
      });
    });
  }

  let roll = random.path() * ends.reduce((a, e) => a + e.weight, 0);
  return ends.find((e) => (roll -= e.weight) <= 0) ?? null;
}
