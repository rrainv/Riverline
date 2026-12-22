import { deriveActorCallEconomics } from '../actor-call-economics';
import { applyChance } from '../chance';
import { deepFreeze } from '../freeze';
import { createGameRulesSnapshot } from '../game-rules';
import { preflopHandClassForCards } from '../hand-class';
import { getHoldemCombosForHandClass, HOLDEM_DECK } from '../holdem-combos';
import { initializeRecordedHand } from '../initialize-hand';
import { getLegalActionSpec } from '../legal-actions';
import { getEstimatedBaselineCutoff } from '../personal-strategy/baseline';
import type { PreflopPoolStyle } from '../personal-strategy/preflop-pack';
import { preflopActionsFromState } from '../narrative/judge';
import { buildPreflopVerdict } from '../personal-strategy/preflop-verdict';
import {
  createStrategyContext,
  playersBehindForPosition,
  positionsForTableSize,
} from '../personal-strategy/context';
import { STRATEGY_FAMILIES, getStrategyFamily } from '../personal-strategy/families';
import type {
  StrategyFamilyId,
  StrategyStackDepthBb,
  StrategyTableSize,
} from '../personal-strategy/types';
import {
  POKER_ACTION_SCHEMA_VERSION,
  type ActionType,
  type PokerState,
} from '../schema';
import { applyAction } from '../transitions';
import type {
  TrainingDrillExercise,
  TrainingDrillMixSegment,
  TrainingDrillReasonKind,
  TrainingDrillRequest,
  TrainingDrillTarget,
} from './types';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function pickRandomCardsForHandClass(
  handClass: string,
  rand: () => number,
): readonly [string, string] {
  const combos = getHoldemCombosForHandClass(handClass);
  const chosen = combos[Math.floor(rand() * combos.length) % combos.length]!;
  return chosen.cards;
}

/** Whether the solved tables open this hand, first in, at least half the time. */
function opensFirstIn(
  tableSize: StrategyTableSize,
  stackDepthBb: StrategyStackDepthBb,
  position: string,
  handClass: string,
): boolean {
  const seats = positionsForTableSize(tableSize);
  const index = seats.indexOf(position);
  const [first, second] = getHoldemCombosForHandClass(handClass)[0]!.cards;
  const verdict = buildPreflopVerdict({
    actions: seats.slice(0, index + 1).map((positionLabel) => ({ positionLabel, type: 'fold' as const })),
    decisionIndex: index,
    seatCount: tableSize,
    stackBb: stackDepthBb,
    heroCards: [first, second],
    format: 'cash_norake',
  });
  return verdict.status !== 'ready' || verdict.mix.raise >= 0.5;
}

/** Facing a 3-bet you must have opened the hand, so a hand you would not open is swapped for one you would. */
function openedHand(
  tableSize: StrategyTableSize,
  stackDepthBb: StrategyStackDepthBb,
  position: string,
  familyId: StrategyFamilyId,
  handClass: string,
  rand: () => number,
): string {
  const opens = (h: string) => opensFirstIn(tableSize, stackDepthBb, position, h);
  if (opens(handClass)) return handClass;
  let pool = getStrategyFamily(familyId).hands.map((h) => h.handClass).filter(opens);
  if (pool.length === 0) pool = STRATEGY_FAMILIES.flatMap((f) => f.hands.map((h) => h.handClass)).filter(opens);
  return pool.length ? pool[Math.floor(rand() * pool.length)]! : handClass;
}

