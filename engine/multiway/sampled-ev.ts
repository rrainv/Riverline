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
  /** Facing a raise: chips already put in on this street. */
  readonly streetPutBb?: number;
  /** Facing a raise: made the bet that was raised. */
  readonly hasBet?: boolean;
  /** Facing a re-raise: made an earlier raise on this street. */
  readonly hasRaised?: boolean;
  /** Chips put in on earlier streets; needed to split side pots when someone is already all-in. */
  readonly priorBb?: number;
}

export type MultiwayFacing =
  | { readonly kind: 'none' }
  | { readonly kind: 'bet'; readonly betBb: number; readonly bettorId: string }
  | {
      /** A raised bet on this street. `toBb` is the last raise's total, `betBb` what it raised. */
      readonly kind: 'raise';
      readonly toBb: number;
      readonly betBb: number;
      readonly raiserId: string;
      /** What hero already put in on this street; it is spent and not part of any option. */
      readonly heroPutBb: number;
      /** The raise hero faces is itself a raise of a raise. */
      readonly reraise?: boolean;
      /** How much `betBb` went up by when it was made; a smaller all-in raise does not reopen the raising. */
      readonly betRaiseByBb?: number;
    };

export interface MultiwayDecisionInput {
  readonly heroCards: readonly [string, string];
  /** Three to five community cards. */
  readonly board: readonly string[];
  /** Pot before any bet being faced, in bb. Facing a raise, also the chips of players who folded on this street. */
  readonly potBb: number;
  /** Hero's chips behind at the start of this street, in bb. Unlimited when absent. */
  readonly heroStackBb?: number;
  readonly opponents: readonly MultiwayOpponent[];
  /** Hero's chips from earlier streets, with `priorBb` of the opponents. */
  readonly heroPriorBb?: number;
  /** Earlier chips of each player who has since folded. */
  readonly foldedPriorBb?: readonly number[];
  readonly facing: MultiwayFacing;
  /** Bet sizes in bb to evaluate when nothing is faced. Defaults to a third, two thirds and the whole pot. */
  readonly betSizesBb?: readonly number[];
  /** Facing a bet or raise: the street total hero raised to, priced next to the usual raise sizes. */
  readonly playedRaiseToBb?: number;
  readonly samples?: number;
  readonly seed?: number;
}

export interface MultiwayOptionEv {
  readonly action: 'fold' | 'check' | 'call' | 'bet' | 'raise';
  /** A bet, a call, or for a raise the total it raises to on this street. */
  readonly amountBb: number | null;
  /** Expected chips won from here on, in bb (fold is 0). */
  readonly evBb: number;
  readonly standardErrorBb: number;
  /** Share of samples in which every opponent folded (bets and raises). */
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
  /**
   * Facing a bet or raise: each player's share of the pot if checked down, over the same sampled hands
   * the options are priced with, so the two agree. Opponents are in input order.
   */
  readonly equity?: { readonly heroPct: number; readonly opponentPct: readonly number[] };
  /** What the numbers assume, in structured form so the screen can state each assumption. */
  readonly assumptions: {
    /** Opponents can raise your bet; you then call or fold. A raise of yours is only called or folded to. */
    readonly noReraiseAfterYourRaise: true;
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
  /** Combos that raise a bet: the top of the range, and its bluffs from the very bottom. */
  readonly raisePool: readonly number[];
  readonly raiseBluffPool: readonly number[];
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
  const raises = opponent.profile.raiseVsBetShare * combos.length;
  const raiseBluffs = Math.round(raises * opponent.profile.bluffFraction);
  const raisePool = Array.from({ length: Math.min(combos.length, Math.max(1, Math.round(raises) - raiseBluffs)) }, (_, i) => i);
  const raiseBluffPool = Array.from({ length: Math.min(combos.length, raiseBluffs) }, (_, i) => combos.length - 1 - i);
  return { opponent, combos, percentile, bettingPool, bluffPool, raisePool, raiseBluffPool };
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
  const aggressorId = facing.kind === 'bet' ? facing.bettorId : facing.kind === 'raise' ? facing.raiserId : null;
  const bettorIndex = aggressorId === null ? -1 : input.opponents.findIndex((o) => o.id === aggressorId);
  if (facing.kind !== 'none' && bettorIndex < 0) throw new RangeError('The bettor is not among the opponents.');

  const heroStack = input.heroStackBb ?? Infinity;
  const toCall = facing.kind === 'raise' ? Math.min(heroStack - facing.heroPutBb, facing.toBb - facing.heroPutBb) : 0;
  const stacks = input.opponents.map((o) => o.stackBb ?? Infinity);
  const heroPrior = input.heroPriorBb ?? 0;
  const priors = input.opponents.map((o) => o.priorBb ?? 0);
  const foldedPrior = input.foldedPriorBb ?? [];
  // What the earlier contributions do not account for (all of the pot when none are given).
  const dead = input.potBb - [heroPrior, ...priors, ...foldedPrior].reduce((sum, chips) => sum + chips, 0);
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
    track('call', facing.kind === 'bet' ? facing.betBb : toCall);
  }

