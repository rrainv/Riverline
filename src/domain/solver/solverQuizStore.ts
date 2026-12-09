import { computed, signal } from '@preact/signals';
import {
  decodeQuantizedFreqPct,
  type QuantizedFlopGeometryPack,
  type QuantizedFlopPackRow,
  type SolvedComboDetail,
  type SolvedNodeInspection,
} from '../../engine-api';

export interface SolverQuizActionOption {
  readonly label: string;
  readonly kind: 'check' | 'call' | 'fold' | 'bet' | 'raise' | 'all_in';
  readonly frequency: number;
  readonly evBb: number | null;
}

export interface SolverQuizHand {
  readonly index: number;
  readonly cards: readonly [string, string];
  readonly handClass: string;
  readonly actorLabel: 'OOP' | 'IP';
  readonly board: readonly string[];
  readonly potBb: number;
  readonly stackBb: number;
  readonly lineSummary: string;
  readonly options: readonly SolverQuizActionOption[];
  readonly bestActionLabel: string;
  readonly bestEvBb: number | null;
  readonly isCloseCall: boolean;
}

export interface SolverQuizAnswer {
  readonly handIndex: number;
  readonly chosenLabel: string;
  readonly chosenFreq: number;
  readonly evLossBb: number | null;
  readonly isAligned: boolean;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function buildNodeQuizHands(input: {
  readonly inspection: SolvedNodeInspection;
  readonly board: readonly string[];
  readonly potBb: number;
  readonly stackBb: number;
  readonly lineSummary: string;
  readonly seed: number;
  readonly count?: number;
}): readonly SolverQuizHand[] {
  const { inspection, board, potBb, stackBb, lineSummary, seed } = input;
  const targetCount = Math.max(1, Math.min(5, input.count ?? 5));
  const allCombos: SolvedComboDetail[] = Object.values(inspection.combosByHandClass).flat();
  if (allCombos.length === 0) return [];

  // Sort by EV ascending so we can pick stratified hands across value / medium / bluff
  const sorted = [...allCombos].sort((a, b) => a.evBb - b.evBb);
  const picks: SolvedComboDetail[] = [];
  const usedIds = new Set<string>();
  const n = sorted.length;

  for (let slot = 0; slot < Math.min(targetCount, n); slot += 1) {
    const baseIdx = Math.floor(((slot + 0.5) * n) / Math.min(targetCount, n));
    const jitter = Math.abs((seed * 31 + slot * 17) % Math.max(1, Math.floor(n / targetCount) || 1));
    let idx = (baseIdx + jitter) % n;
    for (let probe = 0; probe < n; probe += 1) {
      const candidate = sorted[(idx + probe) % n]!;
      if (!usedIds.has(candidate.comboId)) {
        usedIds.add(candidate.comboId);
        picks.push(candidate);
        break;
      }
    }
  }

  const actorLabel: 'OOP' | 'IP' = inspection.player === 0 ? 'OOP' : 'IP';
  return picks.map((combo, index) => {
    const options: SolverQuizActionOption[] = inspection.actions.map((act) => ({
      label: act.label,
      kind: act.kind,
      frequency: combo.actionFrequencies[act.label] ?? 0,
      evBb: combo.actionEvsBb ? (combo.actionEvsBb[act.label] ?? null) : null,
    }));

    let bestActionLabel = options[0]?.label ?? 'Check';
    let bestFreq = -1;
    let bestEvBb: number | null = null;
    for (const opt of options) {
      if (opt.frequency > bestFreq) {
        bestFreq = opt.frequency;
        bestActionLabel = opt.label;
      }
      if (opt.evBb !== null && (bestEvBb === null || opt.evBb > bestEvBb)) {
        bestEvBb = opt.evBb;
      }
    }

    return {
      index,
      cards: combo.cards,
      handClass: combo.handClass,
      actorLabel,
      board: [...board],
      potBb: inspection.potBb || potBb,
      stackBb,
      lineSummary,
      options,
      bestActionLabel,
      bestEvBb,
      isCloseCall: combo.isCloseCall,
    };
  });
}

export function buildFlopPackQuizHand(
  geometry: QuantizedFlopGeometryPack,
  flopRow: QuantizedFlopPackRow,
): SolverQuizHand {
  const options: SolverQuizActionOption[] = flopRow.oopActions.map((a) => {
    const freq = Math.round(decodeQuantizedFreqPct(a.qFreq) * 10) / 1000;
    const lower = a.label.toLowerCase();
    const kind: SolverQuizActionOption['kind'] = lower.includes('all-in')
      ? 'all_in'
      : lower.startsWith('bet')
        ? 'bet'
        : lower.startsWith('raise')
          ? 'raise'
          : lower.startsWith('call')
            ? 'call'
            : lower.startsWith('fold')
              ? 'fold'
              : 'check';
    return {
      label: a.label,
      kind,
      frequency: freq,
      evBb: null,
    };
  });
  let bestActionLabel = options[0]?.label ?? 'Check';
  let bestFreq = -1;
  for (const opt of options) {
    if (opt.frequency > bestFreq) {
      bestFreq = opt.frequency;
      bestActionLabel = opt.label;
    }
  }
  return {
    index: 0,
    cards: ['As', 'Kd'],
    handClass: 'OOP Range',
    actorLabel: 'OOP',
    board: [...flopRow.cards],
    potBb: geometry.potBb,
    stackBb: geometry.effectiveStackBb,
    lineSummary: geometry.label,
    options,
    bestActionLabel,
    bestEvBb: null,
    isCloseCall: bestFreq < 0.6,
  };
}

export function createSolverQuizStore() {
  const openSignal = signal<boolean>(false);
  const seedSignal = signal<number>(1);
  const handsSignal = signal<readonly SolverQuizHand[]>([]);
  const currentIndexSignal = signal<number>(0);
  const answersSignal = signal<readonly SolverQuizAnswer[]>([]);

  let lastNodeSource: {
    readonly inspection: SolvedNodeInspection;
    readonly board: readonly string[];
    readonly potBb: number;
    readonly stackBb: number;
    readonly lineSummary: string;
  } | null = null;

  const currentHandSignal = computed(() => handsSignal.value[currentIndexSignal.value] ?? null);
  const currentAnswerSignal = computed(
    () => answersSignal.value.find((a) => a.handIndex === currentIndexSignal.value) ?? null,
  );
  const isCompleteSignal = computed(
    () => handsSignal.value.length > 0 && answersSignal.value.length >= handsSignal.value.length,
  );
  const alignedCountSignal = computed(
    () => answersSignal.value.filter((a) => a.isAligned).length,
  );
  const totalEvLossBbSignal = computed(() =>
    round2(answersSignal.value.reduce((acc, a) => acc + (a.evLossBb ?? 0), 0)),
  );

  function startNodeQuiz(source: {
    readonly inspection: SolvedNodeInspection;
    readonly board: readonly string[];
    readonly potBb: number;
    readonly stackBb: number;
    readonly lineSummary: string;
    readonly seed?: number;
  }) {
    lastNodeSource = source;
    const nextSeed = source.seed ?? seedSignal.value;
    seedSignal.value = nextSeed;
    handsSignal.value = buildNodeQuizHands({ ...source, seed: nextSeed, count: 5 });
    currentIndexSignal.value = 0;
    answersSignal.value = [];
    openSignal.value = handsSignal.value.length > 0;
  }

  function submitChoice(actionLabel: string) {
    const hand = currentHandSignal.value;
    if (!hand) return;
    if (answersSignal.value.some((a) => a.handIndex === hand.index)) return;
    const opt = hand.options.find((o) => o.label === actionLabel);
    const chosenFreq = opt?.frequency ?? 0;
    const evLossBb =
      hand.bestEvBb !== null && opt?.evBb !== null && opt?.evBb !== undefined
        ? Math.max(0, round2(hand.bestEvBb - opt.evBb))
        : null;
    const isAligned =
      actionLabel === hand.bestActionLabel ||
      chosenFreq >= 0.25 ||
      (evLossBb !== null && evLossBb <= 0.15);

    answersSignal.value = [
      ...answersSignal.value,
      {
        handIndex: hand.index,
        chosenLabel: actionLabel,
        chosenFreq,
        evLossBb,
        isAligned,
      },
    ];
  }

  function nextHand() {
    if (currentIndexSignal.value < handsSignal.value.length - 1) {
      currentIndexSignal.value += 1;
    }
  }

  function restartWithNewSeed() {
    if (!lastNodeSource) return;
    const nextSeed = seedSignal.value + 1;
    startNodeQuiz({ ...lastNodeSource, seed: nextSeed });
  }

  function closeQuiz() {
    openSignal.value = false;
  }

  return {
    openSignal,
    seedSignal,
    handsSignal,
    currentIndexSignal,
    answersSignal,
    currentHandSignal,
    currentAnswerSignal,
    isCompleteSignal,
    alignedCountSignal,
    totalEvLossBbSignal,
    startNodeQuiz,
    submitChoice,
    nextHand,
    restartWithNewSeed,
    closeQuiz,
  };
}

export type SolverQuizStore = ReturnType<typeof createSolverQuizStore>;
