import { encodeCard, evaluateSevenCodesUnchecked } from '../evaluator';
import { PREFLOP_EQUITY_VS_RANDOM } from './preflop-order';
import { classesForLine, rangeClasses, type OpponentProfile } from './opponents';
import { ALL_COMBOS, mulberry32, potShare, RunningStat, type ComboCodes, type PotEntry } from './sampling';

/**
 * Preflop against limpers: what folding, limping behind and each iso-raise size are worth when the
 * players already in are described by profiles. Nobody re-raises, and a pot that sees a flop is shared by
 * all-in equity times a positional realization constant (the constants of the preflop solver).
 */
export const REALIZATION_IN_POSITION = 1.05;
export const REALIZATION_OUT_OF_POSITION = 0.89;
/** The raise size `isoContinueShare` is stated for. */
const REFERENCE_ISO_BB = 4;

export interface LimpOpponent {
  readonly id: string;
  readonly profile: OpponentProfile;
  /** Already in the middle: 1 for a limper or the big blind, 0.5 for the small blind. */
  readonly postedBb: number;
  /** `limper` entered voluntarily; a `blind` has only posted and may hold any two cards. */
  readonly kind: 'limper' | 'blind';
  /** Total stack including what is posted. Unlimited when absent. */
  readonly stackBb?: number;
}

export interface IsoDecisionInput {
  readonly heroCards: readonly [string, string];
  readonly heroPostedBb?: number;
  readonly heroStackBb?: number;
  /** Whether hero acts after the callers on later streets. */
  readonly heroInPosition: boolean;
  readonly opponents: readonly LimpOpponent[];
  /** Money from players who are already out (a folded blind, antes). */
  readonly deadBb?: number;
  /** Raise-to sizes. Defaults to 3, 4 and 5 bb plus 1 bb for each limper beyond the first. */
  readonly raiseSizesBb?: readonly number[];
  readonly samples?: number;
  readonly seed?: number;
}

export interface IsoOptionEv {
  readonly action: 'fold' | 'limp' | 'raise';
  /** Raise or limp size as a total bet ("raise to"). */
  readonly amountBb: number | null;
  /** Expected chips won from here on, in bb (fold is 0). */
  readonly evBb: number;
  readonly standardErrorBb: number;
  readonly everyoneFoldsPct?: number;
}

export interface IsoDecisionResult {
  readonly tier: 'estimated';
  readonly options: readonly IsoOptionEv[];
  readonly bestIndex: number;
  readonly samples: number;
  readonly seed: number;
  readonly assumptions: {
    readonly noReRaises: true;
    readonly realization: number;
    readonly opponents: readonly { readonly id: string; readonly profile: OpponentProfile }[];
  };
}

/** Share of a limper's range that calls a raise to `raiseBb`. */
export function isoContinueShareFor(profile: OpponentProfile, raiseBb: number): number {
  const shrink = 1 - (profile.sizeSensitivity * (raiseBb - REFERENCE_ISO_BB)) / (2 * REFERENCE_ISO_BB);
  return Math.max(0, Math.min(1, profile.isoContinueShare * shrink));
}

interface PreflopRange {
  /** Combos strongest first by preflop equity against a random hand. */
  readonly combos: readonly ComboCodes[];
}

function rangeFor(opponent: LimpOpponent, blocked: ReadonlySet<number>): PreflopRange {
  // A limper would have raised the top of their hands; a blind still holds anything.
  const wanted = new Set(opponent.kind === 'blind' ? rangeClasses(1) : classesForLine(opponent.profile, 'limped'));
  const combos = ALL_COMBOS.filter((c) => wanted.has(c.handClass) && !blocked.has(c.c0) && !blocked.has(c.c1));
  combos.sort((a, b) => PREFLOP_EQUITY_VS_RANDOM[b.handClass]! - PREFLOP_EQUITY_VS_RANDOM[a.handClass]!);
  return { combos };
}

