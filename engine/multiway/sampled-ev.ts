import { encodeCard, evaluateSevenCodesUnchecked } from '../evaluator';
import { classesForLine, effectiveContinueShare, type OpponentProfile, type PreflopLine } from './opponents';
import { ALL_COMBOS, mulberry32, potShare, RunningStat, type ComboCodes, type PotEntry } from './sampling';

export interface MultiwayOpponent {
  readonly id: string;
  readonly profile: OpponentProfile;
  /** Known hole cards (a revealed hand). Without them the hand is drawn from the profile's range. */
  readonly cards?: readonly [string, string];
  /** Chips behind at the start of this street, in bb. Unlimited when absent; 0 for a player already all-in. */
  readonly stackBb?: number;
  /** What they did before the flop; narrows their range. */
  readonly preflopLine?: PreflopLine;
  /** Has already matched the bet hero faces, so cannot fold to it. */
  readonly hasCalled?: boolean;
}

export type MultiwayFacing = { readonly kind: 'none' } | { readonly kind: 'bet'; readonly betBb: number; readonly bettorId: string };

export interface MultiwayDecisionInput {
  readonly heroCards: readonly [string, string];
  /** Three to five community cards. */
  readonly board: readonly string[];
  /** Pot before any bet being faced, in bb. */
  readonly potBb: number;
  /** Hero's chips behind, in bb. Unlimited when absent. */
  readonly heroStackBb?: number;
  readonly opponents: readonly MultiwayOpponent[];
  readonly facing: MultiwayFacing;
  /** Bet sizes in bb to evaluate when nothing is faced. Defaults to a third, two thirds and the whole pot. */
  readonly betSizesBb?: readonly number[];
  readonly samples?: number;
  readonly seed?: number;
}

export interface MultiwayOptionEv {
  readonly action: 'fold' | 'check' | 'call' | 'bet';
  readonly amountBb: number | null;
  /** Expected chips won from here on, in bb (fold is 0). */
  readonly evBb: number;
  readonly standardErrorBb: number;
  /** Share of samples in which every opponent folded to the bet (bets only). */
  readonly everyoneFoldsPct?: number;
  /** Share of samples in which the bet is raised (bets only). */
  readonly raisedPct?: number;
  /** Whether the value assumes you call or fold when raised (bets only). */
  readonly againstRaise?: 'call' | 'fold';
}

export interface MultiwayDecisionResult {
  readonly tier: 'estimated';
  readonly street: 'flop' | 'turn' | 'river';
  readonly options: readonly MultiwayOptionEv[];
  readonly bestIndex: number;
  readonly samples: number;
  readonly seed: number;
  /** What the numbers assume, in structured form so the screen can state each assumption. */
  readonly assumptions: {
    /** Opponents can raise your bet; you then call or fold. Your own raises are not priced. */
    readonly ownRaisesNotPriced: true;
    readonly checkedDownAfterThisStreet: true;
    readonly opponents: readonly { readonly id: string; readonly profile: OpponentProfile; readonly cardsKnown: boolean }[];
  };
}

const DEFAULT_SAMPLES = 20_000;
const STRENGTH_SCENARIOS = 96;

function score(hole0: number, hole1: number, board: readonly number[]): number {
  return evaluateSevenCodesUnchecked(hole0, hole1, board[0]!, board[1]!, board[2]!, board[3]!, board[4]!);
}

interface OpponentRange {
  readonly opponent: MultiwayOpponent;
  /** Combos in the range, strongest first on this board. */
  readonly combos: readonly ComboCodes[];
  /** Strength percentile of each combo within the range, 0 for the strongest. */
  readonly percentile: readonly number[];
  /** Combos that could bet when checked to, with their index in `combos`. */
  readonly bettingPool: readonly number[];
  readonly bluffPool: readonly number[];
}

/**
 * Ranks an opponent's combos on the current board by equity against a random hand, using one shared
 * set of scenarios (a random opponent hand and runout) so the order is stable.
 */
