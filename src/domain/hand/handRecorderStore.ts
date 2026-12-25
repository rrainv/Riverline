import type { RecordedSeatCount } from '../storage/types';
import { RECORDED_SEAT_COUNTS, toRecordedSeatCount } from '../storage/types';
import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { t } from '../../i18n';
import { activeTourSignal, emitTourEvent } from '../onboarding/onboardingPrefs';
import {
  getSharedEngineClient,
  HOLDEM_DECK,
  type ActorCallEconomics,
  type EngineClient,
  type GameRulesSnapshot,
  type LegalActionSpec,
  type PokerState,
} from '../../engine-api';
import {
  parseActionShorthandToken,
  plainWordsToShorthand,
  tokenizeActionShorthandLine,
} from '../shorthand';
import {
  compileShorthandTokensToState,
  findUnread,
  seatLabelAt,
  type ShorthandCompileError,
} from './shorthandCompiler';
import { activeGameSettingsSignal } from '../gameSettings';
import {
  getDefaultStudyRepository,
  type EquityStreet,
  type HeroDecisionNote,
  type RecordedActionMeta,
  type SavedHandPayload,
  type SavedHandRecord,
  type StudyRepository,
  type TableRulesPresetId,
  type ThinkingReasonId,
} from '../storage';
import { createSaveOnce } from '../storage/saveOnce';
import { RECORDER_BLIND_PRESETS } from './types';
import type {
  ImportedHand,
  AvailableSeatPosition,
  HandRecorderStore,
  RecordedStep,
  RecorderAnteMode,
  RecorderBlindPreset,
  RecorderHandSnapshot,
  RecorderInputMode,
  RecorderLadderOption,
  RecorderPresetId,
  RecorderSideTab,
  TablePresetSpec,
  TicketChoiceId,
} from './types';

export const TABLE_PRESETS: Readonly<Record<TableRulesPresetId, TablePresetSpec>> = {
  six_max_100bb: {
    id: 'six_max_100bb',
    unitLabel: 'bb',
    defaultSeatCount: 6,
    allowedSeats: RECORDED_SEAT_COUNTS,
    startingStackBb: 100,
  },
  home_game_50bb: {
    id: 'home_game_50bb',
    unitLabel: '₪',
    defaultSeatCount: 6,
    allowedSeats: RECORDED_SEAT_COUNTS,
    startingStackBb: 50,
  },
};

const DEFAULT_HERO_CARDS: readonly [string, string] = ['As', 'Kd'];

let handSequence = 0;