export function evaluateIsoDecision(input: IsoDecisionInput): IsoDecisionResult {
  if (input.opponents.length < 1 || input.opponents.length > 8) throw new RangeError('Between 1 and 8 opponents are supported.');
  const samples = input.samples ?? 20_000;
  const seed = input.seed ?? 0x69736f;
  const rand = mulberry32(seed);
  const heroPosted = input.heroPostedBb ?? 0;
  const heroStack = input.heroStackBb ?? Infinity;
  const dead = input.deadBb ?? 0;
  const stacks = input.opponents.map((o) => o.stackBb ?? Infinity);
  const hero: [number, number] = [encodeCard(input.heroCards[0]), encodeCard(input.heroCards[1])];
  const ranges = input.opponents.map((o) => rangeFor(o, new Set(hero)));
  const limpers = input.opponents.filter((o) => o.kind === 'limper').length;
  const extra = Math.max(0, limpers - 1);
  const sizes = [...new Set((input.raiseSizesBb ?? [3 + extra, 4 + extra, 5 + extra]).map((r) => Math.min(heroStack, r)))].filter((r) => r > 1);
  const realization = input.heroInPosition ? REALIZATION_IN_POSITION : REALIZATION_OUT_OF_POSITION;

  const fold = new RunningStat();
  const limp = new RunningStat();
  const raises = sizes.map((size) => ({ size, stat: new RunningStat(), everyoneFolded: 0 }));

  for (let s = 0; s < samples; s += 1) {
    const used = new Set<number>(hero);
    const holes: { c0: number; c1: number; rank: number }[] = [];
    for (const range of ranges) {
      for (let attempt = 0; attempt < 24; attempt += 1) {
        const idx = Math.floor(rand() * range.combos.length);
        const c = range.combos[idx]!;
        if (used.has(c.c0) || used.has(c.c1)) continue;
        used.add(c.c0);
        used.add(c.c1);
        holes.push({ c0: c.c0, c1: c.c1, rank: idx / range.combos.length });
        break;
      }
    }
    if (holes.length !== ranges.length) continue;
    const deck: number[] = [];
    for (let c = 0; c < 52; c += 1) if (!used.has(c)) deck.push(c);
    for (let i = 0; i < 5; i += 1) {
      const j = i + Math.floor(rand() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    const [b0, b1, b2, b3, b4] = deck as [number, number, number, number, number];
    const heroScore = evaluateSevenCodesUnchecked(hero[0], hero[1], b0, b1, b2, b3, b4);
    const oppScores = holes.map((h) => evaluateSevenCodesUnchecked(h.c0, h.c1, b0, b1, b2, b3, b4));

    // Result of putting `total` in when the opponents have `put` in and `live` reach the flop.
    const net = (total: number, put: readonly number[], live: ReadonlySet<number>): number => {
      const entries: PotEntry[] = [{ putIn: total, live: true, score: heroScore }];
      put.forEach((amount, i) => entries.push({ putIn: amount, live: live.has(i), score: oppScores[i]! }));
      let won = potShare(entries, dead, 0);
      const playedOn = total < heroStack && [...live].some((i) => put[i]! < stacks[i]!);
      if (live.size > 0 && playedOn) {
        const pot = entries.reduce((sum, e) => sum + e.putIn, dead);
        won = Math.min(pot, won * realization);
      }
      return won - (total - heroPosted);
    };

    fold.push(0);
    // Limping behind: everyone already in sees the flop (a big blind checks).
    limp.push(
      net(
        Math.min(heroStack, 1),
        input.opponents.map((o, i) => Math.min(stacks[i]!, Math.max(1, o.postedBb))),
        new Set(holes.map((_, i) => i)),
      ),
    );
    for (const option of raises) {
      const live = new Set<number>();
      const put = input.opponents.map((o, i) => {
        // A blind holds any two cards, so it continues with the same hands a limper of its type would.
        const share = isoContinueShareFor(o.profile, option.size) * (o.kind === 'blind' ? o.profile.rangeShare : 1);
        if (holes[i]!.rank >= share) return o.postedBb;
        live.add(i);
        return Math.min(option.size, stacks[i]!);
      });
      if (live.size === 0) option.everyoneFolded += 1;
      option.stat.push(net(option.size, put, live));
    }
  }

  const row = (action: IsoOptionEv['action'], amountBb: number | null, stat: RunningStat): IsoOptionEv => ({
    action,
    amountBb,
    evBb: stat.mean,
    standardErrorBb: stat.standardError,
  });
  const options: IsoOptionEv[] = [
    row('fold', null, fold),
    row('limp', 1, limp),
    ...raises.map((r) => ({
      ...row('raise', r.size, r.stat),
      everyoneFoldsPct: r.stat.n > 0 ? (100 * r.everyoneFolded) / r.stat.n : 0,
    })),
  ];
  let bestIndex = 0;
  options.forEach((o, i) => {
    if (o.evBb > options[bestIndex]!.evBb) bestIndex = i;
  });
  return {
    tier: 'estimated',
    options,
    bestIndex,
    samples,
    seed,
    assumptions: {
      noReRaises: true,
      realization,
      opponents: input.opponents.map((o) => ({ id: o.id, profile: o.profile })),
    },
  };
}