function pickSeededSpot(
  request: TrainingDrillRequest,
  tableSize: StrategyTableSize,
  stackDepthBb: StrategyStackDepthBb,
  rand: () => number,
): {
  readonly target: TrainingDrillTarget;
  readonly heroPosition: string;
  readonly openerPosition: string | null;
  readonly handClass: string;
  readonly familyId: StrategyFamilyId | null;
  readonly reasonKind: TrainingDrillReasonKind;
} {
  const positions = positionsForTableSize(tableSize);
  const rfiPositions = positions.filter((p) => p !== 'BB');
  const requestedTarget: TrainingDrillTarget =
    request.target && request.target !== 'auto'
      ? request.target
      : (['preflop_rfi', 'preflop_facing_open', 'preflop_facing_3bet'] as const)[
          Math.floor(rand() * 3)
        ]!;

  let heroPosition = request.focusPosition;
  let openerPosition: string | null = null;
  const target: TrainingDrillTarget = requestedTarget;

  if (target === 'preflop_rfi') {
    if (!heroPosition || !rfiPositions.includes(heroPosition)) {
      heroPosition = rfiPositions[Math.floor(rand() * rfiPositions.length)]!;
    }
  } else if (target === 'preflop_facing_open') {
    const facingCandidates = positions.filter((p) => p !== positions[0]);
    if (!heroPosition || !facingCandidates.includes(heroPosition)) {
      heroPosition = facingCandidates[Math.floor(rand() * facingCandidates.length)]!;
    }
    const heroIdx = positions.indexOf(heroPosition);
    const possibleOpeners = positions.slice(0, heroIdx);
    openerPosition = possibleOpeners[Math.floor(rand() * possibleOpeners.length)]!;
  } else {
    // preflop_facing_3bet: hero opened earlier, later seat 3-bets
    const heroCandidates = positions.slice(0, positions.length - 1);
    if (!heroPosition || !heroCandidates.includes(heroPosition)) {
      heroPosition = heroCandidates[Math.floor(rand() * heroCandidates.length)]!;
    }
    const heroIdx = positions.indexOf(heroPosition);
    const possible3Bettors = positions.slice(heroIdx + 1);
    openerPosition = possible3Bettors[Math.floor(rand() * possible3Bettors.length)]!;
  }

  let familyId: StrategyFamilyId | null = request.focusFamilyId ?? null;
  let handClass: string;
  let reasonKind: TrainingDrillReasonKind = request.focusFamilyId ? 'leak_gap' : 'spot_practice';

  if (familyId) {
    const fam = getStrategyFamily(familyId);
    const ctx = createStrategyContext({
      tableSize,
      stackDepthBb,
      decisionFamily: 'preflop_rfi',
      position: heroPosition === 'BB' ? 'BTN' : heroPosition,
    });
    const cutoff = getEstimatedBaselineCutoff(ctx, familyId);
    const idx =
      cutoff !== null
        ? Math.max(
            0,
            Math.min(
              fam.hands.length - 1,
              cutoff + Math.floor(rand() * 5) - 2,
            ),
          )
        : Math.floor(rand() * fam.hands.length);
    handClass = fam.hands[idx]!.handClass;
  } else if (target === 'preflop_facing_open' && tableSize === 6 && heroPosition === 'BTN' && rand() < 0.25) {
    // Include canonical study anchor spots cleanly alongside varied hands
    handClass = 'AKs';
    openerPosition = 'CO';
    familyId = 'suited_aces';
    reasonKind = 'baseline_edge';
  } else {
    const chosenFam = STRATEGY_FAMILIES[Math.floor(rand() * STRATEGY_FAMILIES.length)]!;
    familyId = chosenFam.id;
    const ctx = createStrategyContext({
      tableSize,
      stackDepthBb,
      decisionFamily: 'preflop_rfi',
      position: heroPosition === 'BB' ? 'BTN' : heroPosition,
    });
    const cutoff = getEstimatedBaselineCutoff(ctx, familyId);
    if (target === 'preflop_rfi' && cutoff !== null) {
      const idx = Math.max(
        0,
        Math.min(
          chosenFam.hands.length - 1,
          cutoff + Math.floor(rand() * 5) - 2,
        ),
      );
      handClass = chosenFam.hands[idx]!.handClass;
      reasonKind = 'baseline_edge';
    } else {
      const idx = Math.floor(rand() * Math.min(chosenFam.hands.length, 8));
      handClass = chosenFam.hands[idx]!.handClass;
    }
  }

  if (target === 'preflop_facing_3bet' && familyId) {
    handClass = openedHand(tableSize, stackDepthBb, heroPosition, familyId, handClass, rand);
  }

  return {
    target,
    heroPosition,
    openerPosition,
    handClass,
    familyId,
    reasonKind,
  };
}

