import { computed, signal } from '@preact/signals';
import {
  computeCausalWhyShift,
  deriveStackGear,
  getSharedEngineClient,
  HOLDEM_DECK,
  POKER_ACTION_SCHEMA_VERSION,
  preflopHandClassForCards,
  simulateSpotLines,
  type CausalWhyShiftReport,
  type DuelBotStyleId,
  type EngineClient,
  type PokerState,
  type PreflopPoolStyle,
  type SpotSimulationResult,
} from '../../engine-api';
import { activeGameSettingsSignal } from '../gameSettings';
import {
  getDefaultStudyRepository,
  type SavedHandPayload,
  type StudyRepository,
} from '../storage';
import { createSaveOnce } from '../storage/saveOnce';
import { nextId } from '../nextId';
import { formatShorthandForDuel, toRecordedActions } from './trainingHelpers';

export type SandboxStreetId = 'preflop' | 'flop' | 'turn' | 'river';

export interface ExternalSandboxSpotInput {
  readonly heroCards?: readonly [string, string];
  readonly handClass?: string;
  readonly board?: readonly string[];
  /** The pot as it stands, with any bet waiting for an answer in it. */
  readonly potBb?: number;
  /** Each player's stack before the bet waiting for an answer. */
  readonly stackBb?: number;
  /** A bet the hero has to answer, already in the pot. */
  readonly toCallBb?: number;
  readonly position?: string;
  readonly poolStyle?: PreflopPoolStyle;
  readonly bbAnte?: boolean;
  readonly bubbleFactor?: number;
  readonly playersInPot?: number;
  readonly street?: SandboxStreetId;
}

export const pendingSandboxSeedSignal = signal<ExternalSandboxSpotInput | null>(null);

/** A preset picked outside the sandbox, loaded when the sandbox opens. */
export const pendingSandboxPresetSignal = signal<string | null>(null);

export function queueSandboxSpot(input: ExternalSandboxSpotInput): void {
  pendingSandboxSeedSignal.value = input;
}

export function pickConcreteHandForClass(
  handClass: string,
  blocked: ReadonlySet<string> = new Set(),
): readonly [string, string] {
  const r1 = handClass[0] ?? 'A';
  const r2 = handClass[1] ?? 'K';
  const suited = handClass[2] === 's';
  const suits = ['s', 'h', 'd', 'c'] as const;
  if (r1 === r2) {
    const avail = suits.map((s) => `${r1}${s}`).filter((c) => !blocked.has(c));
    if (avail.length >= 2) return [avail[0]!, avail[1]!];
  } else if (suited) {
    for (const s of suits) {
      const c1 = `${r1}${s}`;
      const c2 = `${r2}${s}`;
      if (!blocked.has(c1) && !blocked.has(c2)) return [c1, c2];
    }
  } else {
    for (const s1 of suits) {
      for (const s2 of suits) {
        if (s1 === s2) continue;
        const c1 = `${r1}${s1}`;
        const c2 = `${r2}${s2}`;
        if (!blocked.has(c1) && !blocked.has(c2)) return [c1, c2];
      }
    }
  }
  const fallback = HOLDEM_DECK.filter((c) => !blocked.has(c));
  return [fallback[0] ?? 'As', fallback[1] ?? 'Kd'];
}

export interface SandboxPresetSpec {
  readonly id: string;
  readonly label: string;
  readonly heroCards: readonly [string, string];
  readonly villainCards: readonly [string, string];
  readonly boardFull: readonly [string, string, string, string, string];
  readonly potBb: number;
  readonly stackBb: number;
  readonly position: string;
  readonly poolStyle: PreflopPoolStyle;
  readonly bbAnte: boolean;
  readonly bubbleFactor: number;
  readonly playersInPot: number;
}

export interface SandboxActionRecord {
  readonly street: SandboxStreetId;
  readonly actor: 'hero' | 'villain';
  readonly label: string;
  readonly amountBb: number;
  readonly potAfterBb: number;
}