function buildOpponentRange(
  opponent: MultiwayOpponent,
  board: readonly number[],
  blocked: ReadonlySet<number>,
  rand: () => number,
): OpponentRange {
  const wanted = new Set(classesForLine(opponent.profile, opponent.preflopLine));
  let pool: ComboCodes[];
  if (opponent.cards) {
    pool = [{ id: 'known', handClass: '', c0: encodeCard(opponent.cards[0]), c1: encodeCard(opponent.cards[1]) }];
  } else {
    pool = ALL_COMBOS.filter((c) => wanted.has(c.handClass) && !blocked.has(c.c0) && !blocked.has(c.c1));
  }
  const deck: number[] = [];
  for (let c = 0; c < 52; c += 1) if (!board.includes(c)) deck.push(c);
  const scenarios: { r0: number; r1: number; run: number[] }[] = [];
  for (let s = 0; s < STRENGTH_SCENARIOS; s += 1) {
    const d = deck.slice();
    for (let i = d.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [d[i], d[j]] = [d[j]!, d[i]!];
    }
    const need = 5 - board.length;
    scenarios.push({ r0: d[0]!, r1: d[1]!, run: d.slice(2, 2 + need) });
  }
  const strength = pool.map((combo) => {
    let wins = 0;
    let n = 0;
    for (const sc of scenarios) {
      if (sc.r0 === combo.c0 || sc.r0 === combo.c1 || sc.r1 === combo.c0 || sc.r1 === combo.c1) continue;
      if (sc.run.includes(combo.c0) || sc.run.includes(combo.c1)) continue;
      const full = [...board, ...sc.run];
      const mine = score(combo.c0, combo.c1, full);
      const theirs = score(sc.r0, sc.r1, full);
      wins += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
      n += 1;
    }
    return n > 0 ? wins / n : 0;
  });
  const order = pool.map((_, i) => i).sort((a, b) => strength[b]! - strength[a]! || a - b);
  const combos = order.map((i) => pool[i]!);
  const percentile = combos.map((_, rank) => (combos.length > 1 ? rank / combos.length : 0));
  const betCount = Math.max(1, Math.round(opponent.profile.betShare * combos.length));
  const bettingPool = Array.from({ length: Math.min(betCount, combos.length) }, (_, i) => i);
  const bluffStart = Math.floor(combos.length / 2);
  const bluffPool = Array.from({ length: Math.max(0, combos.length - bluffStart) }, (_, i) => bluffStart + i);
  return { opponent, combos, percentile, bettingPool, bluffPool };
}

function streetOf(boardLength: number): 'flop' | 'turn' | 'river' {
  return boardLength === 3 ? 'flop' : boardLength === 4 ? 'turn' : 'river';
}

/** A raise over a bet is made to this many times the bet. */
const RAISE_TO_TIMES_BET = 3;

interface Raised {
  /** Hero's result by calling the raise. */
  call: number;
  /** Hero's result by folding to it. */
  fold: number;
}

/**
 * What each option is worth against opponents described by profiles. Samples the opponents' hands from
 * their ranges and the unseen cards, applies each opponent's continue decision to a bet, and settles the
 * pot. An opponent can raise hero's bet with the top of their range (and a few bluffs); hero then
 * calls or folds, whichever is worth more across all such raises (never hand by hand, which would be
 * seeing their cards). No further betting after this street (the hand is checked down). Tier is
 * always `estimated`: it is only as good as the assumptions about the opponents.
 */