function buildPreflopState(
  tableSize: StrategyTableSize,
  stackDepthBb: StrategyStackDepthBb,
  target: TrainingDrillTarget,
  heroPosition: string,
  openerPosition: string | null,
  heroCards: readonly [string, string],
  exerciseId: string,
): { readonly state: PokerState; readonly openerBetBb: number | null } {
  const positions = positionsForTableSize(tableSize);
  const heroIdx = positions.indexOf(heroPosition);
  const openerIdx = openerPosition ? positions.indexOf(openerPosition) : -1;
  // positions[0] is UTG (first after BB); BTN is at positions.length - 3 (or 0 in 2p, here 6 or 8)
  const btnIndex = positions.indexOf('BTN');
  const buttonSeat = btnIndex >= 0 ? btnIndex : 0;

  const rules = createGameRulesSnapshot({
    source: { kind: 'direct' },
    setup: { seatedPlayers: tableSize },
    definition: {
      schemaVersion: 'game-rules-definition/v2',
      variant: 'no_limit_texas_holdem',
      format: 'cash',
      tableSize: { minimumSeated: 2, maximumSeated: 10 },
      blinds: { smallBlindMilliBb: 500, bigBlindMilliBb: 1000, chipUnitMilliBb: 100 },
      ante: { type: 'none', amountMilliBb: 0 },
      straddle: { type: 'none' },
      collectionPolicy: { type: 'none' },
      recordedSettlementPolicy: { type: 'source_recorded_rake', rakeModel: 'unknown' },
    },
  });

  const startingStackMilliBb = stackDepthBb * 1000;
  const players = positions.map((pos, seat) => ({
    playerId: pos === heroPosition ? 'hero' : `seat-${pos.toLowerCase()}`,
    seat,
    startingStackMilliBb,
  }));

  let state = initializeRecordedHand({
    handId: exerciseId,
    rulesSnapshot: rules,
    buttonSeat,
    players,
  });

  const usedCards = new Set<string>(heroCards);
  if (usedCards.size !== 2 || !heroCards.every((c) => HOLDEM_DECK.includes(c))) {
    throw new RangeError('Invalid hero drill cards');
  }

  const otherIds = players
    .filter((p) => p.playerId !== 'hero')
    .map((p) => p.playerId);

  state = applyChance(state, {
    type: 'deal_hole',
    cardsByPlayer: { hero: [...heroCards] },
    hiddenPlayerIds: otherIds,
  });

  const act = (type: ActionType, amountToMilliBb: number | null = null) => {
    const actorId = state.actingPlayerId;
    if (!actorId) throw new RangeError('Unexpected missing acting player while setting up drill');
    state = applyAction(state, {
      schemaVersion: POKER_ACTION_SCHEMA_VERSION,
      playerId: actorId,
      type,
      amountToMilliBb,
    });
  };

  let openerBetBb: number | null = null;

  if (target === 'preflop_rfi') {
    for (let i = 0; i < heroIdx; i += 1) {
      act('fold');
    }
  } else if (target === 'preflop_facing_open') {
    for (let i = 0; i < heroIdx; i += 1) {
      if (i === openerIdx) {
        openerBetBb = 2.5;
        act('raise', 2500);
      } else {
        act('fold');
      }
    }
  } else {
    // preflop_facing_3bet: hero opens 2.5 bb, 3-bettor raises to 8.5 bb, everyone else folds
    for (let i = 0; i < positions.length; i += 1) {
      if (i === heroIdx) {
        act('raise', 2500);
      } else if (i === openerIdx) {
        openerBetBb = 8.5;
        act('raise', 8500);
      } else {
        act('fold');
      }
    }
    // Fold action back around up to Hero
    let guard = 0;
    while (state.actingPlayerId !== 'hero' && guard < 12) {
      act('fold');
      guard += 1;
    }
  }

  if (state.actingPlayerId !== 'hero') {
    throw new RangeError(`Drill setup expected hero (${heroPosition}) to act, got ${state.actingPlayerId}`);
  }

  return { state, openerBetBb };
}

function deriveRaisePresetsBb(
  target: TrainingDrillTarget,
  state: PokerState,
): readonly number[] {
  const legal = getLegalActionSpec(state);
  const bounds = legal.raise.available
    ? { min: legal.raise.minToMilliBb! / 1000, max: legal.raise.maxToMilliBb! / 1000 }
    : null;
  if (!bounds) return [];
  const rawCandidates =
    target === 'preflop_rfi'
      ? [2.2, 2.5, 3]
      : target === 'preflop_facing_open'
        ? [7, 8, 10]
        : [20, 22, 25];
  const valid = rawCandidates
    .map((v) => roundTenth(Math.min(bounds.max, Math.max(bounds.min, v))))
    .filter((v, idx, arr) => arr.indexOf(v) === idx);
  return valid;
}

/**
 * The answer a drill is graded against: the same solved preflop tables Review reads, asked about the
 * same actions, so the two never disagree.
 */
