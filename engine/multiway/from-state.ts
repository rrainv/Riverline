import type { PokerPlayerState, PokerState } from '../schema';
import { OPPONENT_PRESETS, type OpponentProfile, type PreflopLine } from './opponents';
import type { IsoDecisionInput, LimpOpponent } from './preflop-iso';
import type { MultiwayDecisionInput, MultiwayOpponent } from './sampled-ev';

/**
 * Turns the state in front of a hero decision into sampler input. Only what was known at that moment is
 * used: opponents' revealed cards are never read. A situation the samplers cannot price honestly is
 * reported with its reason instead of being approximated.
 */
export type MultiwayUnsupportedReason =
  | 'heads_up'
  | 'raised'
  | 'no_limpers'
  | 'not_a_decision';

export type MultiwayFromState =
  | { readonly kind: 'postflop'; readonly input: MultiwayDecisionInput }
  | { readonly kind: 'preflop'; readonly input: IsoDecisionInput; readonly playersStillToAct: number }
  | { readonly kind: 'unsupported'; readonly reason: MultiwayUnsupportedReason };

export interface FromStateArgs {
  /** State just before the decision, with hero to act. */
  readonly state: PokerState;
  readonly heroId: string;
  readonly heroCards: readonly [string, string];
  /** Profiles chosen for particular opponents; others get the limper or regular preset. */
  readonly profiles?: Readonly<Record<string, OpponentProfile>>;
  /** What each opponent did before the flop (see `preflopLinesOf`). */
  readonly preflopLines?: Readonly<Record<string, PreflopLine>>;
  /** Price a postflop decision with one opponent left too, for hands that started multiway. */
  readonly allowHeadsUp?: boolean;
  /** The size hero actually bet or raised to, so it is priced next to the standard ones. */
  readonly playedToBb?: number;
}

const BIG_BLIND_MILLI = 1000;
const bb = (milli: number): number => milli / 1000;
const unsupported = (reason: MultiwayUnsupportedReason): MultiwayFromState => ({ kind: 'unsupported', reason });

export function multiwayFromState(args: FromStateArgs): MultiwayFromState {
  const { state, heroId } = args;
  const hero = state.players.find((p) => p.playerId === heroId);
  if (!hero || hero.folded || state.actingPlayerId !== heroId) return unsupported('not_a_decision');
  const others = state.players.filter((p) => p.playerId !== heroId && !p.folded && p.dealtIn);
  return state.street === 'preflop' ? preflop(args, hero, others) : postflop(args, hero, others);
}

function postflop(args: FromStateArgs, hero: PokerPlayerState, others: readonly PokerPlayerState[]): MultiwayFromState {
  const { state } = args;
  if (others.length < (args.allowHeadsUp ? 1 : 2)) return unsupported('heads_up');
  const startStack = (p: PokerPlayerState) => p.currentStackMilliBb + p.streetContributionMilliBb;
  const current = state.currentBetMilliBb;
  const streetMoney = state.players.reduce((sum, p) => sum + p.streetContributionMilliBb, 0);
  let potBb = bb(state.potMilliBb - streetMoney);
  let raise: {
    readonly betBb: number;
    readonly bettorId: string;
    /** Set when the raise hero faces is a re-raise. */
    readonly again?: { readonly raiserIds: ReadonlySet<string>; readonly betRaiseByBb: number };
  } | null = null;
  if (current > 0) {
    // Exactly one bet: everyone who put money in this street matched it (or is all-in for less).
    const raised =
      hero.streetContributionMilliBb > 0 ||
      state.players.some(
        (p) => p.streetContributionMilliBb > 0 && p.streetContributionMilliBb < current && p.currentStackMilliBb > 0,
      );
    if (!others.some((p) => p.playerId === state.lastAggressorPlayerId)) return unsupported('raised');
    if (raised) {
      // The history says who bet and who raised; without it a raised pot cannot be read.
      const aggression = (state.actionHistory ?? []).filter(
        (a) => a.street === state.street && a.currentBetAfterMilliBb > a.currentBetBeforeMilliBb,
      );
      if (aggression.length < 2) return unsupported('raised');
      const raisedBet = aggression[aggression.length - 2]!;
      raise = {
        betBb: bb(raisedBet.currentBetAfterMilliBb),
        bettorId: aggression[0]!.playerId,
        ...(aggression.length > 2
          ? {
              again: {
                raiserIds: new Set(aggression.slice(1, -1).map((a) => a.playerId)),
                betRaiseByBb: bb(raisedBet.currentBetAfterMilliBb - raisedBet.currentBetBeforeMilliBb),
              },
            }
          : {}),
      };
      // Chips from players who have since folded stay in the pot.
      const folded = state.players.filter((p) => p.folded || !p.dealtIn);
      potBb += bb(folded.reduce((sum, p) => sum + p.streetContributionMilliBb, 0));
    }
  }
  // A player all in from an earlier street only wins what they paid into, so who paid what matters.
  const sidePots = others.some((p) => startStack(p) <= 0);
  const earlier = (p: PokerPlayerState) => bb(p.totalPotContributionMilliBb - p.streetContributionMilliBb);
  const gone = state.players.filter((p) => p.folded || !p.dealtIn);
  const opponents: MultiwayOpponent[] = others.map((p) => ({
    id: p.playerId,
    profile: args.profiles?.[p.playerId] ?? OPPONENT_PRESETS.regular,
    stackBb: bb(startStack(p)),
    ...(sidePots ? { priorBb: earlier(p) } : {}),
    ...(args.preflopLines?.[p.playerId] ? { preflopLine: args.preflopLines[p.playerId]! } : {}),
    ...(current > 0 && !raise && p.playerId !== state.lastAggressorPlayerId && p.streetContributionMilliBb > 0
      ? { hasCalled: true }
      : {}),
    ...(raise ? { streetPutBb: bb(p.streetContributionMilliBb) } : {}),
    ...(raise && p.playerId === raise.bettorId && p.playerId !== state.lastAggressorPlayerId ? { hasBet: true } : {}),
    ...(raise?.again?.raiserIds.has(p.playerId) && p.playerId !== state.lastAggressorPlayerId ? { hasRaised: true } : {}),
  }));
  const base = {
    heroCards: args.heroCards,
    board: state.board,
    potBb,
    heroStackBb: bb(startStack(hero)),
    opponents,
    ...(sidePots
      ? {
          heroPriorBb: earlier(hero),
          // Against a raise, the folded players' chips on this street are part of the pot too.
          foldedPriorBb: gone.map((p) => earlier(p) + (raise ? bb(p.streetContributionMilliBb) : 0)).filter((c) => c > 0),
        }
      : {}),
  };
  const played = args.playedToBb ? { playedRaiseToBb: args.playedToBb } : {};
  if (raise) {
    return {
      kind: 'postflop',
      input: {
        ...base,
        ...played,
        facing: {
          kind: 'raise',
          toBb: bb(current),
          betBb: raise.betBb,
          raiserId: state.lastAggressorPlayerId!,
          heroPutBb: bb(hero.streetContributionMilliBb),
          ...(raise.again ? { reraise: true, betRaiseByBb: raise.again.betRaiseByBb } : {}),
        },
      },
    };
  }
  if (current > 0) {
    return {
      kind: 'postflop',
      input: { ...base, ...played, facing: { kind: 'bet', betBb: bb(current), bettorId: state.lastAggressorPlayerId! } },
    };
  }
  const sizes = [potBb / 3, (2 * potBb) / 3, potBb, ...(args.playedToBb ? [args.playedToBb] : [])].sort((a, b) => a - b);
  return { kind: 'postflop', input: { ...base, facing: { kind: 'none' }, betSizesBb: sizes } };
}