export const SANDBOX_PRESETS: readonly SandboxPresetSpec[] = Object.freeze([
  {
    id: 'pagum-top-pair-dry',
    label: '45 bb · Top pair, dry flop',
    heroCards: ['Ah', 'Ks'],
    villainCards: ['Kc', 'Jd'],
    boardFull: ['Kd', '7c', '2s', '4h', '9d'],
    potBb: 7.5,
    stackBb: 45,
    position: 'BTN',
    poolStyle: 'loose_calling',
    bbAnte: true,
    bubbleFactor: 1.0,
    playersInPot: 2,
  },
  {
    id: 'bridge-combo-draw',
    label: 'Bridge 18bb · Combo Draw',
    heroCards: ['Js', 'Ts'],
    villainCards: ['Ac', 'Qh'],
    boardFull: ['Qs', '9s', '4d', '2c', '8h'],
    potBb: 6.5,
    stackBb: 18,
    position: 'BB',
    poolStyle: 'standard',
    bbAnte: true,
    bubbleFactor: 1.25,
    playersInPot: 2,
  },
  {
    id: 'multiway-wet-flop',
    label: 'Home Game 50bb · Wet Flop',
    heroCards: ['Qd', 'Jh'],
    villainCards: ['Th', '9h'],
    boardFull: ['Qh', '8h', '7c', '3s', 'Kd'],
    potBb: 10.5,
    stackBb: 50,
    position: 'CO',
    poolStyle: 'loose_calling',
    bbAnte: false,
    bubbleFactor: 1.0,
    playersInPot: 2,
  },
  {
    id: 'bubble-pressure-25bb',
    label: 'Bubble 25bb · ICM Pressure',
    heroCards: ['Ad', '5d'],
    villainCards: ['Kc', 'Qs'],
    boardFull: ['Kd', '9d', '3c', '6h', '2s'],
    potBb: 7.0,
    stackBb: 25,
    position: 'BTN',
    poolStyle: 'tight_passive',
    bbAnte: true,
    bubbleFactor: 1.75,
    playersInPot: 2,
  },
]);

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** What can still happen on the street shown. */
export interface SandboxBetting {
  readonly canCheckOrBet: boolean;
  readonly canCall: boolean;
  readonly canStepVillain: boolean;
  readonly toCallBb: number;
  readonly over: boolean;
}

/** Differences below this are rounding, not chips owed. */
const OWED_EPSILON_BB = 0.05;

/**
 * Turn order for the sandbox: the hero may act first, a bet must be answered before anything else, a
 * street closes on a call or on a check from both, and nothing follows a fold or a called all-in.
 */
function bettingOf(
  actions: readonly SandboxActionRecord[],
  street: SandboxStreetId,
  heroStackBb: number,
  villainStackBb: number,
  heroActsLast: boolean,
): SandboxBetting {
  const closed = { canCheckOrBet: false, canCall: false, canStepVillain: false, toCallBb: 0 };
  if (actions.some((a) => a.label === 'Fold')) return { ...closed, over: true };
  const here = actions.filter((a) => a.street === street);
  const putIn = (actor: 'hero' | 'villain') =>
    here.filter((a) => a.actor === actor).reduce((sum, a) => sum + a.amountBb, 0);
  const owed = round1(putIn('villain') - putIn('hero'));
  if (owed > OWED_EPSILON_BB && heroStackBb > 0) return { ...closed, canCall: true, toCallBb: owed, over: false };
  if (owed < -OWED_EPSILON_BB && villainStackBb > 0) return { ...closed, canStepVillain: true, over: false };
  if (heroStackBb <= 0 || villainStackBb <= 0) return { ...closed, over: true };
  const last = here.at(-1);
  if (!last) return { ...closed, canCheckOrBet: true, canStepVillain: true, over: false };
  const bothActed = here.some((a) => a.actor === 'hero') && here.some((a) => a.actor === 'villain');
  if (bothActed) return { ...closed, over: false };
  // Acting before them from the last seat means they checked to you, so your check ends the street.
  if (last.actor === 'hero' && heroActsLast) return { ...closed, over: false };
  return last.actor === 'hero'
    ? { ...closed, canStepVillain: true, over: false }
    : { ...closed, canCheckOrBet: true, over: false };
}

const STREET_BOARD_LEN: Readonly<Record<SandboxStreetId, number>> = {
  preflop: 0,
  flop: 3,
  turn: 4,
  river: 5,
};

