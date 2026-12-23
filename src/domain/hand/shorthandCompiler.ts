import {
  HOLDEM_DECK,
  type EngineClient,
  type PokerState,
} from '../../engine-api';
import { formatNumber, type t as translateFn } from '../../i18n';
import {
  parseActionShorthandToken,
  validateActionShorthandToken,
  needsSize,
} from '../shorthand';
import type {
  EquityStreet,
  RecordedActionMeta,
  SavedHandPayload,
  TableRulesPresetId,
} from '../storage';
import type { RecordedStep } from './types';

export interface ShorthandCompileResult {
  readonly ok: true;
  readonly steps: readonly RecordedStep[];
  readonly pokerState: PokerState;
  readonly recordedActions: readonly RecordedActionMeta[];
  readonly actionCount: number;
  readonly boardCardCount: number;
}

export type ShorthandCompileErrorKind =
  | 'empty'
  | 'syntax'
  | 'bounds'
  | 'illegal_action'
  | 'board_timing'
  | 'card_in_hand'
  | 'board_count'
  | 'position_folded'
  | 'out_of_turn'
  | 'hand_closed';

export interface ShorthandCompileError {
  readonly ok: false;
  readonly failedToken: string;
  readonly message: string;
  readonly errorKind?: ShorthandCompileErrorKind;
  readonly minBb?: number;
  readonly maxBb?: number;
  readonly actorPosition?: string;
  readonly expectedCards?: number;
}

function roundTenthBb(milliBb: number): number {
  return Math.round((milliBb / 1000) * 10) / 10;
}