function computeBaselineMix(
  state: PokerState,
  tableSize: StrategyTableSize,
  stackDepthBb: StrategyStackDepthBb,
  heroPosition: string,
  heroCards: readonly [string, string],
  raisePresetsBb: readonly number[],
  poolStyle: PreflopPoolStyle,
): {
  readonly tier: 'estimated' | 'unavailable';
  readonly segments: readonly TrainingDrillMixSegment[];
} {
  const actions = preflopActionsFromState(state);
  // Hero's own decision; its type does not change the mix.
  actions.push({ positionLabel: heroPosition, type: 'fold' });
  const verdict = buildPreflopVerdict({
    actions,
    decisionIndex: actions.length - 1,
    seatCount: tableSize === 8 ? 8 : 6,
    stackBb: stackDepthBb,
    heroCards,
    poolStyle,
    format: 'cash_norake',
  });
  if (verdict.status !== 'ready') return { tier: 'unavailable', segments: [] };

  const raisePct = Math.round(verdict.mix.raise * 100);
  const callPct = Math.min(100 - raisePct, Math.round(verdict.mix.call * 100));
  const foldPct = 100 - raisePct - callPct;
  const segments: TrainingDrillMixSegment[] = [];
  if (foldPct > 0) {
    segments.push({ id: 'fold', action: 'fold', labelKind: 'fold', amountBb: null, pct: foldPct, tone: 'fold' });
  }
  if (callPct > 0) {
    segments.push({ id: 'call', action: 'call', labelKind: 'call', amountBb: null, pct: callPct, tone: 'call' });
  }
  if (raisePct > 0) {
    const size = raisePresetsBb[1] ?? raisePresetsBb[0] ?? 2.5;
    segments.push({ id: `raise-${size}`, action: 'raise', labelKind: 'raise', amountBb: size, pct: raisePct, tone: 'raise2' });
  }
  return { tier: 'estimated', segments };
}

export function generateTrainingDrill(
  request: TrainingDrillRequest = {},
): TrainingDrillExercise {
  const seed = Number.isInteger(request.seed) ? (request.seed as number) : 42;
  const tableSize: StrategyTableSize = request.tableSize === 8 ? 8 : 6;
  const stackDepthBb: StrategyStackDepthBb =
    request.stackDepthBb === 30 ||
    request.stackDepthBb === 40 ||
    request.stackDepthBb === 50 ||
    request.stackDepthBb === 60 ||
    request.stackDepthBb === 100
      ? request.stackDepthBb
      : 100;

  const rand = mulberry32(seed);
  const spot = pickSeededSpot(request, tableSize, stackDepthBb, rand);
  const heroCards = pickRandomCardsForHandClass(spot.handClass, rand);
  const handClass = preflopHandClassForCards(heroCards);
  const exerciseId = `drill-${seed}-${tableSize}m-${stackDepthBb}bb-${spot.target}-${spot.heroPosition}-${handClass}`;

  const { state, openerBetBb } = buildPreflopState(
    tableSize,
    stackDepthBb,
    spot.target,
    spot.heroPosition,
    spot.openerPosition,
    heroCards,
    exerciseId,
  );

  const legalSpec = getLegalActionSpec(state);
  const callEconomics = deriveActorCallEconomics(state, 'hero');
  const toCallBb = roundTenth(callEconomics.callCommitmentMilliBb / 1000);
  const potBeforeActionBb = roundTenth(state.potMilliBb / 1000);
  const potAfterCallBb = roundTenth(callEconomics.actorContestablePotAfterCallMilliBb / 1000);
  const requiredEquityPct =
    callEconomics.requiredRawEquity !== null
      ? roundTenth(callEconomics.requiredRawEquity * 100)
      : 0;
  const raisePresetsBb = deriveRaisePresetsBb(spot.target, state);
  const poolStyle: PreflopPoolStyle = request.poolStyle ?? 'standard';
  const baseline = computeBaselineMix(
    state,
    tableSize,
    stackDepthBb,
    spot.heroPosition,
    heroCards,
    raisePresetsBb,
    poolStyle,
  );
  const strategyContext = createStrategyContext({
    tableSize,
    stackDepthBb,
    decisionFamily: spot.target,
    position: spot.heroPosition,
    openerPosition: spot.openerPosition,
  });

  return deepFreeze({
    exerciseId,
    seed,
    tableSize,
    stackDepthBb,
    decisionFamily: spot.target,
    heroPosition: spot.heroPosition,
    openerPosition: spot.openerPosition,
    openerBetBb,
    playersBehind: playersBehindForPosition(tableSize, spot.heroPosition),
    heroCards,
    handClass,
    familyId: spot.familyId,
    pokerState: state,
    legalSpec,
    callEconomics,
    toCallBb,
    potBeforeActionBb,
    potAfterCallBb,
    requiredEquityPct,
    raisePresetsBb,
    baselineMix: baseline.segments,
    baselineTier: baseline.tier,
    strategyContext,
    reasonKind: spot.reasonKind,
  });
}
