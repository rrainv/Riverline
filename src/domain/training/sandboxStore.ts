import { computed, signal } from '@preact/signals';
import {
  computeCausalWhyShift,
  deriveStackGear,
  HOLDEM_DECK,
  preflopHandClassForCards,
  simulateSpotLines,
  type CausalWhyShiftReport,
  type PreflopPoolStyle,
  type SpotSimulationResult,
} from '../../engine-api';
import { activeGameSettingsSignal } from '../gameSettings';

export type SandboxStreetId = 'preflop' | 'flop' | 'turn' | 'river';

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
    label: 'Pagum 45bb · Top Pair Dry Flop',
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
    label: 'Home Game 50bb · 3-Way Wet Flop',
    heroCards: ['Qd', 'Jh'],
    villainCards: ['Th', '9h'],
    boardFull: ['Qh', '8h', '7c', '3s', 'Kd'],
    potBb: 10.5,
    stackBb: 50,
    position: 'CO',
    poolStyle: 'loose_calling',
    bbAnte: false,
    bubbleFactor: 1.0,
    playersInPot: 3,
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
    actionsSignal.value = [];
    userHasActedSignal.value = false;
    revealVillainSignal.value = false;
    simResultSignal.value = null;
  }

  function rewindToStreet(target: SandboxStreetId) {
    const order: readonly SandboxStreetId[] = ['preflop', 'flop', 'turn', 'river'];
    const targetIdx = order.indexOf(target);
    streetSignal.value = target;
    actionsSignal.value = actionsSignal.value.filter(
      (a) => order.indexOf(a.street) <= targetIdx,
    );
    simResultSignal.value = null;
  }

  function submitHeroAction(kind: 'check' | 'bet_33' | 'bet_75' | 'call' | 'fold') {
    const pot = currentPotBbSignal.value;
    const rem = heroRemainingStackBbSignal.value;
    let amountBb = 0;
    let label = 'Check';
    if (kind === 'bet_33') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.33)));
      label = `Bet ${amountBb} bb`;
    } else if (kind === 'bet_75') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.75)));
      label = `Bet ${amountBb} bb`;
    } else if (kind === 'call') {
      const lastVillain = [...actionsSignal.value].reverse().find((a) => a.actor === 'villain');
      amountBb = Math.min(rem, lastVillain?.amountBb ?? round1(pot * 0.33));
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

  function stepVillainBot() {
    const pot = currentPotBbSignal.value;
    const rem = villainRemainingStackBbSignal.value;
    const lastHero = [...actionsSignal.value].reverse().find(
      (a) => a.actor === 'hero' && a.street === streetSignal.value,
    );
    const pool = poolStyleSignal.value;

    let label = 'Check';
    let amountBb = 0;
    if (lastHero && lastHero.amountBb > 0) {
      if (pool === 'tight_passive' && lastHero.amountBb >= pot * 0.35) {
        label = 'Fold';
      } else {
        amountBb = Math.min(rem, lastHero.amountBb);
        label = `Call ${amountBb} bb`;
      }
    } else if (pool === 'standard') {
      amountBb = Math.min(rem, round1(Math.max(1, pot * 0.5)));
      label = `Bet ${amountBb} bb`;
    } else {
      label = 'Check';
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
    heroHandClassSignal,
    stackGearSignal,
    causalReportSignal,
    coachVisibleSignal,

    loadPreset,
    rewindToStreet,
    submitHeroAction,
    stepVillainBot,
    randomizeSpot,
    runMonteCarloSimulation,
  };
}

export type SandboxStore = ReturnType<typeof createSandboxStore>;