export function formatCompiledShorthandError(
  error: ShorthandCompileError,
  translate: typeof translateFn,
): string {
  const token = error.failedToken || '-';
  switch (error.errorKind) {
    case 'empty':
      return translate('recorder.shorthand.errEmpty');
    case 'syntax':
      if (/^\p{L}[\p{L}'’-]*$/u.test(token) && !needsSize(token) && !/^(?:10|[2-9tjqka]){2}[so]?$/i.test(token)) {
        return translate('recorder.shorthand.errUnknownWord', { token });
      }
      if (needsSize(token)) return translate('recorder.shorthand.errNeedsSize', { token });
      if (/^(?:10|[2-9tjqka]){2}[so]?$/i.test(token)) return translate('recorder.shorthand.errNeedsSuits', { token });
      return error.failedToken || translate('recorder.shorthand.errToken');
    case 'card_in_hand':
      return translate('recorder.shorthand.errCardInHand', { token });
    case 'bounds':
      return translate('recorder.shorthand.errBounds', {
        token,
        min: formatNumber(error.minBb ?? 0, { maximumFractionDigits: 1 }),
        max: formatNumber(error.maxBb ?? 0, { maximumFractionDigits: 1 }),
      });
    case 'board_timing':
      return error.actorPosition
        ? translate('recorder.shorthand.errStillToAct', { position: error.actorPosition })
        : translate('recorder.shorthand.errBoardTiming');
    case 'board_count':
      return translate('recorder.shorthand.errBoardCount', {
        count: formatNumber(error.expectedCards ?? 0),
      });
    case 'position_folded':
      return translate('recorder.shorthand.errFolded', {
        position: error.actorPosition ?? token,
      });
    case 'out_of_turn':
      return translate('recorder.shorthand.errOutOfTurn', {
        position: error.actorPosition ?? token,
      });
    case 'hand_closed':
    case 'illegal_action':
      return translate('recorder.shorthand.errIllegalToken', { token });
    default:
      return error.message;
  }
}

export function createInitialDealtHandState(
  engine: EngineClient,
  options: {
    readonly handId: string;
    readonly seatCount: 6 | 8;
    readonly startingStackBb: number;
    readonly heroSeatIndex: number;
    readonly heroCards: readonly [string, string];
  },
): PokerState {
  const rulesRes = engine.sync.createGameRulesSnapshot({
    source: { kind: 'direct' },
    setup: { seatedPlayers: options.seatCount },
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
  if (!rulesRes.ok) {
    throw new Error(rulesRes.error.message);
  }

  const startingStackMilliBb = options.startingStackBb * 1000;
  const clampedHeroSeat =
    ((options.heroSeatIndex % options.seatCount) + options.seatCount) % options.seatCount;
  const players = Array.from({ length: options.seatCount }, (_, seat) => ({
    playerId: seat === clampedHeroSeat ? 'hero' : `seat-${seat}`,
    seat,
    startingStackMilliBb,
  }));

  const initRes = engine.sync.initializeRecordedHand({
    handId: options.handId,
    rulesSnapshot: rulesRes.data,
    buttonSeat: 0,
    players,
  });
  if (!initRes.ok) {
    throw new Error(initRes.error.message);
  }

  const deck = [...HOLDEM_DECK];
  const [c0, c1] = options.heroCards;
  const safeCards: readonly [string, string] =
    c0 !== c1 && deck.includes(c0) && deck.includes(c1)
      ? options.heroCards
      : [deck[0] ?? 'As', deck[1] ?? 'Kd'];

  const otherIds = players.filter((p) => p.playerId !== 'hero').map((p) => p.playerId);
  const dealRes = engine.sync.applyChance(initRes.data, {
    type: 'deal_hole',
    cardsByPlayer: { hero: safeCards },
    hiddenPlayerIds: otherIds,
  });
  if (!dealRes.ok) {
    throw new Error(dealRes.error.message);
  }
  return dealRes.data;
}

/** A bet of this share of the pot, no smaller than the least bet and no larger than the stack. */
function betOfPot(
  potMilliBb: number,
  share: number,
  legal: { readonly bet: { readonly minToMilliBb: number | null }; readonly allIn: { readonly amountToMilliBb: number | null } },
): number {
  const size = Math.max(Math.round((potMilliBb * share) / 100) * 100, legal.bet.minToMilliBb ?? 0);
  return Math.min(size, legal.allIn.amountToMilliBb ?? size);
}

/** A raise to this many times the bet it raises, no smaller than the least raise and no larger than the stack. */
function raiseOfTimes(
  currentBetMilliBb: number,
  times: number,
  legal: { readonly raise: { readonly minToMilliBb: number | null }; readonly allIn: { readonly amountToMilliBb: number | null } },
): number {
  const size = Math.max(Math.round((currentBetMilliBb * times) / 100) * 100, legal.raise.minToMilliBb ?? 0);
  return Math.min(size, legal.allIn.amountToMilliBb ?? size);
}

/** "MP" names one seat only at a six-handed table, the one before the cutoff. */
export function seatLabelAt(position: string, seatCount: number): string {
  return position === 'MP' && seatCount === 6 ? 'HJ' : position;
}

/**
 * Compiles validated shorthand tokens onto a dealt initial PokerState.
 * Shared single authority for Hand Recorder and Game Night quick hand capture.
 */
export function compileShorthandTokensToState(
  engine: EngineClient,
  baseState: PokerState,
  tokens: readonly string[],
): ShorthandCompileResult | ShorthandCompileError {
  if (tokens.length === 0) {
    return {
      ok: false,
      failedToken: '',
      message: 'Empty shorthand line',
      errorKind: 'empty',
    };
  }

  for (const tok of tokens) {
    const validRes = validateActionShorthandToken(tok);
    if (!validRes.valid) {
      return { ok: false, failedToken: tok, message: tok, errorKind: 'syntax' };
    }
  }

  let cur = baseState;
  const parsedSteps: RecordedStep[] = [];
  const recordedActions: RecordedActionMeta[] = [];
  let stagedCards: string[] = [];
  const spoke = new Set<string>();

  const applyActionStep = (
    step: Extract<RecordedStep, { kind: 'action' }>,
    rawTok = '',
  ): ShorthandCompileError | null => {
    const actor = cur.players.find((p) => p.playerId === step.playerId);
    spoke.add(step.playerId);
    const legalBefore = engine.sync.legalActions(cur);
    const nextRes = engine.sync.applyAction(cur, {
      schemaVersion: 'poker-action/v1',
      playerId: step.playerId,
      type: step.type,
      amountToMilliBb: step.amountToMilliBb,
    });
    if (!nextRes.ok) {
      if (legalBefore.ok) {
        const leg = legalBefore.data;
        if (step.type === 'bet' && leg.bet.available && leg.bet.minToMilliBb !== null) {
          const maxM = leg.allIn.amountToMilliBb ?? leg.bet.maxToMilliBb ?? leg.bet.minToMilliBb;
          return {
            ok: false,
            failedToken: rawTok,
            message: nextRes.error.message,
            errorKind: 'bounds',
            minBb: roundTenthBb(leg.bet.minToMilliBb),
            maxBb: roundTenthBb(maxM),
          };
        }
        if (step.type === 'raise' && leg.raise.available && leg.raise.minToMilliBb !== null) {
          const maxM = leg.allIn.amountToMilliBb ?? leg.raise.maxToMilliBb ?? leg.raise.minToMilliBb;
          return {
            ok: false,
            failedToken: rawTok,
            message: nextRes.error.message,
            errorKind: 'bounds',
            minBb: roundTenthBb(leg.raise.minToMilliBb),
            maxBb: roundTenthBb(maxM),
          };
        }
      }
      return {
        ok: false,
        failedToken: rawTok,
        message: nextRes.error.message,
        errorKind: 'illegal_action',
        actorPosition: actor?.position,
      };
    }
    recordedActions.push({
      seq: recordedActions.length + 1,
      street: cur.street as EquityStreet,
      playerId: step.playerId,
      seatIndex: actor?.seat ?? 0,
      positionLabel: actor?.position ?? '',
      isHero: step.playerId === 'hero',
      type: step.type,
      ...(step.amountToMilliBb !== null ? { amountMilliBb: step.amountToMilliBb } : {}),
      ...(step.approximate ? { approximate: true } : {}),
    });
    parsedSteps.push(step);
    cur = nextRes.data;
    return null;
  };

  const flushBoardIfReady = (tok = ''): ShorthandCompileError | null => {
    if (stagedCards.length === 0) return null;
    if (cur.phase !== 'chance' || !cur.pendingChance || cur.pendingChance.type === 'deal_hole') {
      return {
        ok: false,
        failedToken: tok || stagedCards.join(' '),
        message: 'Board cards appeared while betting is still open',
        errorKind: 'board_timing',
        actorPosition: cur.players.find((p) => p.playerId === cur.actingPlayerId)?.position,
      };
    }
    if (stagedCards.length !== cur.pendingChance.cardCount) {
      return {
        ok: false,
        failedToken: tok || stagedCards.join(' '),
        message: `Expected ${cur.pendingChance.cardCount} board cards for ${cur.pendingChance.type}`,
        errorKind: 'board_count',
        expectedCards: cur.pendingChance.cardCount,
      };
    }
    const mine = cur.players.find((p) => p.playerId === 'hero')?.holeCards;
    const clash = Array.isArray(mine) ? stagedCards.find((card) => mine.includes(card)) : undefined;
    if (clash) return { ok: false, failedToken: clash, message: clash, errorKind: 'card_in_hand' };
    const nextRes = engine.sync.applyChance(cur, {
      type: cur.pendingChance.type,
      cards: stagedCards,
    });
    if (!nextRes.ok) {
      return {
        ok: false,
        failedToken: tok || stagedCards.join(' '),
        message: nextRes.error.message,
        errorKind: 'illegal_action',
      };
    }
    parsedSteps.push({
      kind: 'chance',
      chanceType: cur.pendingChance.type,
      cards: [...stagedCards],
    });
    cur = nextRes.data;
    stagedCards = [];
    return null;
  };

  // Nobody says "the blinds fold" before the flop: whoever is still to speak when the board comes, folds.
  const closePreflop = (tok: string): ShorthandCompileError | null => {
    while (cur.phase === 'betting' && cur.street === 'preflop' && cur.actingPlayerId && !spoke.has(cur.actingPlayerId)) {
      const legalRes = engine.sync.legalActions(cur);
      if (!legalRes.ok) return null;
      const err = applyActionStep(
        {
          kind: 'action',
          playerId: legalRes.data.playerId,
          type: legalRes.data.check.available ? 'check' : 'fold',
          amountToMilliBb: null,
          approximate: false,
        },
        tok,
      );
      if (err) return err;
    }
    return null;
  };

  // New cards with no bet to answer: whoever was not mentioned checked, there was nothing else to do.
  const closeUnbetStreet = (tok: string): ShorthandCompileError | null => {
    const street = cur.street;
    while (cur.phase === 'betting' && cur.street === street && cur.actingPlayerId) {
      const legalRes = engine.sync.legalActions(cur);
      if (!legalRes.ok || !legalRes.data.check.available) return null;
      const err = applyActionStep(
        { kind: 'action', playerId: legalRes.data.playerId, type: 'check', amountToMilliBb: null, approximate: false },
        tok,
      );
      if (err) return err;
    }
    return null;
  };

  for (const [index, tok] of tokens.entries()) {
    const parsed = parseActionShorthandToken(tok);
    if (!parsed.ok) {
      return { ok: false, failedToken: tok, message: tok, errorKind: 'syntax' };
    }

    if ((parsed.kind === 'street_sep' || parsed.kind === 'board_cards') && spoke.size > 0) {
      const err = closePreflop(tok);
      if (err) return err;
    }
    if (parsed.kind === 'board_cards' && cur.street !== 'preflop' && stagedCards.length === 0) {
      const err = closeUnbetStreet(tok);
      if (err) return err;
    }

    if (parsed.kind === 'hero_seat') {
      if (cur.players.find((p) => p.playerId === 'hero')?.position === seatLabelAt(parsed.position, cur.players.length)) continue;
      return { ok: false, failedToken: parsed.position, message: tok, errorKind: 'illegal_action' };
    }

    if (parsed.kind === 'street_sep') {
      if (stagedCards.length > 0) {
        const err = flushBoardIfReady(tok);
        if (err) return err;
      }
      continue;
    }

    if (parsed.kind === 'board_cards') {
      stagedCards.push(...parsed.cards);
      if (
        cur.phase === 'chance' &&
        cur.pendingChance &&
        cur.pendingChance.type !== 'deal_hole' &&
        stagedCards.length === cur.pendingChance.cardCount
      ) {
        const err = flushBoardIfReady(tok);
        if (err) return err;
      }
      continue;
    }

    if (stagedCards.length > 0) {
      const err = flushBoardIfReady(tok);
      if (err) return err;
    }

    if (parsed.kind === 'position') {
      const target = cur.players.find((p) =>
        parsed.position === 'hero' ? p.playerId === 'hero' : p.position === seatLabelAt(parsed.position, cur.players.length),
      );
      if (!target) {
        return { ok: false, failedToken: tok, message: tok, errorKind: 'out_of_turn', actorPosition: parsed.position };
      }
      if (target.folded) {
        return {
          ok: false,
          failedToken: tok,
          message: `${parsed.position} already folded earlier in this hand`,
          errorKind: 'position_folded',
          actorPosition: parsed.position,
        };
      }
      let guard = 0;
      while (cur.phase === 'betting' && cur.actingPlayerId !== target.playerId) {
        if (guard >= cur.players.length) {
          return {
            ok: false,
            failedToken: tok,
            message: `${parsed.position} cannot act here (out of turn)`,
            errorKind: 'out_of_turn',
            actorPosition: parsed.position,
          };
        }
        guard += 1;
        const legalRes = engine.sync.legalActions(cur);
        if (!legalRes.ok) {
          return { ok: false, failedToken: tok, message: legalRes.error.message, errorKind: 'illegal_action' };
        }
        const legal = legalRes.data;
        const autoType = legal.fold.available
          ? 'fold'
          : legal.check.available
            ? 'check'
            : null;
        if (!autoType) {
          return {
            ok: false,
            failedToken: tok,
            message: `${parsed.position} cannot act here (facing action earlier)`,
            errorKind: 'out_of_turn',
            actorPosition: parsed.position,
          };
        }
        const err = applyActionStep({
          kind: 'action',
          playerId: legal.playerId,
          type: autoType,
          amountToMilliBb: null,
          approximate: false,
        }, tok);
        if (err) return err;
      }
      if (cur.phase !== 'betting' || cur.actingPlayerId !== target.playerId) {
        return {
          ok: false,
          failedToken: tok,
          message: `${parsed.position} cannot act here (hand or street already closed)`,
          errorKind: 'out_of_turn',
          actorPosition: parsed.position,
        };
      }
      continue;
    }

    if (cur.phase !== 'betting' || !cur.actingPlayerId) {
      return { ok: false, failedToken: tok, message: tok, errorKind: 'hand_closed' };
    }

    if (parsed.kind === 'fold_rest') {
      // "everyone else folds, co calls": the seat named next is not one of them.
      const next = parseActionShorthandToken(tokens[index + 1] ?? '');
      if (next.ok && next.kind === 'position') continue;
      while (cur.phase === 'betting' && cur.actingPlayerId) {
        const open = engine.sync.legalActions(cur);
        if (!open.ok || open.data.check.available) break;
        const err = applyActionStep(
          { kind: 'action', playerId: open.data.playerId, type: 'fold', amountToMilliBb: null, approximate: false },
          tok,
        );
        if (err) return err;
      }
      continue;
    }

    const legalRes = engine.sync.legalActions(cur);
    if (!legalRes.ok) {
      return { ok: false, failedToken: tok, message: legalRes.error.message, errorKind: 'illegal_action' };
    }
    const legal = legalRes.data;

    let step: Extract<RecordedStep, { kind: 'action' }>;
    if (
      parsed.kind === 'fold' ||
      parsed.kind === 'check' ||
      parsed.kind === 'call' ||
      parsed.kind === 'all_in'
    ) {
      step = {
        kind: 'action',
        playerId: legal.playerId,
        type: parsed.kind,
        amountToMilliBb: null,
        approximate: false,
      };
    } else {
      // A share of the pot is a remembered size, so it is rounded to a tenth and marked approximate.
      const size =
        parsed.kind === 'bet_share'
          ? { kind: 'bet' as const, approximate: true, amountMilliBb: betOfPot(cur.potMilliBb, parsed.share, legal) }
          : parsed.kind === 'raise_times'
            ? { kind: 'raise' as const, approximate: false, amountMilliBb: raiseOfTimes(cur.currentBetMilliBb, parsed.times, legal) }
            : parsed.kind === 'bet' && cur.street === 'preflop'
              ? { ...parsed, kind: 'raise' as const }
              : parsed;
      const isAllInExact =
        legal.allIn.available &&
        legal.allIn.amountToMilliBb !== null &&
        size.amountMilliBb === legal.allIn.amountToMilliBb;
      step = isAllInExact
        ? {
            kind: 'action',
            playerId: legal.playerId,
            type: 'all_in',
            amountToMilliBb: null,
            approximate: size.approximate,
          }
        : {
            kind: 'action',
            playerId: legal.playerId,
            type: size.kind,
            amountToMilliBb: size.amountMilliBb,
            approximate: size.approximate,
          };
    }

    const err = applyActionStep(step, tok);
    if (err) return err;
  }

  if (stagedCards.length > 0) {
    const err = flushBoardIfReady();
    if (err) return err;
  }

  return {
    ok: true,
    steps: parsedSteps,
    pokerState: cur,
    recordedActions,
    actionCount: recordedActions.length,
    boardCardCount: cur.board.length,
  };
}

export function buildSavedHandPayloadFromCompiled(input: {
  readonly handId: string;
  readonly tablePreset: TableRulesPresetId;
  readonly unitLabel: 'bb' | '₪';
  readonly seatCount: 6 | 8;
  readonly startingStackBb: number;
  readonly heroSeatIndex: number;
  readonly heroCards: readonly [string, string];
  readonly shorthandLine: string;
  readonly compiled: ShorthandCompileResult;
  readonly handNote?: string;
}): SavedHandPayload {
  const heroPlayer = input.compiled.pokerState.players.find((p) => p.playerId === 'hero');
  const trimmedNote = input.handNote?.trim();
  return {
    handId: input.handId,
    tablePreset: input.tablePreset,
    unitLabel: input.unitLabel,
    seatCount: input.seatCount,
    startingStackBb: input.startingStackBb,
    heroPlayerId: 'hero',
    heroSeat: heroPlayer?.seat ?? input.heroSeatIndex,
    heroPositionLabel: heroPlayer?.position ?? 'BTN',
    heroCards: [input.heroCards[0], input.heroCards[1]],
    pokerState: input.compiled.pokerState,
    recordedActions: [...input.compiled.recordedActions],
    heroNotes: [],
    shorthandLine: input.shorthandLine,
    savedKind: input.compiled.pokerState.terminal.isTerminal
      ? 'completed_hand'
      : 'mid_hand_spot',
    ...(trimmedNote ? { handNote: trimmedNote } : {}),
  };
}