export function evaluateMultiwayDecision(input: MultiwayDecisionInput): MultiwayDecisionResult {
  if (input.board.length < 3 || input.board.length > 5) throw new RangeError('The board needs 3 to 5 cards.');
  if (input.opponents.length < 1 || input.opponents.length > 8) throw new RangeError('Between 1 and 8 opponents are supported.');
  if (!(input.potBb > 0)) throw new RangeError('The pot must be positive.');
  const street = streetOf(input.board.length);
  const samples = input.samples ?? DEFAULT_SAMPLES;
  const seed = input.seed ?? 0x6d756c74;
  const rand = mulberry32(seed);
  const boardCodes = input.board.map(encodeCard);
  const heroCodes: [number, number] = [encodeCard(input.heroCards[0]), encodeCard(input.heroCards[1])];
  const blocked = new Set<number>([...boardCodes, ...heroCodes]);
  for (const o of input.opponents) if (o.cards) for (const c of o.cards) blocked.add(encodeCard(c));

  const ranges = input.opponents.map((o) => buildOpponentRange(o, boardCodes, blocked, rand));
  const facing = input.facing;
  const bettorIndex = facing.kind === 'bet' ? input.opponents.findIndex((o) => o.id === facing.bettorId) : -1;
  if (facing.kind === 'bet' && bettorIndex < 0) throw new RangeError('The bettor is not among the opponents.');

  const heroStack = input.heroStackBb ?? Infinity;
  const stacks = input.opponents.map((o) => o.stackBb ?? Infinity);
  const sizes =
    facing.kind === 'none'
      ? [
          ...new Set(
            (input.betSizesBb ?? [input.potBb / 3, (2 * input.potBb) / 3, input.potBb]).map((b) =>
              Math.min(heroStack, Math.round(b * 100) / 100),
            ),
          ),
        ].filter((b) => b > 0)
      : [];
  const ev: Record<string, RunningStat> = {};
  const fold: Record<string, number> = {};
  const key = (a: string, amt: number | null) => `${a}:${amt ?? ''}`;
  const track = (a: string, amt: number | null) => {
    ev[key(a, amt)] = new RunningStat();
    fold[key(a, amt)] = 0;
  };
  if (facing.kind === 'none') {
    track('check', null);
    for (const b of sizes) track('bet', b);
  } else {
    track('fold', null);
    track('call', facing.betBb);
  }

  // Per bet size: what happened in each sample, settled after the loop once hero's answer to a raise is known.
  const betSamples = new Map<number, (number | Raised)[]>(sizes.map((b) => [b, []]));
  const heroScoreFor = (run: readonly number[]) => score(heroCodes[0], heroCodes[1], [...boardCodes, ...run]);

  for (let s = 0; s < samples; s += 1) {
    // Draw each opponent's hand; skip the sample if the draws collide too often.
    const used = new Set<number>(blocked);
    const holes: { c0: number; c1: number; rank: number }[] = [];
    let ok = true;
    for (let i = 0; i < ranges.length; i += 1) {
      const r = ranges[i]!;
      let pick = -1;
      for (let attempt = 0; attempt < 24; attempt += 1) {
        let idx: number;
        if (facing.kind === 'bet' && i === bettorIndex) {
          const bluff = rand() < r.opponent.profile.bluffFraction && r.bluffPool.length > 0;
          const poolIdx = bluff ? r.bluffPool : r.bettingPool;
          idx = poolIdx[Math.floor(rand() * poolIdx.length)]!;
        } else {
          idx = Math.floor(rand() * r.combos.length);
        }
        const c = r.combos[idx]!;
        if (r.opponent.cards || (!used.has(c.c0) && !used.has(c.c1))) {
          pick = idx;
          break;
        }
      }
      if (pick < 0) {
        ok = false;
        break;
      }
      const c = r.combos[pick]!;
      used.add(c.c0);
      used.add(c.c1);
      holes.push({ c0: c.c0, c1: c.c1, rank: r.percentile[pick]! });
    }
    if (!ok) continue;
    // Unseen cards for the rest of the board.
    const deck: number[] = [];
    for (let c = 0; c < 52; c += 1) if (!used.has(c)) deck.push(c);
    const need = 5 - boardCodes.length;
    for (let i = 0; i < need; i += 1) {
      const j = i + Math.floor(rand() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    const run = deck.slice(0, need);
    const full = [...boardCodes, ...run];
    const heroScore = heroScoreFor(run);
    const oppScores = holes.map((h) => score(h.c0, h.c1, full));

    // Hero's result when `put` chips go in on this street and `live` opponents reach showdown.
    const net = (heroPut: number, put: readonly number[], live: ReadonlySet<number>): number => {
      const entries: PotEntry[] = [{ putIn: heroPut, live: true, score: heroScore }];
      holes.forEach((_, i) => entries.push({ putIn: put[i]!, live: live.has(i), score: oppScores[i]! }));
      return potShare(entries, input.potBb, 0) - heroPut;
    };
    // An opponent who is already all-in cannot fold; the others continue with the top of their range.
    const continues = (i: number, price: number): boolean =>
      stacks[i]! <= 0 || holes[i]!.rank < effectiveContinueShare(input.opponents[i]!.profile, street, price / input.potBb);

    if (facing.kind === 'none') {
      const zeros = holes.map(() => 0);
      ev[key('check', null)]!.push(net(0, zeros, new Set(holes.map((_, i) => i))));
      for (const b of sizes) {
        const raiseTo = Math.min(heroStack, RAISE_TO_TIMES_BET * b);
        const raisers = new Set<number>();
        holes.forEach((h, i) => {
          const profile = input.opponents[i]!.profile;
          const bluffs = profile.raiseVsBetShare * profile.bluffFraction;
          const value = profile.raiseVsBetShare - bluffs;
          // A revealed hand has no rank among other hands, so no raise is assumed for it.
          const ranked = !input.opponents[i]!.cards;
          if (ranked && raiseTo > b && stacks[i]! > b && (h.rank < value || h.rank >= 1 - bluffs)) raisers.add(i);
        });
        if (raisers.size > 0) {
          // Everyone who is not raising gives up to the raise.
          const put = holes.map((_, i) => (raisers.has(i) ? Math.min(raiseTo, stacks[i]!) : 0));
          betSamples.get(b)!.push({ call: net(raiseTo, put, raisers), fold: -b });
          continue;
        }
        const callers = new Set<number>();
        const put = holes.map((_, i) => {
          const price = Math.min(b, stacks[i]!);
          if (!continues(i, price)) return 0;
          callers.add(i);
          return price;
        });
        const k = key('bet', b);
        if (callers.size === 0) fold[k] = (fold[k] ?? 0) + 1;
        betSamples.get(b)!.push(net(b, put, callers));
      }
    } else {
      ev[key('fold', null)]!.push(0);
      const bet = facing.betBb;
      const callers = new Set<number>([bettorIndex]);
      const put = holes.map((_, i) => {
        if (i === bettorIndex) return bet;
        const price = Math.min(bet, stacks[i]!);
        if (!input.opponents[i]!.hasCalled && !continues(i, price)) return 0;
        callers.add(i);
        return price;
      });
      ev[key('call', bet)]!.push(net(Math.min(bet, heroStack), put, callers));
    }
  }

  const raiseInfo = new Map<string, { raisedPct: number; againstRaise: 'call' | 'fold' }>();
  for (const [b, outcomes] of betSamples) {
    const raised = outcomes.filter((o): o is Raised => typeof o !== 'number');
    const mean = (pick: (r: Raised) => number) => raised.reduce((sum, r) => sum + pick(r), 0);
    const answer = mean((r) => r.call) >= mean((r) => r.fold) ? 'call' : 'fold';
    for (const o of outcomes) ev[key('bet', b)]!.push(typeof o === 'number' ? o : o[answer]);
    raiseInfo.set(key('bet', b), {
      raisedPct: outcomes.length > 0 ? (100 * raised.length) / outcomes.length : 0,
      againstRaise: answer,
    });
  }

  const options: MultiwayOptionEv[] = Object.entries(ev).map(([k, w]) => {
    const [action, amt] = k.split(':') as [MultiwayOptionEv['action'], string];
    const amountBb = amt === '' ? null : Number(amt);
    const base = { action, amountBb, evBb: w.mean, standardErrorBb: w.standardError };
    return action === 'bet' && w.n > 0
      ? { ...base, everyoneFoldsPct: (100 * (fold[k] ?? 0)) / w.n, ...raiseInfo.get(k)! }
      : base;
  });
  let bestIndex = 0;
  options.forEach((o, i) => {
    if (o.evBb > options[bestIndex]!.evBb) bestIndex = i;
  });
  return {
    tier: 'estimated',
    street,
    options,
    bestIndex,
    samples,
    seed,
    assumptions: {
      ownRaisesNotPriced: true,
      checkedDownAfterThisStreet: true,
      opponents: input.opponents.map((o) => ({ id: o.id, profile: o.profile, cardsKnown: Boolean(o.cards) })),
    },
  };
}