export function createSandboxStore() {
  const initialPreset = SANDBOX_PRESETS[0]!;
  const presetIdSignal = signal<string>(initialPreset.id);
  const heroCardsSignal = signal<readonly [string, string]>(initialPreset.heroCards);
  const villainCardsSignal = signal<readonly [string, string]>(initialPreset.villainCards);
  const fullBoardSignal = signal<readonly [string, string, string, string, string]>(initialPreset.boardFull);
  const streetSignal = signal<SandboxStreetId>('flop');
  const basePotBbSignal = signal<number>(initialPreset.potBb);
  const stackBbSignal = signal<number>(initialPreset.stackBb);
  const positionSignal = signal<string>(initialPreset.position);
  const poolStyleSignal = signal<PreflopPoolStyle>(
    activeGameSettingsSignal.value.poolStyle ?? initialPreset.poolStyle,
  );
  const bbAnteSignal = signal<boolean>(initialPreset.bbAnte);
  const bubbleFactorSignal = signal<number>(initialPreset.bubbleFactor);
  const playersInPotSignal = signal<number>(initialPreset.playersInPot);

  const askFirstModeSignal = signal<boolean>(false);
  const userHasActedSignal = signal<boolean>(false);
  const revealVillainSignal = signal<boolean>(false);
  const actionsSignal = signal<readonly SandboxActionRecord[]>([]);
  /** A bet that was there when the spot was loaded: starting over keeps it. */
  let openingActions: readonly SandboxActionRecord[] = [];
  const simResultSignal = signal<SpotSimulationResult | null>(null);
  const simSeedSignal = signal<number>(101);

  const visibleBoardSignal = computed<readonly string[]>(() =>
    fullBoardSignal.value.slice(0, STREET_BOARD_LEN[streetSignal.value]),
  );

  const currentPotBbSignal = computed<number>(() => {
    const last = actionsSignal.value.at(-1);
    return last ? last.potAfterBb : basePotBbSignal.value;
  });

  const heroInvestedBbSignal = computed<number>(() =>
    round1(
      actionsSignal.value
        .filter((a) => a.actor === 'hero')
        .reduce((acc, a) => acc + a.amountBb, 0),
    ),
  );

  const villainInvestedBbSignal = computed<number>(() =>
    round1(
      actionsSignal.value
        .filter((a) => a.actor === 'villain')
        .reduce((acc, a) => acc + a.amountBb, 0),
    ),
  );

  const heroRemainingStackBbSignal = computed<number>(() =>
    Math.max(0, round1(stackBbSignal.value - heroInvestedBbSignal.value)),
  );

  const villainRemainingStackBbSignal = computed<number>(() =>
    Math.max(0, round1(stackBbSignal.value - villainInvestedBbSignal.value)),
  );

  const bettingSignal = computed<SandboxBetting>(() =>
    bettingOf(
      actionsSignal.value,
      streetSignal.value,
      heroRemainingStackBbSignal.value,
      villainRemainingStackBbSignal.value,
      streetSignal.value !== 'preflop' && positionSignal.value === 'BTN',
    ),
  );

  const heroHandClassSignal = computed<string>(() =>
    preflopHandClassForCards(heroCardsSignal.value),
  );

  const stackGearSignal = computed(() => deriveStackGear(stackBbSignal.value));

  const causalReportSignal = computed<CausalWhyShiftReport>(() =>
    computeCausalWhyShift({
      position: positionSignal.value,
      stackBb: stackBbSignal.value,
      poolStyle: poolStyleSignal.value,
      bubbleFactor: bubbleFactorSignal.value,
      playersInPot: playersInPotSignal.value,
      street: streetSignal.value,
    }),
  );

  const coachVisibleSignal = computed<boolean>(
    () => !askFirstModeSignal.value || userHasActedSignal.value,
  );

  function loadPreset(presetId: string) {
    const p = SANDBOX_PRESETS.find((x) => x.id === presetId) ?? SANDBOX_PRESETS[0]!;
    presetIdSignal.value = p.id;
    heroCardsSignal.value = p.heroCards;
    villainCardsSignal.value = p.villainCards;
    fullBoardSignal.value = p.boardFull;
    streetSignal.value = 'flop';
    basePotBbSignal.value = p.potBb;
    stackBbSignal.value = p.stackBb;
    positionSignal.value = p.position;
    poolStyleSignal.value = p.poolStyle;
    bbAnteSignal.value = p.bbAnte;
    bubbleFactorSignal.value = p.bubbleFactor;
    playersInPotSignal.value = p.playersInPot;
    openingActions = [];
    actionsSignal.value = [];
    userHasActedSignal.value = false;
    revealVillainSignal.value = false;
    simResultSignal.value = null;
  }

  const openingOnThisStreet = () => openingActions.filter((a) => a.street === streetSignal.value);

  function rewindToStreet(target: SandboxStreetId) {
    const order: readonly SandboxStreetId[] = ['preflop', 'flop', 'turn', 'river'];
    const targetIdx = order.indexOf(target);
    streetSignal.value = target;
    actionsSignal.value = actionsSignal.value.filter(
      (a) => order.indexOf(a.street) <= targetIdx,
    );
    simResultSignal.value = null;
  }

  /** Same spot, cards and opponent, played from its first decision again. */
  function rewindToStart() {
    streetSignal.value = (openingActions[0] ?? actionsSignal.value[0])?.street ?? streetSignal.value;
    actionsSignal.value = openingActions;
    userHasActedSignal.value = false;
    simResultSignal.value = null;
  }

  function submitHeroAction(kind: 'check' | 'bet_33' | 'bet_75' | 'call' | 'fold') {
    const pot = currentPotBbSignal.value;
    const rem = heroRemainingStackBbSignal.value;
    const betting = bettingSignal.value;
    const facing = kind === 'call' || kind === 'fold';
    if (facing ? !betting.canCall : !betting.canCheckOrBet) return;
    let amountBb = 0;
    let label = 'Check';
    if (kind === 'bet_33') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.33)));
      label = `Bet ${amountBb} bb`;
    } else if (kind === 'bet_75') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.75)));
      label = `Bet ${amountBb} bb`;
    } else if (kind === 'call') {
      amountBb = Math.min(rem, betting.toCallBb);
      label = `Call ${amountBb} bb`;
    } else if (kind === 'fold') {
      label = 'Fold';
    }

    const nextPot = round1(pot + amountBb);
    actionsSignal.value = [
      ...actionsSignal.value,
      {
        street: streetSignal.value,
        actor: 'hero',
        label,
        amountBb,
        potAfterBb: nextPot,
      },
    ];
    userHasActedSignal.value = true;
  }

  function pickUnusedCard(blocked: ReadonlySet<string>): string {
    for (const c of HOLDEM_DECK) {
      if (!blocked.has(c)) return c;
    }
    return '2c';
  }

  function setHeroCard(slot: 0 | 1, card: string) {
    const currentHero = [...heroCardsSignal.value] as [string, string];
    if (currentHero[slot] === card) return;
    const otherSlot = slot === 0 ? 1 : 0;
    if (currentHero[otherSlot] === card) {
      currentHero[otherSlot] = currentHero[slot]!;
    }
    currentHero[slot] = card;

    const used = new Set<string>(currentHero);
    const nextBoard = [...fullBoardSignal.value] as [string, string, string, string, string];
    for (let i = 0; i < nextBoard.length; i += 1) {
      if (used.has(nextBoard[i]!)) {
        nextBoard[i] = pickUnusedCard(new Set([...used, ...nextBoard, ...villainCardsSignal.value]));
      }
      used.add(nextBoard[i]!);
    }
    const nextVillain = [...villainCardsSignal.value] as [string, string];
    for (let i = 0; i < nextVillain.length; i += 1) {
      if (used.has(nextVillain[i]!)) {
        nextVillain[i] = pickUnusedCard(new Set([...used, ...nextVillain]));
      }
      used.add(nextVillain[i]!);
    }

    heroCardsSignal.value = currentHero;
    fullBoardSignal.value = nextBoard;
    villainCardsSignal.value = nextVillain;
    actionsSignal.value = openingOnThisStreet();
    simResultSignal.value = null;
  }

  function setBoardCard(slot: 0 | 1 | 2 | 3 | 4, card: string) {
    const nextBoard = [...fullBoardSignal.value] as [string, string, string, string, string];
    if (nextBoard[slot] === card) return;
    if (heroCardsSignal.value.includes(card)) return;
    const existingIdx = nextBoard.indexOf(card);
    if (existingIdx >= 0 && existingIdx !== slot) {
      nextBoard[existingIdx] = nextBoard[slot]!;
    }
    nextBoard[slot] = card;

    const used = new Set<string>([...heroCardsSignal.value, ...nextBoard]);
    const nextVillain = [...villainCardsSignal.value] as [string, string];
    for (let i = 0; i < nextVillain.length; i += 1) {
      if (used.has(nextVillain[i]!)) {
        nextVillain[i] = pickUnusedCard(new Set([...used, ...nextVillain]));
      }
      used.add(nextVillain[i]!);
    }

    fullBoardSignal.value = nextBoard;
    villainCardsSignal.value = nextVillain;
    actionsSignal.value = openingOnThisStreet();
    simResultSignal.value = null;
  }

  function applyExternalSpot(input: ExternalSandboxSpotInput) {
    const used = new Set<string>();
    const inputBoard = (input.board ?? []).slice(0, 5);
    for (const c of inputBoard) used.add(c);

    let hero: readonly [string, string];
    if (input.heroCards && !used.has(input.heroCards[0]) && !used.has(input.heroCards[1])) {
      hero = input.heroCards;
    } else if (input.handClass) {
      hero = pickConcreteHandForClass(input.handClass, used);
    } else {
      hero = heroCardsSignal.value;
    }
    used.add(hero[0]);
    used.add(hero[1]);

    const boardFull: string[] = [...inputBoard];
    while (boardFull.length < 5) {
      const c = pickUnusedCard(used);
      boardFull.push(c);
      used.add(c);
    }
    const v1 = pickUnusedCard(used);
    used.add(v1);
    const v2 = pickUnusedCard(used);
    used.add(v2);

    presetIdSignal.value = 'custom';
    heroCardsSignal.value = hero;
    villainCardsSignal.value = [v1, v2];
    fullBoardSignal.value = [
      boardFull[0]!,
      boardFull[1]!,
      boardFull[2]!,
      boardFull[3]!,
      boardFull[4]!,
    ];
    const inferredStreet: SandboxStreetId =
      input.street ??
      (inputBoard.length >= 5
        ? 'river'
        : inputBoard.length === 4
          ? 'turn'
          : inputBoard.length === 3
            ? 'flop'
            : 'preflop');
    streetSignal.value = inferredStreet;
    const toCallBb = round1(input.toCallBb ?? 0);
    basePotBbSignal.value = Math.max(1.5, round1((input.potBb ?? 6.5) - toCallBb));
    stackBbSignal.value = Math.max(4, round1(input.stackBb ?? activeGameSettingsSignal.value.defaultStackBb));
    positionSignal.value = input.position ?? 'BTN';
    poolStyleSignal.value = input.poolStyle ?? activeGameSettingsSignal.value.poolStyle ?? 'standard';
    bbAnteSignal.value = input.bbAnte ?? activeGameSettingsSignal.value.anteMode === 'bb_ante';
    bubbleFactorSignal.value = Math.max(1, input.bubbleFactor ?? 1);
    playersInPotSignal.value = Math.max(2, Math.round(input.playersInPot ?? 2));
    openingActions =
      toCallBb > OWED_EPSILON_BB
        ? [
            {
              street: inferredStreet,
              actor: 'villain',
              label: `Bet ${toCallBb} bb`,
              amountBb: toCallBb,
              potAfterBb: round1(basePotBbSignal.value + toCallBb),
            },
          ]
        : [];
    actionsSignal.value = openingActions;
    userHasActedSignal.value = false;
    revealVillainSignal.value = false;
    simResultSignal.value = null;
  }

  function buildCanonicalStateForCurrentStreet(
    engine: EngineClient,
    replayCurrentStreetHeroBet = true,
  ): PokerState | null {
    const stackMilliBb = Math.max(3_000, Math.round(stackBbSignal.value * 1000));
    const isTourney = bbAnteSignal.value;
    const rulesRes = engine.sync.createGameRulesSnapshot({
      source: { kind: 'direct' },
      setup: { seatedPlayers: 2 },
      definition: isTourney
        ? {
            schemaVersion: 'game-rules-definition/v1',
            variant: 'no_limit_texas_holdem',
            format: 'tournament',
            tableSize: { minimumSeated: 2, maximumSeated: 10 },
            blinds: { smallBlindMilliBb: 500, bigBlindMilliBb: 1000, chipUnitMilliBb: 100 },
            ante: { type: 'big_blind', amountMilliBb: 1000 },
            straddle: { type: 'none' },
            collectionPolicy: { type: 'none' },
          }
        : {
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
    if (!rulesRes.ok) return null;

    const buttonSeat = positionSignal.value === 'BB' ? 1 : 0;
    const initPayload = {
      handId: `sandbox-${simSeedSignal.value}`,
      rulesSnapshot: rulesRes.data,
      buttonSeat,
      players: [
        { playerId: 'hero', seat: 0, startingStackMilliBb: stackMilliBb },
        { playerId: 'villain', seat: 1, startingStackMilliBb: stackMilliBb },
      ],
    };
    const initRes = isTourney
      ? engine.sync.initializeHandFromGameRulesSnapshot(initPayload)
      : engine.sync.initializeRecordedHand(initPayload);
    if (!initRes.ok) return null;

    const dealRes = engine.sync.applyChance(initRes.data, {
      type: 'deal_hole',
      cardsByPlayer: {
        hero: [...heroCardsSignal.value],
        villain: [...villainCardsSignal.value],
      },
      hiddenPlayerIds: [],
    });
    if (!dealRes.ok) return null;

    let state = dealRes.data;
    const targetStreet = streetSignal.value;
    const board = fullBoardSignal.value;

    // Advance preflop cleanly if target street is postflop
    if (targetStreet !== 'preflop') {
      const preflopSteps = 2;
      for (let i = 0; i < preflopSteps && !state.terminal.isTerminal && state.street === 'preflop'; i += 1) {
        const actor = state.actingPlayerId;
        if (!actor) break;
        const legal = engine.sync.legalActions(state);
        if (!legal.ok) break;
        const actType = legal.data.call.available
          ? 'call'
          : legal.data.check.available
            ? 'check'
            : null;
        if (!actType) break;
        const next = engine.sync.applyAction(state, {
          schemaVersion: POKER_ACTION_SCHEMA_VERSION,
          playerId: actor,
          type: actType,
          amountToMilliBb: null,
        });
        if (!next.ok) break;
        state = next.data;
      }
      if (state.pendingChance?.type === 'deal_flop') {
        const fRes = engine.sync.applyChance(state, {
          type: 'deal_flop',
          cards: [board[0]!, board[1]!, board[2]!],
        });
        if (fRes.ok) state = fRes.data;
      }
    }

    const advanceStreet = (streetName: 'flop' | 'turn', chanceType: 'deal_turn' | 'deal_river', card: string) => {
      for (let i = 0; i < 2 && !state.terminal.isTerminal && state.street === streetName && !state.pendingChance; i += 1) {
        const actor = state.actingPlayerId;
        if (!actor) break;
        const next = engine.sync.applyAction(state, {
          schemaVersion: POKER_ACTION_SCHEMA_VERSION,
          playerId: actor,
          type: 'check',
          amountToMilliBb: null,
        });
        if (!next.ok) break;
        state = next.data;
      }
      if (state.pendingChance?.type === chanceType) {
        const cRes = engine.sync.applyChance(state, { type: chanceType, cards: [card] });
        if (cRes.ok) state = cRes.data;
      }
    };

    if (targetStreet === 'turn' || targetStreet === 'river') {
      advanceStreet('flop', 'deal_turn', board[3]!);
    }
    if (targetStreet === 'river') {
      advanceStreet('turn', 'deal_river', board[4]!);
    }

    // If hero acted on current street, replay so villain is next to act
    if (replayCurrentStreetHeroBet && !state.terminal.isTerminal && !state.pendingChance) {
      const lastHero = [...actionsSignal.value].reverse().find(
        (a) => a.actor === 'hero' && a.street === targetStreet,
      );
      // The hero may sit on the button, where the villain is first to act: that was a check.
      if (lastHero && state.actingPlayerId === 'villain') {
        const checked = engine.sync.applyAction(state, {
          schemaVersion: POKER_ACTION_SCHEMA_VERSION,
          playerId: 'villain',
          type: 'check',
          amountToMilliBb: null,
        });
        if (checked.ok) state = checked.data;
      }
      if (state.actingPlayerId === 'hero' && lastHero) {
        const legal = engine.sync.legalActions(state);
        if (legal.ok) {
          let actType: 'check' | 'bet' | 'raise' | 'call' | 'all_in' | 'fold' = 'check';
          let amountToMilliBb: number | null = null;
          if (lastHero.amountBb > 0 && legal.data.bet.available) {
            actType = 'bet';
            amountToMilliBb = Math.max(
              legal.data.bet.minToMilliBb ?? 1000,
              Math.min(legal.data.bet.maxToMilliBb ?? stackMilliBb, Math.round(lastHero.amountBb * 1000)),
            );
          } else if (lastHero.amountBb > 0 && legal.data.raise.available) {
            actType = 'raise';
            amountToMilliBb = Math.max(
              legal.data.raise.minToMilliBb ?? 2000,
              Math.min(legal.data.raise.maxToMilliBb ?? stackMilliBb, Math.round(lastHero.amountBb * 1000)),
            );
          } else if (lastHero.amountBb > 0 && legal.data.allIn.available) {
            actType = 'all_in';
            amountToMilliBb = legal.data.allIn.amountToMilliBb;
          } else if (legal.data.call.available) {
            actType = 'call';
          }
          const applied = engine.sync.applyAction(state, {
            schemaVersion: POKER_ACTION_SCHEMA_VERSION,
            playerId: 'hero',
            type: actType,
            amountToMilliBb,
          });
          if (applied.ok) state = applied.data;
        }
      }
    }

    return state;
  }

  function stepVillainBot(engine: EngineClient = getSharedEngineClient()) {
    if (!bettingSignal.value.canStepVillain) return;
    const onStreet = actionsSignal.value.filter((a) => a.street === streetSignal.value);
    const sumOf = (actor: 'hero' | 'villain') =>
      onStreet.filter((a) => a.actor === actor).reduce((total, a) => total + a.amountBb, 0);
    const villainOwes = Math.max(0, round1(sumOf('hero') - sumOf('villain')));
    const pot = currentPotBbSignal.value;
    const rem = villainRemainingStackBbSignal.value;
    const pool = poolStyleSignal.value;
    const botStyle: DuelBotStyleId =
      pool === 'loose_calling'
        ? 'loose_aggressive'
        : pool === 'tight_passive'
          ? 'tight_aggressive'
          : 'balanced';

    const state = buildCanonicalStateForCurrentStreet(engine, true);
    if (state && !state.terminal.isTerminal && state.actingPlayerId === 'villain') {
      const infoRes = engine.sync.projectOpponentInformation({
        pokerState: state,
        actorSeat: 1,
        ownCards: villainCardsSignal.value,
      });
      if (infoRes.ok) {
        const botRes = engine.sync.chooseDuelBotAction({
          actorInfo: infoRes.data,
          seed: simSeedSignal.value + actionsSignal.value.length * 37,
          style: botStyle,
          poolStyle: pool,
        });
        // A check cannot answer a bet; if the state disagrees, the rule below decides.
        if (botRes.ok && !(villainOwes > 0 && botRes.data.action.type === 'check')) {
          const act = botRes.data.action;
          let label = 'Check';
          let amountBb = 0;
          if (act.type === 'fold' && villainOwes > 0) {
            label = 'Fold';
          } else if (act.type === 'call' && villainOwes > 0) {
            amountBb = Math.min(rem, villainOwes);
            label = `Call ${amountBb} bb`;
          } else if (act.type === 'bet' || act.type === 'raise' || act.type === 'all_in') {
            const rawBb = act.amountToMilliBb !== null ? round1(act.amountToMilliBb / 1000) : round1(pot * 0.5);
            // A raise has to put in at least what is owed.
            amountBb = Math.min(rem, Math.max(1, villainOwes, rawBb));
            label =
              villainOwes > 0 && amountBb <= villainOwes
                ? `Call ${amountBb} bb`
                : act.type === 'all_in'
                  ? `All-in ${amountBb} bb`
                  : `Bet ${amountBb} bb`;
          }
          const nextPot = round1(pot + amountBb);
          actionsSignal.value = [
            ...actionsSignal.value,
            {
              street: streetSignal.value,
              actor: 'villain',
              label,
              amountBb,
              potAfterBb: nextPot,
            },
          ];
          return;
        }
      }
    }

    // Fallback when the engine state has no villain decision to give
    let label = 'Check';
    let amountBb = 0;
    if (villainOwes > 0) {
      if (pool === 'tight_passive' && villainOwes >= pot * 0.35) {
        label = 'Fold';
      } else {
        amountBb = Math.min(rem, villainOwes);
        label = `Call ${amountBb} bb`;
      }
    } else if (pool === 'standard') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.5)));
      label = `Bet ${amountBb} bb`;
    }
    const nextPot = round1(pot + amountBb);
    actionsSignal.value = [
      ...actionsSignal.value,
      {
        street: streetSignal.value,
        actor: 'villain',
        label,
        amountBb,
        potAfterBb: nextPot,
      },
    ];
  }

  const saveOnce = createSaveOnce<string>();

  async function saveToReview(
    repository: StudyRepository = getDefaultStudyRepository(),
    engine: EngineClient = getSharedEngineClient(),
  ): Promise<string | null> {
    const state = buildCanonicalStateForCurrentStreet(engine, true);
    if (!state) return null;
    const handId = nextId('sandbox-hand');
    const buttonSeat = positionSignal.value === 'BB' ? 1 : 0;
    const payload: SavedHandPayload = {
      handId,
      tablePreset: bbAnteSignal.value ? 'home_game_50bb' : 'six_max_100bb',
      unitLabel: 'bb',
      seatCount: 2,
      startingStackBb: round1(stackBbSignal.value),
      heroPlayerId: 'hero',
      heroSeat: 0,
      heroPositionLabel: positionSignal.value,
      heroCards: heroCardsSignal.value,
      pokerState: state,
      recordedActions: toRecordedActions(state, buttonSeat),
      heroNotes: [],
      handNote: `Sandbox (${poolStyleSignal.value}, ${round1(stackBbSignal.value)} bb)`,
      shorthandLine: formatShorthandForDuel(state),
      savedKind: 'completed_hand',
      tags: ['study'],
      excludedFromObservedPlay: true,
    };
    // The id is new on every press, so it is not part of what makes two saves the same.
    const content = JSON.stringify({ ...payload, handId: '', pokerState: { ...state, handId: '' } });
    return saveOnce(
      content,
      async () => (await repository.saveHand(payload)).objectId,
      async (objectId) => (await repository.listSavedHands()).some((r) => r.objectId === objectId),
    );
  }

  function randomizeSpot() {
    const deck = [...HOLDEM_DECK];
    let seed = (simSeedSignal.value * 1664525 + 1013904223) >>> 0;
    simSeedSignal.value = (seed % 99991) + 1;
    for (let i = deck.length - 1; i > 0; i -= 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = deck[i]!;
      deck[i] = deck[j]!;
      deck[j] = tmp;
    }
    heroCardsSignal.value = [deck[0]!, deck[1]!];
    villainCardsSignal.value = [deck[2]!, deck[3]!];
    fullBoardSignal.value = [deck[4]!, deck[5]!, deck[6]!, deck[7]!, deck[8]!];
    streetSignal.value = 'flop';
    openingActions = [];
    actionsSignal.value = [];
    userHasActedSignal.value = false;
    revealVillainSignal.value = false;
    simResultSignal.value = null;
  }

  function runMonteCarloSimulation(trials = 1_500) {
    const board =
      visibleBoardSignal.value.length >= 3
        ? visibleBoardSignal.value
        : fullBoardSignal.value.slice(0, 3);
    const res = simulateSpotLines({
      heroCards: heroCardsSignal.value,
      board,
      potBb: currentPotBbSignal.value,
      effectiveStackBb: Math.max(1, heroRemainingStackBbSignal.value),
      poolStyle: poolStyleSignal.value,
      trials,
      seed: simSeedSignal.value,
    });
    simResultSignal.value = res;
    return res;
  }

  return {
    presetIdSignal,
    heroCardsSignal,
    villainCardsSignal,
    fullBoardSignal,
    streetSignal,
    visibleBoardSignal,
    basePotBbSignal,
    currentPotBbSignal,
    stackBbSignal,
    heroRemainingStackBbSignal,
    villainRemainingStackBbSignal,
    positionSignal,
    poolStyleSignal,
    bbAnteSignal,
    bubbleFactorSignal,
    playersInPotSignal,
    askFirstModeSignal,
    userHasActedSignal,
    revealVillainSignal,
    actionsSignal,
    simResultSignal,
    bettingSignal,
    heroHandClassSignal,
    stackGearSignal,
    causalReportSignal,
    coachVisibleSignal,

    loadPreset,
    applyExternalSpot,
    setHeroCard,
    setBoardCard,
    rewindToStreet,
    rewindToStart,
    submitHeroAction,
    stepVillainBot,
    saveToReview,
    randomizeSpot,
    runMonteCarloSimulation,
  };
}

export type SandboxStore = ReturnType<typeof createSandboxStore>;