function preflop(args: FromStateArgs, hero: PokerPlayerState, others: readonly PokerPlayerState[]): MultiwayFromState {
  const { state } = args;
  if (state.currentBetMilliBb !== BIG_BLIND_MILLI) return unsupported('raised');
  // A limper chose to put in a full big blind; the big blind itself only posted.
  const limped = (p: PokerPlayerState) =>
    p.position !== 'BB' && p.actedThisStreet && p.streetContributionMilliBb === BIG_BLIND_MILLI;
  if (!others.some(limped)) return unsupported('no_limpers');
  const inHand = others.filter((p) => p.streetContributionMilliBb > 0);
  const opponents: LimpOpponent[] = inHand.map((p) => ({
    id: p.playerId,
    profile: args.profiles?.[p.playerId] ?? (limped(p) ? OPPONENT_PRESETS.limper : OPPONENT_PRESETS.regular),
    postedBb: bb(p.streetContributionMilliBb),
    kind: limped(p) ? 'limper' : 'blind',
    stackBb: bb(p.currentStackMilliBb + p.streetContributionMilliBb),
  }));
  const counted = inHand.reduce((sum, p) => sum + p.streetContributionMilliBb, hero.streetContributionMilliBb);
  // Postflop order starts left of the button, so the button acts last.
  const order = (p: PokerPlayerState) => (p.seat - state.buttonSeat - 1 + 100) % 100;
  const input: IsoDecisionInput = {
    heroCards: args.heroCards,
    heroPostedBb: bb(hero.streetContributionMilliBb),
    heroStackBb: bb(hero.currentStackMilliBb + hero.streetContributionMilliBb),
    heroInPosition: inHand.every((p) => order(hero) > order(p)),
    opponents,
    deadBb: bb(state.potMilliBb - counted),
  };
  const extra = Math.max(0, opponents.filter((o) => o.kind === 'limper').length - 1);
  return {
    kind: 'preflop',
    input: args.playedToBb
      ? { ...input, raiseSizesBb: [3 + extra, 4 + extra, 5 + extra, args.playedToBb] }
      : input,
    playersStillToAct: others.length - inHand.length,
  };
}

/**
 * The last meaningful thing each player did before the flop, from the recorded preflop actions in
 * order. A player who only posted and folded, or never acted, gets no entry.
 */
export function preflopLinesOf(
  actions: readonly { readonly playerId: string; readonly type: string }[],
): Readonly<Record<string, PreflopLine>> {
  const lines: Record<string, PreflopLine> = {};
  let raises = 0;
  for (const action of actions) {
    if (action.type === 'raise' || action.type === 'bet' || action.type === 'all_in') {
      raises += 1;
      lines[action.playerId] = raises === 1 ? 'raised' : 'reraised';
    } else if (action.type === 'call') {
      // A raiser who then calls a re-raise keeps the raising range.
      if (raises === 0) lines[action.playerId] = 'limped';
      else if ((lines[action.playerId] ?? 'limped') === 'limped') lines[action.playerId] = 'called_raise';
    } else if (action.type === 'check') {
      lines[action.playerId] ??= 'checked_option';
    }
  }
  return lines;
}