  // Raising: what is bet now, what hero already has in, and the pot those chips are in.
  const current = facing.kind === 'bet' ? facing.betBb : facing.kind === 'raise' ? facing.toBb : 0;
  const heroPut = facing.kind === 'raise' ? facing.heroPutBb : 0;
  const putNow = input.opponents.map((o, i) => {
    if (facing.kind === 'raise') return o.streetPutBb ?? 0;
    return facing.kind === 'bet' && (i === bettorIndex || o.hasCalled) ? Math.min(current, stacks[i]!) : 0;
  });
  const potNow = input.potBb + putNow.reduce((sum, chips) => sum + chips, heroPut);
  // A short all-in does not reopen the raising for a player who already bet.
  const reopened = !(facing.kind === 'raise' && heroPut > 0 && facing.toBb - facing.betBb < (facing.betRaiseByBb ?? facing.betBb));
  const canRaise = facing.kind !== 'none' && reopened && heroStack > current && stacks.some((s) => s > current);
  const raiseTos = canRaise
    ? [
        ...new Set(
          [3 * current, current + potNow + current - heroPut, ...(input.playedRaiseToBb ? [input.playedRaiseToBb] : [])].map(
            (r) => Math.min(heroStack, Math.round(r * 100) / 100),
          ),
        ),
      ]
        .filter((r) => r > current)
        .sort((a, b) => a - b)
    : [];
  for (const r of raiseTos) track('raise', r);

  // Per bet size: what happened in each sample, settled after the loop once hero's answer to a raise is known.
  const betSamples = new Map<number, (number | Raised)[]>(sizes.map((b) => [b, []]));
  const heroScoreFor = (run: readonly number[]) => score(heroCodes[0], heroCodes[1], [...boardCodes, ...run]);

  const shares = new Array<number>(input.opponents.length + 1).fill(0);
  let settled = 0;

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
        const from = (value: readonly number[], bluffs: readonly number[]) => {
          const bluff = rand() < r.opponent.profile.bluffFraction && bluffs.length > 0;
          const poolIdx = bluff ? bluffs : value;
          return poolIdx[Math.floor(rand() * poolIdx.length)]!;
        };
        if (facing.kind === 'raise' && i === bettorIndex) {
          // A second raise is taken to be value only: the profiles say nothing about re-raise bluffs.
          idx = from(r.raisePool, facing.reraise ? [] : r.raiseBluffPool);
        } else if (facing.kind === 'raise' && r.opponent.hasRaised) {
          idx = from(r.raisePool, r.raiseBluffPool);
        } else if ((facing.kind === 'bet' && i === bettorIndex) || (facing.kind === 'raise' && r.opponent.hasBet)) {
          idx = from(r.bettingPool, r.bluffPool);
        } else if (facing.kind === 'raise' && (r.opponent.streetPutBb ?? 0) > 0) {
          // They called the bet before the raise, so they hold a hand that continues against it.
          const share = effectiveContinueShare(r.opponent.profile, street, facing.betBb / input.potBb);
          idx = Math.floor(rand() * Math.max(1, Math.round(share * r.combos.length)));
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
    const scores = [heroScore, ...oppScores];
    const top = Math.max(...scores);
    const winners = scores.filter((x) => x === top).length;
    scores.forEach((x, i) => {
      if (x === top) shares[i]! += 1 / winners;
    });
    settled += 1;

    // Hero's result when `put` chips go in on this street and `live` opponents reach showdown.
    const net = (heroPut: number, put: readonly number[], live: ReadonlySet<number>): number => {
      const entries: PotEntry[] = [{ putIn: heroPrior + heroPut, live: true, score: heroScore }];
      holes.forEach((_, i) => entries.push({ putIn: priors[i]! + put[i]!, live: live.has(i), score: oppScores[i]! }));
      for (const chips of foldedPrior) entries.push({ putIn: chips, live: false, score: 0 });
      return potShare(entries, dead, 0) - heroPut;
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
    } else if (facing.kind === 'raise') {
      ev[key('fold', null)]!.push(0);
      const potNow = input.potBb + input.opponents.reduce((sum, o) => sum + (o.streetPutBb ?? 0), facing.heroPutBb);
      const callers = new Set<number>([bettorIndex]);
      const put = holes.map((_, i) => {
        const already = input.opponents[i]!.streetPutBb ?? 0;
        const total = Math.min(facing.toBb, stacks[i]!);
        if (i !== bettorIndex && already < total) {
          const share = effectiveContinueShare(input.opponents[i]!.profile, street, (total - already) / potNow);
          if (stacks[i]! > 0 && holes[i]!.rank >= share) return already;
        }
        callers.add(i);
        return total;
      });
      // `net` subtracts everything hero has in; the part already in was spent before this decision.
      ev[key('call', toCall)]!.push(net(facing.heroPutBb + toCall, put, callers) + facing.heroPutBb);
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
    for (const r of raiseTos) {
      const live = new Set<number>();
      const put = holes.map((_, i) => {
        const already = putNow[i]!;
        const total = Math.min(r, stacks[i]!);
        const price = total - already;
        // Nothing more to put in (all in already) means they are still there; the rest decide.
        if (stacks[i]! <= 0 || price <= 0 || continues(i, (price / potNow) * input.potBb)) {
          live.add(i);
          return Math.max(already, total);
        }
        return already;
      });
      const k = key('raise', r);
      if (live.size === 0) fold[k] = (fold[k] ?? 0) + 1;
      // What hero had in before this decision is already spent.
      ev[k]!.push(net(r, put, live) + heroPut);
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
    if ((action !== 'bet' && action !== 'raise') || !(w.n > 0)) return base;
    return { ...base, everyoneFoldsPct: (100 * (fold[k] ?? 0)) / w.n, ...raiseInfo.get(k) };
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
    ...(facing.kind !== 'none' && settled > 0
      ? { equity: { heroPct: (100 * shares[0]!) / settled, opponentPct: shares.slice(1).map((x) => (100 * x) / settled) } }
      : {}),
    assumptions: {
      noReraiseAfterYourRaise: true,
      checkedDownAfterThisStreet: true,
      opponents: input.opponents.map((o) => ({ id: o.id, profile: o.profile, cardsKnown: Boolean(o.cards) })),
    },
  };
}
