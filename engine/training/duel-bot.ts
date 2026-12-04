import { CARD_RANKS } from '../cards';
import { potOddsFromAfterCall } from '../economics-facts';
import { evaluateFive, evaluateSeven } from '../evaluator';
import { deepFreeze } from '../freeze';
import type { PreflopPoolStyle } from '../personal-strategy/preflop-pack';
import { POKER_ACTION_SCHEMA_VERSION, STREETS, type PokerHandRank } from '../schema';
import type { DuelBotDecision, DuelBotDecisionInput } from './types';

function evaluateBestAvailable(cards: readonly string[]): PokerHandRank {
  if (cards.length === 5) return evaluateFive(cards);
  if (cards.length === 7) return evaluateSeven(cards);
  let best = evaluateFive(cards.slice(0, 5));
  for (let drop = 0; drop < cards.length; drop += 1) {
    const sub = cards.filter((_, idx) => idx !== drop);
    const rank = sub.length === 5 ? evaluateFive(sub) : best;
    if (rank.score > best.score) best = rank;
  }
  return best;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function preflopStrengthScore(cards: readonly string[] | null): number {
  if (!cards || cards.length !== 2) return 0.45;
  const r1 = CARD_RANKS.indexOf(cards[0]![0]!);
  const r2 = CARD_RANKS.indexOf(cards[1]![0]!);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const paired = r1 === r2;
  const suited = cards[0]![1] === cards[1]![1];
  const connected = Math.abs(r1 - r2) <= 2;

  if (paired) {
    return Math.min(0.98, 0.56 + (hi / 12) * 0.4);
  }
  const raw = 0.18 + (hi / 12) * 0.36 + (lo / 12) * 0.22 + (suited ? 0.08 : 0) + (connected ? 0.05 : 0);
  return Math.min(0.92, Math.max(0.15, raw));
}

interface PostflopStructureFacts {
  readonly baseScore: number;
  readonly hasFlushDraw: boolean;
  readonly hasStraightDraw: boolean;
  readonly boardIsWet: boolean;
}

/**
 * Derives privacy-fenced postflop hand strength, draw equity boost, and board wetness strictly
 * from the bot's own two private cards and the public community board.
 */
function analyzeBotPostflopHand(
  ownCards: readonly string[],
  board: readonly string[],
): PostflopStructureFacts {
  const rank = evaluateBestAvailable([...ownCards, ...board]);
  const boardRanks = board.map((c) => CARD_RANKS.indexOf(c[0]!)).sort((a, b) => b - a);
  const topBoardRank = boardRanks[0] ?? 0;
  const secondBoardRank = boardRanks[1] ?? 0;
  const h0Rank = CARD_RANKS.indexOf(ownCards[0]![0]!);
  const h1Rank = CARD_RANKS.indexOf(ownCards[1]![0]!);
  const maxHoleRank = Math.max(h0Rank, h1Rank);
  const minHoleRank = Math.min(h0Rank, h1Rank);

  // Detect board wetness (2+ same suit or connected ranks)
  const boardSuitCounts = new Map<string, number>();
  for (const c of board) {
    boardSuitCounts.set(c[1]!, (boardSuitCounts.get(c[1]!) ?? 0) + 1);
  }
  const maxBoardSuit = Math.max(0, ...boardSuitCounts.values());
  let connectedPairs = 0;
  for (let i = 0; i < boardRanks.length - 1; i += 1) {
    if (boardRanks[i]! - boardRanks[i + 1]! <= 2 && boardRanks[i]! !== boardRanks[i + 1]!) {
      connectedPairs += 1;
    }
  }
  const boardIsWet = maxBoardSuit >= 2 && connectedPairs >= 1;

  // Detect flush draw and open-ended / gutshot straight draw on flop/turn
  let hasFlushDraw = false;
  let hasStraightDraw = false;
  if (board.length < 5) {
    const allCards = [...ownCards, ...board];
    const suitCounts = new Map<string, number>();
    for (const c of allCards) {
      suitCounts.set(c[1]!, (suitCounts.get(c[1]!) ?? 0) + 1);
    }
    for (const [s, cnt] of suitCounts.entries()) {
      if (cnt === 4 && (ownCards[0]![1] === s || ownCards[1]![1] === s)) {
        hasFlushDraw = true;
      }
    }

    const uniqRanks = new Set<number>(allCards.map((c) => CARD_RANKS.indexOf(c[0]!)));
    if (uniqRanks.has(12)) uniqRanks.add(-1); // Ace-low wheel
    const sorted = [...uniqRanks].sort((a, b) => a - b);
    for (let i = 0; i <= sorted.length - 4; i += 1) {
      if (sorted[i + 3]! - sorted[i]! <= 4) {
        hasStraightDraw = true;
        break;
      }
    }
  }

  let baseScore = 0.32;
  switch (rank.category) {
    case 'high_card': {
      const twoOvercards = minHoleRank > topBoardRank;
      const oneOvercard = maxHoleRank > topBoardRank;
      baseScore = twoOvercards ? 0.42 : oneOvercard ? 0.34 : 0.24;
      break;
    }
    case 'one_pair': {
      const isPocketPair = h0Rank === h1Rank;
      const hitTopBoard = h0Rank === topBoardRank || h1Rank === topBoardRank;
      const hitSecondBoard = h0Rank === secondBoardRank || h1Rank === secondBoardRank;
      const kicker = h0Rank === topBoardRank ? h1Rank : h0Rank;
      if (isPocketPair && h0Rank > topBoardRank) {
        baseScore = 0.77; // Overpair
      } else if (hitTopBoard) {
        baseScore = kicker >= 9 ? 0.73 : 0.65; // Top pair good vs weak kicker
      } else if (isPocketPair && h0Rank > secondBoardRank) {
        baseScore = 0.59; // Pocket pair below top card
      } else if (hitSecondBoard) {
        baseScore = 0.55;
      } else {
        baseScore = boardIsWet ? 0.44 : 0.49; // Bottom/board pair
      }
      break;
    }
    case 'two_pair':
      baseScore = boardIsWet ? 0.79 : 0.83;
      break;
    case 'three_of_a_kind':
      baseScore = 0.89;
      break;
    default:
      baseScore = 0.95;
      break;
  }

  // Draw equity boost on flop/turn (combo draw plays very aggressively!)
  if (hasFlushDraw && hasStraightDraw) {
    baseScore = Math.max(baseScore, 0.74);
  } else if (hasFlushDraw) {
    baseScore = Math.min(0.92, baseScore + (board.length === 3 ? 0.16 : 0.1));
  } else if (hasStraightDraw) {
    baseScore = Math.min(0.9, baseScore + (board.length === 3 ? 0.12 : 0.07));
  }

  return { baseScore, hasFlushDraw, hasStraightDraw, boardIsWet };
}

function clampToChipUnit(valueMilliBb: number, chipUnit: number, min: number, max: number): number {
  const snapped = Math.round(valueMilliBb / chipUnit) * chipUnit;
  return Math.max(min, Math.min(max, snapped));
}

export function chooseDuelBotAction({
  actorInfo,
  seed,
  style = 'balanced',
  poolStyle = 'standard',
}: DuelBotDecisionInput): DuelBotDecision {
  const { legalActionSpec: legal, actingPlayerId, ownCards, board, street, potMilliBb, game } = actorInfo;
  const rand = mulberry32(seed + actorInfo.actionHistory.length * 97);
  const roll = rand();

  const styleAggBias = style === 'loose_aggressive' ? 0.1 : style === 'tight_aggressive' ? -0.05 : 0;
  const poolAggBias =
    poolStyle === 'loose_calling' ? -0.04 : poolStyle === 'tight_passive' ? -0.06 : 0;
  const poolCallLooseBias =
    poolStyle === 'loose_calling' ? 0.1 : poolStyle === 'tight_passive' ? -0.08 : 0;
  const aggressionBias = styleAggBias + poolAggBias;

  const ownPlayer = actorInfo.players.find((p) => p.playerId === actingPlayerId);
  const ownStackMilliBb = ownPlayer?.currentStackMilliBb ?? 50_000;
  const spr = potMilliBb > 0 ? ownStackMilliBb / potMilliBb : 10;
  const stackBb = ownStackMilliBb / 1000;

  const odds =
    legal.call.available && legal.call.commitMilliBb > 0
      ? potOddsFromAfterCall(legal.call.commitMilliBb, potMilliBb + legal.call.commitMilliBb).requiredRawEquity
      : 0;

  if (street === STREETS.PREFLOP) {
    const score = preflopStrengthScore(ownCards) + aggressionBias;

    // Short-stack tournament / push-fold awareness (<= 14 BB)
    if (stackBb <= 14 && score >= 0.56 && legal.allIn.available) {
      return deepFreeze({
        action: {
          schemaVersion: POKER_ACTION_SCHEMA_VERSION,
          playerId: actingPlayerId,
          type: 'all_in',
          amountToMilliBb: legal.allIn.amountToMilliBb,
        },
        reasonCode: 'preflop_value_raise',
      });
    }

    if (legal.check.available) {
      if (score >= 0.68 && legal.raise.available && legal.raise.minToMilliBb !== null && legal.raise.maxToMilliBb !== null) {
        const target = clampToChipUnit(3500, game.chipUnitMilliBb, legal.raise.minToMilliBb, legal.raise.maxToMilliBb);
        return deepFreeze({
          action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'raise', amountToMilliBb: target },
          reasonCode: 'preflop_value_raise',
        });
      }
      return deepFreeze({
        action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'check', amountToMilliBb: null },
        reasonCode: 'postflop_check',
      });
    }

    const threeBetThreshold = poolStyle === 'loose_calling' ? 0.82 : 0.76;
    if (score >= threeBetThreshold && roll < 0.68 && legal.raise.available && legal.raise.minToMilliBb !== null && legal.raise.maxToMilliBb !== null) {
      const mult = stackBb <= 25 ? 2.5 : 3.0;
      const target = clampToChipUnit(
        Math.round(actorInfo.currentBetMilliBb * mult),
        game.chipUnitMilliBb,
        legal.raise.minToMilliBb,
        legal.raise.maxToMilliBb,
      );
      return deepFreeze({
        action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'raise', amountToMilliBb: target },
        reasonCode: 'preflop_value_raise',
      });
    }

    const baseCallThreshold = odds <= 0.25 ? 0.34 : odds <= 0.36 ? 0.46 : 0.62;
    const callThreshold = Math.max(0.2, baseCallThreshold - poolCallLooseBias);
    if (score >= callThreshold || (legal.call.available && odds < 0.18)) {
      return deepFreeze({
        action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'call', amountToMilliBb: null },
        reasonCode: 'preflop_call',
      });
    }

    if (legal.fold.available) {
      return deepFreeze({
        action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'fold', amountToMilliBb: null },
        reasonCode: 'preflop_fold',
      });
    }
  }

  // Postflop: rank/kicker/draw/texture/SPR-aware evaluation strictly from ownCards + board
  const facts: PostflopStructureFacts =
    ownCards && ownCards.length === 2 && board.length >= 3
      ? analyzeBotPostflopHand(ownCards, board)
      : { baseScore: 0.35, hasFlushDraw: false, hasStraightDraw: false, boardIsWet: false };

  const sprCommitBoost = spr <= 2.2 ? 0.08 : 0;
  const effectiveScore = facts.baseScore + aggressionBias + sprCommitBoost;

  if (legal.check.available) {
    const shouldValueBet = effectiveScore >= 0.66 && roll < 0.78;
    const shouldSemiBluff = (facts.hasFlushDraw || facts.hasStraightDraw) && roll < (poolStyle === 'loose_calling' ? 0.35 : 0.6);
    const shouldPureBluff = effectiveScore < 0.36 && roll < (poolStyle === 'loose_calling' ? 0.06 : 0.18);
    if ((shouldValueBet || shouldSemiBluff || shouldPureBluff) && legal.bet.available && legal.bet.minToMilliBb !== null && legal.bet.maxToMilliBb !== null) {
      const sizeFrac = facts.boardIsWet ? 0.67 : spr <= 2.5 ? 0.5 : 0.35;
      const betAmount = clampToChipUnit(
        Math.round(potMilliBb * sizeFrac),
        game.chipUnitMilliBb,
        legal.bet.minToMilliBb,
        legal.bet.maxToMilliBb,
      );
      return deepFreeze({
        action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'bet', amountToMilliBb: betAmount },
        reasonCode: shouldValueBet ? 'postflop_value_bet' : 'postflop_bluff_bet',
      });
    }
    return deepFreeze({
      action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'check', amountToMilliBb: null },
      reasonCode: 'postflop_check',
    });
  }

  // Facing a postflop bet or raise
  const raiseThreshold = facts.boardIsWet ? 0.8 : 0.85;
  const semiBluffRaise = facts.hasFlushDraw && facts.hasStraightDraw && roll < 0.5;
  if ((effectiveScore >= raiseThreshold || semiBluffRaise) && roll < 0.55 && legal.raise.available && legal.raise.minToMilliBb !== null && legal.raise.maxToMilliBb !== null) {
    const target = clampToChipUnit(
      Math.round(actorInfo.currentBetMilliBb * 2.5),
      game.chipUnitMilliBb,
      legal.raise.minToMilliBb,
      legal.raise.maxToMilliBb,
    );
    return deepFreeze({
      action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'raise', amountToMilliBb: target },
      reasonCode: 'postflop_value_bet',
    });
  }

  const callMargin = Math.max(0.03, 0.14 - poolCallLooseBias - (spr <= 2 ? 0.05 : 0));
  if (legal.call.available && effectiveScore >= odds + callMargin) {
    return deepFreeze({
      action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'call', amountToMilliBb: null },
      reasonCode: 'postflop_call_odds',
    });
  }

  if (legal.fold.available) {
    return deepFreeze({
      action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'fold', amountToMilliBb: null },
      reasonCode: 'postflop_fold',
    });
  }

  return deepFreeze({
    action: { schemaVersion: POKER_ACTION_SCHEMA_VERSION, playerId: actingPlayerId, type: 'check', amountToMilliBb: null },
    reasonCode: 'postflop_check',
  });
}

export type { PreflopPoolStyle };