function nextHandId(): string {
  handSequence += 1;
  return `hand-rec-${handSequence}`;
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function snapToHalfOrTenth(value: number): number {
  return Math.round(value * 2) / 2;
}

function formatCompactAmount(milliBb: number): string {
  const units = milliBb / 1000;
  return Number.isInteger(units) ? String(units) : String(roundToTenth(units));
}

function actionStepToToken(step: Extract<RecordedStep, { kind: 'action' }>): string {
  if (step.type === 'fold') return 'f';
  if (step.type === 'check') return 'x';
  if (step.type === 'call') return 'c';
  if (step.type === 'all_in') return 'allin';
  const verb = step.type === 'bet' ? 'b' : 'r';
  const approx = step.approximate ? '~' : '';
  const amt = step.amountToMilliBb !== null ? formatCompactAmount(step.amountToMilliBb) : '0';
  return `${verb}${approx}${amt}`;
}

function stepsToShorthandTokens(steps: readonly RecordedStep[]): string[] {
  const out: string[] = [];
  for (const step of steps) {
    if (step.kind === 'action') {
      out.push(actionStepToToken(step));
    } else if (step.kind === 'chance') {
      out.push('/');
      out.push(step.cards.join(''));
    }
  }
  return out;
}

function pickInitialBoardFallbackCards(
  seatCount: number,
  heroCards: readonly [string, string],
): readonly [string, string] {
  const deck = [...HOLDEM_DECK];
  const cardA = heroCards[0];
  const cardB = heroCards[1];
  if (cardA !== cardB && deck.includes(cardA) && deck.includes(cardB)) {
    return heroCards;
  }
  const available = deck.filter((c) => seatCount > 0 && c !== cardA);
  return [available[0] ?? 'As', available[1] ?? 'Kd'];
}

export interface CreateHandRecorderStoreOptions {
  readonly engine?: EngineClient;
  readonly repository?: StudyRepository;
  readonly autoLoadSaved?: boolean;
  readonly initialPreset?: RecorderPresetId;
}

/**
 * What the line says about hero, taken out of it: two own cards told before the flop ("hero has AsKd",
 * "I call with KhQh") and the seat ("on the button"). Cards after another seat's name are not hero's.
 */
function takeHeroFacts(tokens: readonly string[]): {
  readonly tokens: readonly string[];
  readonly heroCards: readonly [string, string] | null;
  readonly position: string | null;
} {
  const kinds = tokens.map((token) => {
    const parsed = parseActionShorthandToken(token);
    return parsed.ok ? parsed : null;
  });
  const seat = kinds.find((k) => k?.kind === 'hero_seat');
  const flopAt = tokens.indexOf('/');
  const preflopEnd = flopAt < 0 ? tokens.length : flopAt;
  const drop = new Set<number>(kinds.flatMap((k, i) => (k?.kind === 'hero_seat' ? [i] : [])));
  let heroCards: readonly [string, string] | null = null;
  let speaker = 'hero';
  for (let i = 0; i < preflopEnd && !heroCards; i += 1) {
    const kind = kinds[i];
    if (kind?.kind === 'position') speaker = kind.position;
    if (kind?.kind !== 'board_cards') continue;
    let end = i;
    const run: string[] = [];
    for (let k = kinds[end]; end < preflopEnd && k?.kind === 'board_cards'; k = kinds[++end]) run.push(...k.cards);
    const [a, b] = run;
    if (run.length === 2 && a && b && a !== b && speaker === 'hero') {
      heroCards = [a, b];
      for (let j = i; j < end; j += 1) drop.add(j);
    }
    i = end - 1;
  }
  if (drop.size === 0) return { tokens, heroCards: null, position: null };
  const left = tokens.filter((_, i) => !drop.has(i));
  const kindsLeft = kinds.filter((_, i) => !drop.has(i));
  // "hero AsKd, co opens" only introduces hero; "hero AsKd raises" is also hero's turn.
  const acts = (i: number) => {
    const next = kindsLeft[i + 1];
    return next !== undefined && next !== null && !['position', 'together', 'both', 'street_sep', 'fold_rest', 'lead'].includes(next.kind);
  };
  return {
    tokens: left.filter((token, i) => token !== 'hero' || acts(i)),
    heroCards,
    position: seat?.kind === 'hero_seat' ? seat.position : null,
  };
}

export function createHandRecorderStore(
  options: CreateHandRecorderStoreOptions = {},
): HandRecorderStore {
  const engine = options.engine ?? getSharedEngineClient();
  const repository = options.repository ?? getDefaultStudyRepository();

  const gs = activeGameSettingsSignal.value;
  const initialTablePreset: TableRulesPresetId =
    gs.currencyUnit === '₪' ? 'home_game_50bb' : 'six_max_100bb';
  const presetDefaultStack = initialTablePreset === 'home_game_50bb' ? 50 : 100;
  const initialSeatCount = toRecordedSeatCount(gs.tableSize);
  const initialStackOverride =
    gs.defaultStackBb !== presetDefaultStack
      ? Math.max(30, Math.min(200, Math.round(gs.defaultStackBb)))
      : null;
  const initialAnteMode: RecorderAnteMode =
    gs.anteMode === 'bb_ante'
      ? 'bb_ante_1'
      : gs.anteMode === 'per_seat'
        ? 'per_player_0_2'
        : 'none';

  const tablePresetSignal: Signal<TableRulesPresetId> = signal(initialTablePreset);
  const seatCountSignal: Signal<RecordedSeatCount> = signal(initialSeatCount);
  const startingStackOverrideBbSignal: Signal<number | null> = signal(initialStackOverride);
  const seatStackOverridesBbSignal: Signal<Readonly<Record<number, number>>> = signal({});
  const anteModeSignal: Signal<RecorderAnteMode> = signal(initialAnteMode);
  const blindPresetSignal: Signal<RecorderBlindPreset> = signal('0.5/1');
  const quickTapVillainsSignal: Signal<boolean> = signal(true);
  const heroSeatIndexSignal: Signal<number> = signal(0);
  const heroCardsSignal: Signal<readonly [string, string]> = signal(DEFAULT_HERO_CARDS);
  const stepsSignal: Signal<readonly RecordedStep[]> = signal([]);
  const heroNotesSignal: Signal<readonly HeroDecisionNote[]> = signal([]);

  const inputModeSignal: Signal<RecorderInputMode> = signal('tap');
  const activeSideTabSignal: Signal<RecorderSideTab> = signal('record');
  const selectedTicketSignal: Signal<TicketChoiceId | undefined> = signal(undefined);
  const selectedSizeIdSignal: Signal<'s1' | 's2' | 's3'> = signal('s2');
  const sizeOverridesSignal: Signal<Partial<Record<'s1' | 's2' | 's3', number>>> = signal({});
  const approximateSizeSignal: Signal<boolean> = signal(false);
  const pendingBoardCardsSignal: Signal<readonly string[]> = signal([]);

  const shorthandTokensSignal: Signal<readonly string[]> = signal([]);
  const shorthandDraftSignal: Signal<string> = signal('');
  const shorthandErrorSignal: Signal<string | null> = signal(null);
  const shorthandErrorDetailSignal: Signal<ShorthandCompileError | null> = signal(null);

  const selectedNoteActionSeqSignal: Signal<number | null> = signal(null);
  const handNoteSignal: Signal<string> = signal('');
  const savedHandsSignal: Signal<readonly SavedHandRecord[]> = signal([]);
  const linkedNightSessionIdSignal: Signal<string | null> = signal(null);
  const linkedNightTitleSignal: Signal<string | null> = signal(null);
  const handIdSignal: Signal<string> = signal(nextHandId());
  /** The hand being edited came from the sandbox, a duel or an orbit: it stays out of Observed Play. */
  let simulatedHand = false;
  /** The stakes named for this hand, as their shorthand code. */
  let stakesSaid: string | null = null;

  const rulesCache = new Map<string, GameRulesSnapshot>();

  function getRulesSnapshot(seatCount: RecordedSeatCount, anteMode: RecorderAnteMode): GameRulesSnapshot {
    const cacheKey = `${seatCount}:${anteMode}`;
    const cached = rulesCache.get(cacheKey);
    if (cached) return cached;
    const ante =
      anteMode === 'bb_ante_1'
        ? ({ type: 'big_blind', amountMilliBb: 1000 } as const)
        : anteMode === 'per_player_0_2'
          ? ({ type: 'per_player', amountMilliBb: 200 } as const)
          : ({ type: 'none', amountMilliBb: 0 } as const);
    const res = engine.sync.createGameRulesSnapshot({
      source: { kind: 'direct' },
      setup: { seatedPlayers: seatCount },
      definition: {
        schemaVersion: 'game-rules-definition/v2',
        variant: 'no_limit_texas_holdem',
        format: 'cash',
        tableSize: { minimumSeated: 2, maximumSeated: 10 },
        blinds: { smallBlindMilliBb: 500, bigBlindMilliBb: 1000, chipUnitMilliBb: 100 },
        ante,
        straddle: { type: 'none' },
        collectionPolicy: { type: 'none' },
        recordedSettlementPolicy: { type: 'source_recorded_rake', rakeModel: 'unknown' },
      },
    });
    if (!res.ok) {
      throw new Error(res.error.message);
    }
    rulesCache.set(cacheKey, res.data);
    return res.data;
  }

  function createDealtInitialState(
    seatCount: RecordedSeatCount,
    heroSeat: number,
    heroCards: readonly [string, string],
    handId: string,
  ): PokerState {
    const rulesSnapshot = getRulesSnapshot(seatCount, anteModeSignal.value);
    const clampedHeroSeat = ((heroSeat % seatCount) + seatCount) % seatCount;
    const seatOverrides = seatStackOverridesBbSignal.value;
    const defaultStackBb = startingStackBbSignal.value;
    const players = Array.from({ length: seatCount }, (_, seat) => {
      const seatStackBb = seatOverrides[seat] ?? defaultStackBb;
      // Tenths of a big blind: a real hand rarely starts on a whole number.
      const startingStackMilliBb = Math.max(10, Math.min(5000, Math.round(seatStackBb * 10))) * 100;
      return {
        playerId: seat === clampedHeroSeat ? 'hero' : `seat-${seat}`,
        seat,
        startingStackMilliBb,
      };
    });
    const initRes = engine.sync.initializeRecordedHand({
      handId,
      rulesSnapshot,
      buttonSeat: 0,
      players,
    });
    if (!initRes.ok) {
      throw new Error(initRes.error.message);
    }
    const safeCards = pickInitialBoardFallbackCards(seatCount, heroCards);
    const otherIds = players
      .filter((p) => p.playerId !== 'hero')
      .map((p) => p.playerId);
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

  function replayStepsOntoState(
    baseState: PokerState,
    steps: readonly RecordedStep[],
  ): {
    readonly ok: true;
    readonly state: PokerState;
    readonly actions: readonly RecordedActionMeta[];
  } | {
    readonly ok: false;
    readonly error: string;
    readonly failedIndex: number;
  } {
    let cur = baseState;
    const actions: RecordedActionMeta[] = [];

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i]!;
      if (step.kind === 'action') {
        const actor = cur.players.find((p) => p.playerId === step.playerId);
        const res = engine.sync.applyAction(cur, {
          schemaVersion: 'poker-action/v1',
          playerId: step.playerId,
          type: step.type,
          amountToMilliBb: step.amountToMilliBb,
        });
        if (!res.ok) {
          return { ok: false, error: res.error.message, failedIndex: i };
        }
        actions.push({
          seq: actions.length + 1,
          street: cur.street as EquityStreet,
          playerId: step.playerId,
          seatIndex: actor?.seat ?? 0,
          positionLabel: actor?.position ?? '',
          isHero: step.playerId === 'hero',
          type: step.type,
          ...(step.amountToMilliBb !== null ? { amountMilliBb: step.amountToMilliBb } : {}),
          ...(step.approximate ? { approximate: true } : {}),
        });
        cur = res.data;
      } else if (step.kind === 'chance') {
        const res = engine.sync.applyChance(cur, {
          type: step.chanceType,
          cards: step.cards,
        });
        if (!res.ok) {
          return { ok: false, error: res.error.message, failedIndex: i };
        }
        cur = res.data;
      } else {
        const revealRes = engine.sync.applyPrivateReveal(cur, {
          playerId: step.playerId,
          cards: step.cards,
        });
        if (!revealRes.ok) {
          return { ok: false, error: revealRes.error.message, failedIndex: i };
        }
        cur = revealRes.data;
        if (cur.phase === 'showdown' && cur.showdown.status === 'ready') {
          const settled = engine.sync.resolveShowdown(cur);
          if (!settled.ok) {
            return { ok: false, error: settled.error.message, failedIndex: i };
          }
          cur = settled.data;
        }
      }
    }

    return { ok: true, state: cur, actions };
  }

  const unitLabelSignal: ReadonlySignal<'bb' | '₪'> = computed(
    () => TABLE_PRESETS[tablePresetSignal.value].unitLabel,
  );

  const startingStackBbSignal: ReadonlySignal<number> = computed(
    () => startingStackOverrideBbSignal.value ?? TABLE_PRESETS[tablePresetSignal.value].startingStackBb,
  );

  const handSnapshotSignal: ReadonlySignal<RecorderHandSnapshot> = computed(() => {
    const seatCount = seatCountSignal.value;
    const heroSeat = heroSeatIndexSignal.value;
    const heroCards = heroCardsSignal.value;
    const steps = stepsSignal.value;
    const handId = handIdSignal.value;

    const baseState = createDealtInitialState(seatCount, heroSeat, heroCards, handId);
    const availablePositions: AvailableSeatPosition[] = baseState.players
      .map((p) => ({ seatIndex: p.seat, position: p.position }));

    const replayed = replayStepsOntoState(baseState, steps);
    const pokerState = replayed.ok ? replayed.state : baseState;
    const recordedActions = replayed.ok ? replayed.actions : [];

    let legalActions: LegalActionSpec | null = null;
    let callEconomics: ActorCallEconomics | null = null;
    if (pokerState.phase === 'betting' && pokerState.actingPlayerId) {
      const legalRes = engine.sync.legalActions(pokerState);
      if (legalRes.ok) {
        legalActions = legalRes.data;
        const econRes = engine.sync.actorCallEconomics(pokerState, legalActions.playerId);
        if (econRes.ok) {
          callEconomics = econRes.data;
        }
      }
    }

    const deadCardSet = new Set<string>(heroCards);
    for (const c of pokerState.board) deadCardSet.add(c);
    for (const p of pokerState.players) {
      if (Array.isArray(p.holeCards)) {
        for (const c of p.holeCards) deadCardSet.add(c);
      }
    }

    const derivedTokens = stepsToShorthandTokens(steps);

    return {
      pokerState,
      recordedActions,
      legalActions,
      callEconomics,
      availablePositions,
      shorthandLine: derivedTokens.join(' '),
      shorthandTokens: derivedTokens,
      deadCards: [...deadCardSet],
    };
  });

  const currentStreetSignal: ReadonlySignal<EquityStreet> = computed(
    () => handSnapshotSignal.value.pokerState.street as EquityStreet,
  );

  const ladderOptionsSignal: ReadonlySignal<readonly RecorderLadderOption[]> = computed(() => {
    const snap = handSnapshotSignal.value;
    const state = snap.pokerState;
    const legal = snap.legalActions;
    const unit = unitLabelSignal.value;
    if (!legal || state.phase !== 'betting') return [];

    const isBet = legal.bet.available;
    const isRaise = legal.raise.available;
    if (!isBet && !isRaise) return [];

    const minMilli = isBet ? legal.bet.minToMilliBb! : legal.raise.minToMilliBb!;
    const maxMilli =
      legal.allIn.amountToMilliBb ??
      (isBet ? legal.bet.maxToMilliBb! : legal.raise.maxToMilliBb!);
    const minUnits = roundToTenth(minMilli / 1000);
    const maxUnits = roundToTenth(maxMilli / 1000);
    const potUnits = state.potMilliBb / 1000;
    const curBetUnits = state.currentBetMilliBb / 1000;

    let rawDefaults: [number, number, number];
    if (state.street === 'preflop') {
      if (state.currentBetMilliBb <= state.game.bigBlindMilliBb) {
        rawDefaults = [2.2, 2.5, 3];
      } else {
        rawDefaults = [
          snapToHalfOrTenth(curBetUnits * 2.5),
          snapToHalfOrTenth(curBetUnits * 3),
          snapToHalfOrTenth(curBetUnits * 3.5),
        ];
      }
    } else if (state.currentBetMilliBb === 0) {
      rawDefaults = [
        Math.max(minUnits, snapToHalfOrTenth(potUnits * 0.33)),
        Math.max(minUnits, snapToHalfOrTenth(potUnits * 0.5)),
        Math.max(minUnits, snapToHalfOrTenth(potUnits * 0.75)),
      ];
    } else {
      rawDefaults = [
        Math.max(minUnits, snapToHalfOrTenth(curBetUnits * 2.5)),
        Math.max(minUnits, snapToHalfOrTenth(curBetUnits * 3)),
        Math.max(minUnits, snapToHalfOrTenth(curBetUnits + potUnits)),
      ];
    }

    const overrides = sizeOverridesSignal.value;
    const ids: readonly ('s1' | 's2' | 's3')[] = ['s1', 's2', 's3'];

    return ids.map((id, idx) => {
      const candidate = overrides[id] ?? rawDefaults[idx]!;
      const clampedUnits = roundToTenth(Math.min(maxUnits, Math.max(minUnits, candidate)));
      const rawMilli = Math.round(clampedUnits * 1000);
      const chipUnit = state.game.chipUnitMilliBb;
      const snappedMilli = Math.max(
        minMilli,
        Math.min(maxMilli, Math.round(rawMilli / chipUnit) * chipUnit),
      );
      const factsRes = engine.sync.actionSizeFacts(state, legal.playerId, snappedMilli);
      const potShare = factsRes.ok ? factsRes.data.potShare : null;
      const sprAfterCalled = factsRes.ok ? factsRes.data.sprAfterCalled : null;

      return {
        id,
        value: roundToTenth(snappedMilli / 1000),
        unit,
        amountMilliBb: snappedMilli,
        potShare,
        sprAfterCalled,
        min: minUnits,
        max: maxUnits,
        step: 0.5,
        isAllIn: legal.allIn.amountToMilliBb !== null && snappedMilli === legal.allIn.amountToMilliBb,
      };
    });
  });

  const canFoldRemainingToHeroSignal: ReadonlySignal<boolean> = computed(() => {
    const snap = handSnapshotSignal.value;
    const state = snap.pokerState;
    const legal = snap.legalActions;
    if (state.phase !== 'betting' || !legal) return false;
    if (state.actingPlayerId === 'hero') return false;
    const hero = state.players.find((p) => p.playerId === 'hero');
    if (!hero || hero.folded) return false;
    const heroActedThisStreet = snap.recordedActions.some(
      (a) => a.isHero && a.street === state.street,
    );
    if (heroActedThisStreet) return false;
    return legal.fold.available;
  });

  /** The seats reached by folding one player after another, never past Hero or a seat that has already acted. */
  const foldPathSignal = computed(() => {
    const snap = handSnapshotSignal.value;
    const acted = new Set(
      snap.recordedActions.filter((a) => a.street === snap.pokerState.street).map((a) => a.playerId),
    );
    const path: { readonly playerId: string; readonly folds: readonly RecordedStep[] }[] = [];
    let state = snap.pokerState;
    let folds: readonly RecordedStep[] = [];
    while (state.phase === 'betting' && state.actingPlayerId && state.actingPlayerId !== 'hero') {
      const legal = engine.sync.legalActions(state);
      if (!legal.ok || !legal.data.fold.available || legal.data.check.available) break;
      const fold: RecordedStep = {
        kind: 'action',
        playerId: state.actingPlayerId,
        type: 'fold',
        amountToMilliBb: null,
        approximate: false,
      };
      const next = replayStepsOntoState(state, [fold]);
      if (!next.ok || next.state.phase !== 'betting' || !next.state.actingPlayerId) break;
      if (acted.has(next.state.actingPlayerId)) break;
      state = next.state;
      folds = [...folds, fold];
      path.push({ playerId: next.state.actingPlayerId, folds });
    }
    return path;
  });

  const foldToSeatIdsSignal: ReadonlySignal<readonly string[]> = computed(() =>
    foldPathSignal.value.map((p) => p.playerId),
  );

  const activeHeroNoteSignal = computed(() => {
    const snap = handSnapshotSignal.value;
    const chosenSeq = selectedNoteActionSeqSignal.value;
    const heroActions = snap.recordedActions.filter((a) => a.isHero);
    const fallbackHeroAction = heroActions[heroActions.length - 1];
    const targetSeq = chosenSeq ?? fallbackHeroAction?.seq ?? 0;
    const targetStreet =
      snap.recordedActions.find((a) => a.seq === targetSeq)?.street ??
      (snap.pokerState.street as EquityStreet);
    const existing = heroNotesSignal.value.find(
      (n) => n.actionSeq === targetSeq && n.street === targetStreet,
    );
    return {
      keySeq: targetSeq,
      street: targetStreet,
      reasonChip: existing?.reasonChip,
      customText: existing?.customText ?? '',
    };
  });

  function clearEphemeralInteraction(): void {
    selectedTicketSignal.value = undefined;
    selectedSizeIdSignal.value = 's2';
    sizeOverridesSignal.value = {};
    approximateSizeSignal.value = false;
    pendingBoardCardsSignal.value = [];
    shorthandErrorSignal.value = null;
    shorthandErrorDetailSignal.value = null;
  }

  function syncShorthandTokensFromSteps(): void {
    // What was left of a line that could not be read goes with it.
    if (shorthandErrorSignal.value !== null) shorthandDraftSignal.value = '';
    shorthandTokensSignal.value = stepsToShorthandTokens(stepsSignal.value);
  }

  /** Notes belong to one action: when that action is gone or different, so is the note. */
  function changeSteps(next: readonly RecordedStep[]): void {
    const before = handSnapshotSignal.value.recordedActions;
    stepsSignal.value = next;
    if (heroNotesSignal.value.length === 0) return;
    const after = handSnapshotSignal.value.recordedActions;
    heroNotesSignal.value = heroNotesSignal.value.filter((note) => {
      const was = before.find((a) => a.seq === note.actionSeq);
      const now = after.find((a) => a.seq === note.actionSeq);
      return (
        !was ||
        (now !== undefined &&
          now.playerId === was.playerId &&
          now.street === was.street &&
          now.type === was.type &&
          now.amountMilliBb === was.amountMilliBb)
      );
    });
  }

  const editedLineSignal: Signal<{ was: readonly RecordedStep[]; now: readonly RecordedStep[] } | null> = signal(null);
  const canRestoreLineSignal = computed(() => editedLineSignal.value?.now === stepsSignal.value);

  function dealt(): PokerState {
    return createDealtInitialState(
      seatCountSignal.value,
      heroSeatIndexSignal.value,
      heroCardsSignal.value,
      handIdSignal.value,
    );
  }

  /** Where the step of the action numbered `seq` sits, or -1. */
  function stepIndexOf(seq: number): number {
    let seen = 0;
    return stepsSignal.value.findIndex((step) => step.kind === 'action' && ++seen === seq);
  }

  function legalActionsAt(seq: number): LegalActionSpec | null {
    const at = stepIndexOf(seq);
    if (at < 0) return null;
    const replayed = replayStepsOntoState(dealt(), stepsSignal.value.slice(0, at));
    if (!replayed.ok) return null;
    const legal = engine.sync.legalActions(replayed.state);
    return legal.ok ? legal.data : null;
  }

  /** Changes one recorded action and replays the rest, up to the first step that no longer fits. */
  function changeAction(
    seq: number,
    type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in',
    amountToMilliBb: number | null,
  ): { readonly ok: boolean; readonly dropped: number } {
    const steps = stepsSignal.value;
    const at = stepIndexOf(seq);
    const step = steps[at];
    if (!step || step.kind !== 'action') return { ok: false, dropped: 0 };
    const base = dealt();
    const next: RecordedStep[] = [
      ...steps.slice(0, at),
      { kind: 'action', playerId: step.playerId, type, amountToMilliBb, approximate: false },
    ];
    const tried = replayStepsOntoState(base, next);
    if (!tried.ok) {
      shorthandErrorSignal.value = tried.error;
      return { ok: false, dropped: 0 };
    }
    for (const later of steps.slice(at + 1)) {
      if (!replayStepsOntoState(base, [...next, later]).ok) break;
      next.push(later);
    }
    clearEphemeralInteraction();
    changeSteps(next);
    syncShorthandTokensFromSteps();
    editedLineSignal.value = { was: steps, now: next };
    return { ok: true, dropped: steps.length - next.length };
  }

  function restoreLine(): void {
    const edited = editedLineSignal.value;
    if (!edited || edited.now !== stepsSignal.value) return;
    changeSteps(edited.was);
    syncShorthandTokensFromSteps();
    editedLineSignal.value = null;
  }

  function resetHandStateOnly(): void {
    simulatedHand = false;
    stakesSaid = null;
    handIdSignal.value = nextHandId();
    stepsSignal.value = [];
    heroNotesSignal.value = [];
    handNoteSignal.value = '';
    selectedNoteActionSeqSignal.value = null;
    shorthandTokensSignal.value = [];
    shorthandDraftSignal.value = '';
    clearEphemeralInteraction();
  }

  function resetHand(): void {
    resetHandStateOnly();
    linkedNightSessionIdSignal.value = null;
    linkedNightTitleSignal.value = null;
  }

  function setTablePreset(preset: TableRulesPresetId): void {
    tablePresetSignal.value = preset;
    startingStackOverrideBbSignal.value = null;
    seatStackOverridesBbSignal.value = {};
    anteModeSignal.value = 'none';
    blindPresetSignal.value = '0.5/1';
    const defaultSeatCount = TABLE_PRESETS[preset].defaultSeatCount;
    seatCountSignal.value = defaultSeatCount;
    if (heroSeatIndexSignal.value >= seatCountSignal.value) {
      heroSeatIndexSignal.value = 0;
    }
    resetHandStateOnly();
  }

  function setSeatCount(count: RecordedSeatCount): void {
    const allowed = TABLE_PRESETS[tablePresetSignal.value].allowedSeats;
    const target = allowed.includes(count) ? count : allowed[0]!;
    if (seatCountSignal.value === target) return;
    seatCountSignal.value = target;
    const curOverrides = seatStackOverridesBbSignal.value;
    const filtered: Record<number, number> = {};
    for (const [seatStr, stack] of Object.entries(curOverrides)) {
      const s = Number(seatStr);
      if (Number.isInteger(s) && s >= 0 && s < target) {
        filtered[s] = stack;
      }
    }
    seatStackOverridesBbSignal.value = filtered;
    if (heroSeatIndexSignal.value >= target) {
      heroSeatIndexSignal.value = 0;
    }
    resetHandStateOnly();
  }

  function setStartingStackBb(stackBb: number | null): void {
    const clamped =
      stackBb === null ? null : Math.max(10, Math.min(500, Math.round(stackBb)));
    if (startingStackOverrideBbSignal.value === clamped) return;
    startingStackOverrideBbSignal.value = clamped;
    stepsSignal.value = [];
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
  }

  function setSeatStackOverrideBb(seatIndex: number, stackBb: number | null): void {
    const count = seatCountSignal.value;
    if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex >= count) return;
    const next: Record<number, number> = { ...seatStackOverridesBbSignal.value };
    if (stackBb === null) {
      delete next[seatIndex];
    } else {
      next[seatIndex] = Math.max(10, Math.min(500, Math.round(stackBb)));
    }
    seatStackOverridesBbSignal.value = next;
    stepsSignal.value = [];
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
  }

  function setAnteMode(mode: RecorderAnteMode): void {
    if (anteModeSignal.value === mode) return;
    anteModeSignal.value = mode;
    stepsSignal.value = [];
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
  }

  function setBlindPreset(preset: RecorderBlindPreset): void {
    blindPresetSignal.value = preset;
  }

  function setQuickTapVillains(enabled: boolean): void {
    quickTapVillainsSignal.value = enabled;
  }

  function setHeroSeatIndex(seatIndex: number): void {
    const count = seatCountSignal.value;
    const clamped = ((seatIndex % count) + count) % count;
    if (heroSeatIndexSignal.value === clamped) return;
    heroSeatIndexSignal.value = clamped;
    resetHandStateOnly();
  }

  function setHeroCard(slotIndex: 0 | 1, card: string): void {
    const cur = heroCardsSignal.value;
    const otherSlot = slotIndex === 0 ? 1 : 0;
    if (cur[otherSlot] === card) return;
    const stateBoard = handSnapshotSignal.value.pokerState.board;
    if (stateBoard.includes(card)) return;
    const next: readonly [string, string] =
      slotIndex === 0 ? [card, cur[1]] : [cur[0], card];
    heroCardsSignal.value = next;
  }

  function setHeroCards(cards: readonly [string, string]): void {
    const board = handSnapshotSignal.value.pokerState.board;
    if (cards[0] === cards[1] || cards.some((c) => board.includes(c))) return;
    heroCardsSignal.value = [cards[0], cards[1]];
  }

  function randomizeHeroCards(): void {
    const cur = heroCardsSignal.value;
    const dead = new Set(handSnapshotSignal.value.deadCards);
    dead.delete(cur[0]);
    dead.delete(cur[1]);
    const pool = HOLDEM_DECK.filter((c) => !dead.has(c));
    if (pool.length < 2) return;
    const copy = [...pool];
    const i0 = Math.floor(Math.random() * copy.length);
    const c0 = copy.splice(i0, 1)[0]!;
    const i1 = Math.floor(Math.random() * copy.length);
    const c1 = copy.splice(i1, 1)[0]!;
    heroCardsSignal.value = [c0, c1];
  }

  function setInputMode(mode: RecorderInputMode): void {
    inputModeSignal.value = mode;
    // A line that could not be read is brought along, to be corrected there.
    if (mode === 'shorthand' && shorthandErrorSignal.value !== null) return;
    if (mode === 'shorthand') {
      syncShorthandTokensFromSteps();
    }
    shorthandErrorSignal.value = null;
    shorthandErrorDetailSignal.value = null;
  }

  function setActiveSideTab(tab: RecorderSideTab): void {
    activeSideTabSignal.value = tab;
    if (tab === 'saved') {
      void refreshSavedHands();
    }
  }

  function selectTicket(ticket: TicketChoiceId | undefined): void {
    selectedTicketSignal.value = ticket;
    if (ticket !== 'bet' && ticket !== 'raise') {
      approximateSizeSignal.value = false;
    }
  }

  function selectSizeId(sizeId: 's1' | 's2' | 's3'): void {
    selectedSizeIdSignal.value = sizeId;
  }

  function adjustLadderSize(sizeId: 's1' | 's2' | 's3', nextValue: number): void {
    sizeOverridesSignal.value = {
      ...sizeOverridesSignal.value,
      [sizeId]: roundToTenth(nextValue),
    };
    selectedSizeIdSignal.value = sizeId;
  }

  function resetSizeLadder(): void {
    sizeOverridesSignal.value = {};
  }

  function setApproximateSize(next: boolean): void {
    approximateSizeSignal.value = next;
  }

  function appendStep(step: RecordedStep): boolean {
    const nextSteps = [...stepsSignal.value, step];
    const baseState = createDealtInitialState(
      seatCountSignal.value,
      heroSeatIndexSignal.value,
      heroCardsSignal.value,
      handIdSignal.value,
    );
    const test = replayStepsOntoState(baseState, nextSteps);
    if (!test.ok) {
      shorthandErrorSignal.value = test.error;
      return false;
    }
    stepsSignal.value = nextSteps;
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
    return true;
  }

  function confirmTicketAction(): boolean {
    const snap = handSnapshotSignal.value;
    const legal = snap.legalActions;
    const ticket = selectedTicketSignal.value;
    if (!legal || !ticket || snap.pokerState.phase !== 'betting') return false;

    if (ticket === 'fold') {
      if (!legal.fold.available) return false;
      return appendStep({
        kind: 'action',
        playerId: legal.playerId,
        type: 'fold',
        amountToMilliBb: null,
        approximate: false,
      });
    }
    if (ticket === 'check') {
      if (!legal.check.available) return false;
      return appendStep({
        kind: 'action',
        playerId: legal.playerId,
        type: 'check',
        amountToMilliBb: null,
        approximate: false,
      });
    }
    if (ticket === 'call') {
      if (!legal.call.available) return false;
      return appendStep({
        kind: 'action',
        playerId: legal.playerId,
        type: 'call',
        amountToMilliBb: null,
        approximate: false,
      });
    }
    if (ticket === 'all_in') {
      if (!legal.allIn.available) return false;
      return appendStep({
        kind: 'action',
        playerId: legal.playerId,
        type: 'all_in',
        amountToMilliBb: null,
        approximate: false,
      });
    }

    const ladder = ladderOptionsSignal.value;
    const chosen =
      ladder.find((opt) => opt.id === selectedSizeIdSignal.value) ?? ladder[0];
    if (!chosen) return false;
    const approx = approximateSizeSignal.value;
    if (chosen.isAllIn) {
      return appendStep({
        kind: 'action',
        playerId: legal.playerId,
        type: 'all_in',
        amountToMilliBb: null,
        approximate: approx,
      });
    }
    return appendStep({
      kind: 'action',
      playerId: legal.playerId,
      type: ticket,
      amountToMilliBb: chosen.amountMilliBb,
      approximate: approx,
    });
  }

  function foldRemainingToHeroOrEnd(): number {
    let added = 0;
    let workingSteps = [...stepsSignal.value];
    const baseState = createDealtInitialState(
      seatCountSignal.value,
      heroSeatIndexSignal.value,
      heroCardsSignal.value,
      handIdSignal.value,
    );

    for (let guard = 0; guard < seatCountSignal.value + 2; guard += 1) {
      const replayed = replayStepsOntoState(baseState, workingSteps);
      if (!replayed.ok) break;
      const st = replayed.state;
      if (st.phase !== 'betting' || !st.actingPlayerId || st.actingPlayerId === 'hero') {
        break;
      }
      const hero = st.players.find((p) => p.playerId === 'hero');
      if (!hero || hero.folded) break;
      const legalRes = engine.sync.legalActions(st);
      if (!legalRes.ok || !legalRes.data.fold.available) break;

      workingSteps = [
        ...workingSteps,
        {
          kind: 'action',
          playerId: st.actingPlayerId,
          type: 'fold',
          amountToMilliBb: null,
          approximate: false,
        },
      ];
      added += 1;
    }

    if (added > 0) {
      stepsSignal.value = workingSteps;
      syncShorthandTokensFromSteps();
      clearEphemeralInteraction();
    }
    return added;
  }

  function foldToSeat(playerId: string): number {
    const target = foldPathSignal.value.find((p) => p.playerId === playerId);
    if (!target) return 0;
    stepsSignal.value = [...stepsSignal.value, ...target.folds];
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
    return target.folds.length;
  }

  function togglePendingBoardCard(card: string): void {
    const snap = handSnapshotSignal.value;
    const pending = snap.pokerState.pendingChance;
    if (snap.pokerState.phase !== 'chance' || !pending || pending.type === 'deal_hole') {
      return;
    }
    if (snap.deadCards.includes(card)) return;
    const cur = pendingBoardCardsSignal.value;
    if (cur.includes(card)) {
      pendingBoardCardsSignal.value = cur.filter((c) => c !== card);
      return;
    }
    if (cur.length >= pending.cardCount) {
      pendingBoardCardsSignal.value = [...cur.slice(0, pending.cardCount - 1), card];
      return;
    }
    pendingBoardCardsSignal.value = [...cur, card];
  }

  function commitPendingBoardCards(): boolean {
    const snap = handSnapshotSignal.value;
    const pending = snap.pokerState.pendingChance;
    if (snap.pokerState.phase !== 'chance' || !pending || pending.type === 'deal_hole') {
      return false;
    }
    const chosen = pendingBoardCardsSignal.value;
    if (chosen.length !== pending.cardCount) return false;
    return appendStep({
      kind: 'chance',
      chanceType: pending.type,
      cards: [...chosen],
    });
  }

  function dealRandomPendingStreet(seed?: number): boolean {
    const snap = handSnapshotSignal.value;
    const pending = snap.pokerState.pendingChance;
    if (snap.pokerState.phase !== 'chance' || !pending || pending.type === 'deal_hole') {
      return false;
    }
    const dead = new Set(snap.deadCards);
    const pool = HOLDEM_DECK.filter((c) => !dead.has(c));
    const needed = pending.cardCount;
    const staged = pendingBoardCardsSignal.value.filter((c) => !dead.has(c));
    const picks: string[] = [...staged];

    let rngState = (seed ?? (stepsSignal.value.length * 9301 + 49297)) >>> 0;
    const remainingPool = pool.filter((c) => !picks.includes(c));
    while (picks.length < needed && remainingPool.length > 0) {
      rngState = (rngState * 1664525 + 1013904223) >>> 0;
      const idx = rngState % remainingPool.length;
      const picked = remainingPool.splice(idx, 1)[0]!;
      picks.push(picked);
    }
    if (picks.length !== needed) return false;
    return appendStep({
      kind: 'chance',
      chanceType: pending.type,
      cards: picks,
    });
  }

  function revealOpponentHoleCards(playerId: string, cards: readonly [string, string]): boolean {
    return appendStep({
      kind: 'reveal',
      playerId,
      cards,
    });
  }

  function stepBack(): boolean {
    const steps = stepsSignal.value;
    if (steps.length === 0) return false;
    changeSteps(steps.slice(0, -1));
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
    return true;
  }

  /** The words as typed, and the tokens they were read as. Commas and earlier words decide what a later one means. */
  let typedWords: readonly string[] = [];
  let typedRead: readonly string[] = [];

  function setShorthandTokens(tokens: readonly string[]): void {
    const shown = shorthandTokensSignal.value;
    // A word added at the end is read with everything typed before it. Any other change starts from what is on screen.
    const added = shown === typedRead && shown.length > 0 && shown.every((token, i) => tokens[i] === token);
    typedWords = added ? [...typedWords, ...tokens.slice(shown.length)] : [...tokens];
    typedRead = plainWordsToShorthand(typedWords);
    shorthandTokensSignal.value = typedRead as string[];
    shorthandErrorSignal.value = null;
    shorthandErrorDetailSignal.value = null;
  }

  function setShorthandDraft(draft: string): void {
    shorthandDraftSignal.value = draft;
    shorthandErrorSignal.value = null;
    shorthandErrorDetailSignal.value = null;
  }

  function applyShorthandLine(): boolean {
    const draft = shorthandDraftSignal.value.trim();
    const typed = shorthandTokensSignal.value;
    // What is already recorded is in big blinds; a line that goes on with the hand is still in the stakes said before.
    const goesOn = stakesSaid !== null && draft !== '' && ![...typed, ...tokenizeActionShorthandLine(draft)].some((token) => token.startsWith('stakes='));
    const before = goesOn
      ? [stakesSaid, ...typed.map((token) => (/^[br]~?\d+(?:\.\d+)?$/.test(token) ? `${token}bb` : token))]
      : typed;
    const tokens = draft ? tokenizeActionShorthandLine([...before, draft].join(' ')) : typed;
    const unread = findUnread(tokens);
    if (unread) {
      // The part that was read stays as it is; the rest goes back to be corrected.
      const at = tokens.indexOf(unread.failedToken);
      shorthandTokensSignal.value = tokens.slice(0, at);
      shorthandDraftSignal.value = tokens.slice(at).join(' ');
      shorthandErrorSignal.value = unread.failedToken;
      shorthandErrorDetailSignal.value = unread;
      return false;
    }
    if (draft) {
      shorthandTokensSignal.value = tokens;
      shorthandDraftSignal.value = '';
    }

    const told = takeHeroFacts(tokens);
    const heroSeat =
      handSnapshotSignal.value.availablePositions.find((p) => told.position && p.position === seatLabelAt(told.position, seatCountSignal.value))?.seatIndex ??
      heroSeatIndexSignal.value;
    const heroCards = told.heroCards ?? heroCardsSignal.value;
    const baseState = createDealtInitialState(
      seatCountSignal.value,
      heroSeat,
      heroCards,
      handIdSignal.value,
    );
    const compiled = compileShorthandTokensToState(engine, baseState, told.tokens);
    // "I had AsKs on the button" is a start: the cards and the seat are set, and nobody has acted.
    const onlyFacts = told.tokens.length === 0 && (told.heroCards !== null || told.position !== null);
    if (!compiled.ok && !onlyFacts) {
      shorthandErrorSignal.value = compiled.failedToken || compiled.message;
      shorthandErrorDetailSignal.value = compiled;
      return false;
    }

    heroSeatIndexSignal.value = heroSeat;
    heroCardsSignal.value = heroCards;
    shorthandTokensSignal.value = told.tokens;
    stakesSaid = tokens.find((token) => token.startsWith('stakes=')) ?? stakesSaid;
    const blinds = RECORDER_BLIND_PRESETS.find((preset) => `stakes=${preset}` === stakesSaid);
    if (blinds) blindPresetSignal.value = blinds;
    changeSteps(compiled.ok ? [...compiled.steps] : []);
    clearEphemeralInteraction();
    emitTourEvent('recorder.applied');
    return true;
  }

  function importParsedHand(parsed: ImportedHand): boolean {
    resetHandStateOnly();
    if (parsed.seatCount !== undefined) setSeatCount(parsed.seatCount);
    if (parsed.startingStackBb !== undefined) {
      setStartingStackBb(parsed.startingStackBb);
      seatStackOverridesBbSignal.value = {};
    }
    const seatAt = (position: string): number | undefined => {
      const label = seatLabelAt(position.toUpperCase(), seatCountSignal.value);
      return handSnapshotSignal.value.availablePositions.find((p) => p.position === label)?.seatIndex;
    };
    if (parsed.stacksBbByPosition) {
      const stacks: Record<number, number> = {};
      for (const [position, stackBb] of Object.entries(parsed.stacksBbByPosition)) {
        const seat = seatAt(position);
        if (seat !== undefined) stacks[seat] = stackBb;
      }
      seatStackOverridesBbSignal.value = stacks;
    }
    const heroSeat = parsed.heroPositionLabel ? seatAt(parsed.heroPositionLabel) : undefined;
    if (heroSeat !== undefined) setHeroSeatIndex(heroSeat);
    if (parsed.heroCards) setHeroCards(parsed.heroCards);
    setShorthandTokens([...parsed.tokens]);
    setShorthandDraft('');
    if (!applyShorthandLine()) return false;
    for (const [position, cards] of Object.entries(parsed.revealedCardsByPosition ?? {})) {
      const seat = seatAt(position);
      const player = handSnapshotSignal.value.pokerState.players.find((p) => p.seat === seat);
      if (player && player.playerId !== 'hero') revealOpponentHoleCards(player.playerId, cards);
    }
    return true;
  }

  function selectNoteActionSeq(seq: number | null): void {
    selectedNoteActionSeqSignal.value = seq;
  }

  function upsertHeroNote(patch: {
    readonly reasonChip?: ThinkingReasonId | undefined;
    readonly toggleChip?: ThinkingReasonId;
    readonly customText?: string;
  }): void {
    const active = activeHeroNoteSignal.value;
    const seq = active.keySeq;
    const street = active.street;
    const existingList = [...heroNotesSignal.value];
    const idx = existingList.findIndex((n) => n.actionSeq === seq && n.street === street);
    const prev = idx >= 0 ? existingList[idx]! : { actionSeq: seq, street };

    let nextChip = prev.reasonChip;
    if (patch.toggleChip !== undefined) {
      nextChip = prev.reasonChip === patch.toggleChip ? undefined : patch.toggleChip;
    } else if ('reasonChip' in patch) {
      nextChip = patch.reasonChip;
    }

    const nextText =
      patch.customText !== undefined ? patch.customText : (prev.customText ?? '');

    if (!nextChip && !nextText.trim()) {
      if (idx >= 0) existingList.splice(idx, 1);
      heroNotesSignal.value = existingList;
      return;
    }

    const nextEntry: HeroDecisionNote = {
      actionSeq: seq,
      street,
      ...(nextChip ? { reasonChip: nextChip } : {}),
      ...(nextText ? { customText: nextText } : {}),
    };
    if (idx >= 0) {
      existingList[idx] = nextEntry;
    } else {
      existingList.push(nextEntry);
    }
    heroNotesSignal.value = existingList;
  }

  function toggleHeroReasonChip(reason: ThinkingReasonId): void {
    upsertHeroNote({ toggleChip: reason });
  }

  function setHeroCustomNote(text: string): void {
    upsertHeroNote({ customText: text });
  }

  function setHandNote(text: string): void {
    handNoteSignal.value = text;
  }

  function buildSavedPayload(): SavedHandPayload {
    const snap = handSnapshotSignal.value;
    const preset = TABLE_PRESETS[tablePresetSignal.value];
    const heroPlayer = snap.pokerState.players.find((p) => p.playerId === 'hero');
    const trimmedHandNote = handNoteSignal.value.trim();
    return {
      handId: handIdSignal.value,
      tablePreset: tablePresetSignal.value,
      unitLabel: preset.unitLabel,
      seatCount: seatCountSignal.value,
      startingStackBb: startingStackBbSignal.value,
      heroPlayerId: 'hero',
      heroSeat: heroPlayer?.seat ?? heroSeatIndexSignal.value,
      heroPositionLabel: heroPlayer?.position ?? 'BTN',
      heroCards: [heroCardsSignal.value[0], heroCardsSignal.value[1]],
      pokerState: snap.pokerState,
      recordedActions: [...snap.recordedActions],
      heroNotes: [...heroNotesSignal.value],
      ...(trimmedHandNote ? { handNote: trimmedHandNote } : {}),
      shorthandLine: snap.shorthandLine,
      savedKind: snap.pokerState.terminal.isTerminal ? 'completed_hand' : 'mid_hand_spot',
      ...(simulatedHand ? { excludedFromObservedPlay: true } : {}),
    };
  }

  async function refreshSavedHands(): Promise<SavedHandRecord[]> {
    const list = await repository.listSavedHands();
    savedHandsSignal.value = list;
    return list;
  }

  const saveOnce = createSaveOnce<SavedHandRecord>();

  async function saveCurrentHand(): Promise<SavedHandRecord> {
    // A hand recorded inside the Record tour is an example: it stays out of Observed Play (C2).
    const asExample = activeTourSignal.value === 'record-review';
    const payload = buildSavedPayload();
    const toSave = asExample
      ? { ...payload, excludedFromObservedPlay: true, handNote: t('tour.record.exampleNote') }
      : payload;
    const linkedNightId = linkedNightSessionIdSignal.value;
    const saved = await saveOnce(
      JSON.stringify([toSave, linkedNightId]),
      async () => {
        const written = await repository.saveHand(toSave);
        if (linkedNightId) {
          await repository.linkHandToNight({
            nightSessionId: linkedNightId,
            handObjectId: written.objectId,
            shorthandSummary: written.payload.shorthandLine,
          });
        }
        return written;
      },
      async (written) => (await repository.listSavedHands()).some((r) => r.objectId === written.objectId),
    );
    emitTourEvent('recorder.saved');
    await refreshSavedHands();
    return saved;
  }

  function setLinkedNightSessionId(nightId: string | null): void {
    linkedNightSessionIdSignal.value = nightId;
    if (nightId === null) {
      linkedNightTitleSignal.value = null;
    }
  }

  function configureFromNight(opts: {
    readonly nightSessionId: string;
    readonly nightTitle: string;
    readonly unitPreset: 'chips' | 'ils';
    readonly seatCount: RecordedSeatCount;
    readonly heroCards?: readonly [string, string];
    readonly heroSeatIndex?: number;
    readonly startingStackBb?: number;
  }): void {
    resetHand();
    setTablePreset(opts.unitPreset === 'ils' ? 'home_game_50bb' : 'six_max_100bb');
    setSeatCount(opts.seatCount);
    if (opts.startingStackBb !== undefined) {
      setStartingStackBb(opts.startingStackBb);
    }
    if (opts.heroSeatIndex !== undefined) {
      setHeroSeatIndex(opts.heroSeatIndex);
    }
    if (
      opts.heroCards &&
      opts.heroCards[0] &&
      opts.heroCards[1] &&
      opts.heroCards[0] !== opts.heroCards[1]
    ) {
      heroCardsSignal.value = [opts.heroCards[0], opts.heroCards[1]];
    }
    linkedNightSessionIdSignal.value = opts.nightSessionId;
    linkedNightTitleSignal.value = opts.nightTitle;
    activeSideTabSignal.value = 'record';
  }

  function reconstructStepsFromSavedPayload(payload: SavedHandPayload): RecordedStep[] {
    const steps: RecordedStep[] = [];
    const board = payload.pokerState.board;
    let boardConsumed = 0;

    let lastStreet: EquityStreet = 'preflop';
    const flushTransitions = (targetStreet: EquityStreet) => {
      if (lastStreet === 'preflop' && targetStreet !== 'preflop' && board.length >= 3) {
        steps.push({ kind: 'chance', chanceType: 'deal_flop', cards: board.slice(0, 3) });
        boardConsumed = 3;
        lastStreet = 'flop';
      }
      if (lastStreet === 'flop' && (targetStreet === 'turn' || targetStreet === 'river') && board.length >= 4) {
        steps.push({ kind: 'chance', chanceType: 'deal_turn', cards: board.slice(3, 4) });
        boardConsumed = 4;
        lastStreet = 'turn';
      }
      if (lastStreet === 'turn' && targetStreet === 'river' && board.length >= 5) {
        steps.push({ kind: 'chance', chanceType: 'deal_river', cards: board.slice(4, 5) });
        boardConsumed = 5;
        lastStreet = 'river';
      }
    };

    for (const act of payload.recordedActions) {
      flushTransitions(act.street);
      steps.push({
        kind: 'action',
        playerId: act.playerId,
        type: act.type,
        amountToMilliBb: act.amountMilliBb ?? null,
        approximate: Boolean(act.approximate),
      });
    }

    if (boardConsumed < 3 && board.length >= 3) {
      steps.push({ kind: 'chance', chanceType: 'deal_flop', cards: board.slice(0, 3) });
    }
    if (boardConsumed < 4 && board.length >= 4) {
      steps.push({ kind: 'chance', chanceType: 'deal_turn', cards: board.slice(3, 4) });
    }
    if (boardConsumed < 5 && board.length >= 5) {
      steps.push({ kind: 'chance', chanceType: 'deal_river', cards: board.slice(4, 5) });
    }

    for (const p of payload.pokerState.players) {
      if (p.playerId !== 'hero' && Array.isArray(p.holeCards) && p.holeCards.length === 2) {
        steps.push({
          kind: 'reveal',
          playerId: p.playerId,
          cards: [p.holeCards[0]!, p.holeCards[1]!],
        });
      }
    }

    return steps;
  }

  function adaptSavedPayloadForRecorder(payload: SavedHandPayload): SavedHandPayload {
    if (RECORDED_SEAT_COUNTS.includes(payload.seatCount)) {
      const btn = payload.pokerState.buttonSeat;
      if (btn === 0 && payload.pokerState.players.every((p) => p.playerId === (p.seat === payload.heroSeat ? 'hero' : `seat-${p.seat}`))) {
        return payload;
      }
      const n = payload.seatCount;
      const remapSeat = (oldSeat: number) => ((oldSeat - btn) % n + n) % n;
      const newHeroSeat = remapSeat(payload.heroSeat);
      const idMap = new Map<string, { id: string; seat: number }>();
      for (const pl of payload.pokerState.players) {
        const mappedSeat = remapSeat(pl.seat);
        idMap.set(pl.playerId, {
          id: mappedSeat === newHeroSeat ? 'hero' : `seat-${mappedSeat}`,
          seat: mappedSeat,
        });
      }
      return {
        ...payload,
        heroSeat: newHeroSeat,
        heroPlayerId: 'hero',
        pokerState: {
          ...payload.pokerState,
          buttonSeat: 0,
          players: payload.pokerState.players.map((pl) => {
            const m = idMap.get(pl.playerId);
            return {
              ...pl,
              seat: m?.seat ?? remapSeat(pl.seat),
              playerId: m?.id ?? pl.playerId,
            };
          }),
        },
        recordedActions: payload.recordedActions.map((act) => {
          const m = idMap.get(act.playerId);
          return {
            ...act,
            seatIndex: m?.seat ?? remapSeat(act.seatIndex),
            playerId: m?.id ?? act.playerId,
          };
        }),
      };
    }

    const mapPlayerId = (pid: string): string => {
      if (pid === payload.heroPlayerId || pid === 'hero') return 'hero';
      return 'seat-2';
    };

    const adaptedActions: Array<(typeof payload.recordedActions)[number]> = [];
    const seqMap = new Map<number, number>();
    let foldedEarlySeats = false;
    let foldedSb = false;

    for (const act of payload.recordedActions) {
      if (act.street === 'preflop' && !foldedEarlySeats) {
        foldedEarlySeats = true;
        for (const early of [
          { id: 'seat-3', seatIndex: 3, pos: 'UTG' },
          { id: 'seat-4', seatIndex: 4, pos: 'HJ' },
          { id: 'seat-5', seatIndex: 5, pos: 'CO' },
        ] as const) {
          adaptedActions.push({
            seq: adaptedActions.length + 1,
            street: 'preflop',
            playerId: early.id,
            seatIndex: early.seatIndex,
            positionLabel: early.pos,
            isHero: false,
            type: 'fold',
          });
        }
      }

      const mappedId = mapPlayerId(act.playerId);
      if (act.street === 'preflop' && foldedEarlySeats && !foldedSb && mappedId === 'seat-2') {
        foldedSb = true;
        adaptedActions.push({
          seq: adaptedActions.length + 1,
          street: 'preflop',
          playerId: 'seat-1',
          seatIndex: 1,
          positionLabel: 'SB',
          isHero: false,
          type: 'fold',
        });
      }

      const nextSeq = adaptedActions.length + 1;
      seqMap.set(act.seq, nextSeq);
      adaptedActions.push({
        ...act,
        seq: nextSeq,
        playerId: mappedId,
        seatIndex: mappedId === 'hero' ? 0 : 2,
        isHero: mappedId === 'hero',
      });
    }

    return {
      ...payload,
      seatCount: 6,
      heroSeat: 0,
      heroPlayerId: 'hero',
      pokerState: {
        ...payload.pokerState,
        players: payload.pokerState.players.map((pl) => ({
          ...pl,
          playerId: mapPlayerId(pl.playerId),
        })),
      },
      recordedActions: adaptedActions,
      heroNotes: payload.heroNotes.map((note) => ({
        ...note,
        actionSeq: seqMap.get(note.actionSeq) ?? note.actionSeq,
      })),
    };
  }

  function loadSavedHand(record: SavedHandRecord): void {
    const p = adaptSavedPayloadForRecorder(record.payload);
    stakesSaid = null;
    tablePresetSignal.value = p.tablePreset;
    seatCountSignal.value = p.seatCount;
    heroSeatIndexSignal.value = p.heroSeat;
    simulatedHand = record.payload.excludedFromObservedPlay === true;
    startingStackOverrideBbSignal.value =
      p.startingStackBb === TABLE_PRESETS[p.tablePreset].startingStackBb ? null : p.startingStackBb;
    const stacks: Record<number, number> = {};
    for (const player of p.pokerState.players) {
      const seat = player.playerId === 'hero' ? p.heroSeat : Number(player.playerId.replace('seat-', ''));
      const stackBb = player.startingStackMilliBb / 1000;
      if (Number.isInteger(seat) && stackBb !== p.startingStackBb) stacks[seat] = stackBb;
    }
    seatStackOverridesBbSignal.value = stacks;
    const ante = p.pokerState.rulesSnapshot?.definition.ante.type;
    anteModeSignal.value =
      ante === 'big_blind' ? 'bb_ante_1' : ante === 'per_player' ? 'per_player_0_2' : 'none';
    heroCardsSignal.value = [p.heroCards[0], p.heroCards[1]];
    handIdSignal.value = p.handId || nextHandId();
    stepsSignal.value = reconstructStepsFromSavedPayload(p);
    heroNotesSignal.value = p.heroNotes.map((n) => ({ ...n }));
    handNoteSignal.value = record.payload.handNote ?? '';
    selectedNoteActionSeqSignal.value = null;
    syncShorthandTokensFromSteps();
    clearEphemeralInteraction();
    inputModeSignal.value = 'tap';
    activeSideTabSignal.value = 'record';
  }

  async function archiveSavedHand(objectId: string): Promise<void> {
    await repository.archiveSavedHand(objectId);
    await refreshSavedHands();
  }

  function applyPreset(preset: RecorderPresetId): void {
    simulatedHand = false;
    stakesSaid = null;
    tablePresetSignal.value = 'six_max_100bb';
    seatCountSignal.value = 6;
    startingStackOverrideBbSignal.value = null;
    seatStackOverridesBbSignal.value = {};
    anteModeSignal.value = 'none';
    blindPresetSignal.value = '0.5/1';
    heroSeatIndexSignal.value = 0; // BTN
    heroCardsSignal.value = ['As', 'Kd'];
    handIdSignal.value = nextHandId();
    heroNotesSignal.value = [];
    handNoteSignal.value = '';
    selectedNoteActionSeqSignal.value = null;
    linkedNightSessionIdSignal.value = null;
    linkedNightTitleSignal.value = null;
    activeSideTabSignal.value = 'record';
    shorthandDraftSignal.value = '';
    clearEphemeralInteraction();

    if (preset === 'raise') {
      inputModeSignal.value = 'tap';
      stepsSignal.value = [];
      foldRemainingToHeroOrEnd();
      selectedTicketSignal.value = 'raise';
      selectedSizeIdSignal.value = 's2';
      syncShorthandTokensFromSteps();
      return;
    }

    if (preset === 'flop_grid') {
      inputModeSignal.value = 'tap';
      stepsSignal.value = [
        { kind: 'action', playerId: 'seat-3', type: 'fold', amountToMilliBb: null, approximate: false },
        { kind: 'action', playerId: 'seat-4', type: 'fold', amountToMilliBb: null, approximate: false },
        { kind: 'action', playerId: 'seat-5', type: 'fold', amountToMilliBb: null, approximate: false },
        { kind: 'action', playerId: 'hero', type: 'raise', amountToMilliBb: 2500, approximate: false },
        { kind: 'action', playerId: 'seat-1', type: 'fold', amountToMilliBb: null, approximate: false },
        { kind: 'action', playerId: 'seat-2', type: 'call', amountToMilliBb: null, approximate: false },
      ];
      pendingBoardCardsSignal.value = ['Qh', '7c'];
      syncShorthandTokensFromSteps();
      return;
    }

    if (preset === 'flop_facing_bet' || preset === 'flop_three_way') {
      inputModeSignal.value = 'tap';
      const callers = preset === 'flop_three_way' ? ['c', 'c'] : ['f', 'c'];
      const flop = preset === 'flop_three_way' ? ['x', 'x'] : ['b3'];
      setShorthandTokens(['f', 'f', 'f', 'r2.5', ...callers, '/', 'Qh7c2d', ...flop]);
      applyShorthandLine();
      return;
    }

    if (preset === 'typed_error') {
      inputModeSignal.value = 'shorthand';
      stepsSignal.value = [
        { kind: 'action', playerId: 'seat-3', type: 'fold', amountToMilliBb: null, approximate: false },
        { kind: 'action', playerId: 'seat-4', type: 'fold', amountToMilliBb: null, approximate: false },
      ];
      shorthandTokensSignal.value = ['f', 'f', 'r2.5', 'oops'];
      shorthandErrorSignal.value = 'oops';
      return;
    }

    // 'done'
    inputModeSignal.value = 'tap';
    stepsSignal.value = [
      { kind: 'action', playerId: 'seat-3', type: 'fold', amountToMilliBb: null, approximate: false },
      { kind: 'action', playerId: 'seat-4', type: 'fold', amountToMilliBb: null, approximate: false },
      { kind: 'action', playerId: 'seat-5', type: 'fold', amountToMilliBb: null, approximate: false },
      { kind: 'action', playerId: 'hero', type: 'raise', amountToMilliBb: 2500, approximate: false },
      { kind: 'action', playerId: 'seat-1', type: 'fold', amountToMilliBb: null, approximate: false },
      { kind: 'action', playerId: 'seat-2', type: 'fold', amountToMilliBb: null, approximate: false },
    ];
    heroNotesSignal.value = [
      {
        actionSeq: 4,
        street: 'preflop',
        reasonChip: 'stealing',
        customText: 'Open standard button size with AKo.',
      },
    ];
    syncShorthandTokensFromSteps();
  }

  if (options.initialPreset) {
    applyPreset(options.initialPreset);
  } else {
    resetHand();
  }

  const unsubscribeRepo = repository.subscribe(() => {
    void refreshSavedHands().catch(() => {});
  });

  if (options.autoLoadSaved !== false && typeof indexedDB !== 'undefined') {
    void refreshSavedHands().catch(() => {
      // IndexedDB may be unavailable in restricted headless environments.
    });
  }

  return {
    engine,
    repository,
    tablePresetSignal,
    seatCountSignal,
    startingStackOverrideBbSignal,
    seatStackOverridesBbSignal,
    anteModeSignal,
    blindPresetSignal,
    quickTapVillainsSignal,
    heroSeatIndexSignal,
    heroCardsSignal,
    stepsSignal,
    heroNotesSignal,
    inputModeSignal,
    activeSideTabSignal,
    selectedTicketSignal,
    selectedSizeIdSignal,
    sizeOverridesSignal,
    approximateSizeSignal,
    pendingBoardCardsSignal,
    shorthandTokensSignal,
    shorthandDraftSignal,
    shorthandErrorSignal,
    shorthandErrorDetailSignal,
    selectedNoteActionSeqSignal,
    handNoteSignal,
    savedHandsSignal,
    linkedNightSessionIdSignal,
    linkedNightTitleSignal,
    unitLabelSignal,
    startingStackBbSignal,
    handSnapshotSignal,
    ladderOptionsSignal,
    currentStreetSignal,
    canFoldRemainingToHeroSignal,
    foldToSeatIdsSignal,
    activeHeroNoteSignal,
    setTablePreset,
    setSeatCount,
    setStartingStackBb,
    setSeatStackOverrideBb,
    setAnteMode,
    setBlindPreset,
    setQuickTapVillains,
    setLinkedNightSessionId,
    configureFromNight,
    setHeroSeatIndex,
    setHeroCard,
    setHeroCards,
    importParsedHand,
    randomizeHeroCards,
    setInputMode,
    setActiveSideTab,
    selectTicket,
    selectSizeId,
    adjustLadderSize,
    resetSizeLadder,
    setApproximateSize,
    confirmTicketAction,
    foldRemainingToHeroOrEnd,
    foldToSeat,
    togglePendingBoardCard,
    commitPendingBoardCards,
    dealRandomPendingStreet,
    revealOpponentHoleCards,
    stepBack,
    resetHand,
    setShorthandTokens,
    setShorthandDraft,
    applyShorthandLine,
    selectNoteActionSeq,
    canRestoreLineSignal,
    legalActionsAt,
    changeAction,
    restoreLine,
    toggleHeroReasonChip,
    setHeroCustomNote,
    setHandNote,
    refreshSavedHands,
    saveCurrentHand,
    loadSavedHand,
    archiveSavedHand,
    applyPreset,
    buildSavedPayload,
    dispose() {
      unsubscribeRepo();
    },
  };
}

let sharedHandRecorderStore: HandRecorderStore | null = null;

export function getSharedHandRecorderStore(): HandRecorderStore {
  if (!sharedHandRecorderStore) {
    sharedHandRecorderStore = createHandRecorderStore();
  }
  return sharedHandRecorderStore;
}

export function resetSharedHandRecorderStore(): void {
  if (sharedHandRecorderStore) {
    sharedHandRecorderStore.dispose();
    sharedHandRecorderStore = null;
  }
}
