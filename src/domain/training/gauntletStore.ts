import { computed, signal } from '@preact/signals';
import {
  calculateBubbleFactor,
  lookupBbaPushFoldRow,
  potOddsFacts,
  SOLVED_PILOT_SPOTS,
} from '../../engine-api';

export type GauntletSpotKind = 'push_fold' | 'icm_bubble' | 'pot_odds' | 'flop_cbet' | 'river_catch';

export interface GauntletChoiceOption {
  readonly id: string;
  readonly labelKey: string;
}

export interface GauntletSpot {
  readonly index: number;
  readonly kind: GauntletSpotKind;
  readonly tier: 'verified' | 'exact' | 'estimated';
  readonly handClass: string;
  readonly board: readonly string[];
  readonly promptKey: string;
  readonly promptParams: Readonly<Record<string, string | number>>;
  readonly options: readonly GauntletChoiceOption[];
  readonly correctOptionId: string;
  readonly debriefKey: string;
  readonly debriefParams: Readonly<Record<string, string | number>>;
}

export interface GauntletAnswerRecord {
  readonly spotIndex: number;
  readonly chosenId: string;
  readonly isCorrect: boolean;
}

export interface GauntletChallengeMeta {
  readonly seed: number;
  readonly challengerScore: number | null;
  readonly totalSpots: number;
}

export function encodeGauntletChallenge(seed: number, score?: number): string {
  const safeSeed = Math.max(1, Math.floor(Math.abs(seed)));
  if (typeof score === 'number' && Number.isFinite(score) && score >= 0) {
    return `RLG1:${safeSeed}:${Math.floor(score)}`;
  }
  return `RLG1:${safeSeed}`;
}

export function decodeGauntletChallenge(raw: string): GauntletChallengeMeta | null {
  // Exact shape only: a positive seed of at most 9 digits and an optional 0-5 score.
  const match = /^RLG1:([0-9]{1,9})(?::([0-9]{1,2}))?$/.exec(raw.trim().toUpperCase());
  if (!match) return null;
  const seed = Number(match[1]);
  if (seed < 1) return null;
  const scoreRaw = match[2] !== undefined ? Number(match[2]) : NaN;
  const challengerScore = Number.isInteger(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 5 ? scoreRaw : null;
  return { seed, challengerScore, totalSpots: 5 };
}

export function buildGauntletRun(seed: number): readonly GauntletSpot[] {
  // 1. Push/Fold 10 BB BB-ante (exact DCFR)
  const pfRow = lookupBbaPushFoldRow('BTN', 10);
  const pfCandidates = ['A4o', 'K8s', 'Q9o', '77', 'J7s', '43s'] as const;
  const pfHand = pfCandidates[Math.abs(seed) % pfCandidates.length]!;
  const pfFreq = pfRow.jamFreqByClass[pfHand] ?? 0;
  const pfCorrect = pfFreq >= 0.5 ? 'jam' : 'fold';

  // 2. ICM Bubble 4-handed stone bubble (exact Malmuth-Harville)
  const bubbleRes = calculateBubbleFactor({
    stacks: [60_000, 42_000, 28_000, 12_000],
    payouts: [50, 30, 20],
    heroIndex: 1,
    villainIndex: 0,
    potBeforeActionChips: 45_000,
    callChips: 42_000,
  });
  const flipEquity = 51;
  const icmCorrect = flipEquity >= bubbleRes.icmRequiredEquityPct ? 'call' : 'fold';

  // 3. Exact Pot-Odds Call
  const potChoices = [
    { pot: 12, call: 4, heroEq: 29 },
    { pot: 10, call: 10, heroEq: 28 },
    { pot: 16, call: 4, heroEq: 22 },
  ] as const;
  const po = potChoices[Math.abs(seed + 1) % potChoices.length]!;
  const poFacts = potOddsFacts(po.call * 1000, po.pot * 1000);
  const reqPct = Math.round(poFacts.requiredRawEquity * 1000) / 10;
  const poCorrect = po.heroEq >= reqPct ? 'call' : 'fold';

  // 4. Flop C-Bet texture (Dry vs Wet)
  const isDry = seed % 2 === 0;
  const flopBoard = isDry ? ['Kd', '7c', '2s'] : ['Jh', '9h', '7d'];
  const flopCorrect = isDry ? 'bet_small' : 'check';

  // 5. River Bluff-Catch from verified SOLVED_PILOT_SPOTS[0]
  const riverSpot = SOLVED_PILOT_SPOTS[0]!;
  const checkFreq = Math.round((riverSpot.oopRootActions[0]?.frequency ?? 0.99) * 100);
  const riverCorrect = checkFreq >= 50 ? 'check' : 'bet';

  return [
    {
      index: 0,
      kind: 'push_fold',
      tier: 'verified',
      handClass: pfHand,
      board: [],
      promptKey: 'training.gauntlet.spot.pushFoldPrompt',
      promptParams: { hand: pfHand, pct: Math.round(pfFreq * 100) },
      options: [
        { id: 'jam', labelKey: 'training.gauntlet.opt.jam' },
        { id: 'fold', labelKey: 'training.gauntlet.opt.fold' },
      ],
      correctOptionId: pfCorrect,
      debriefKey: 'training.gauntlet.spot.pushFoldDebrief',
      debriefParams: {
        hand: pfHand,
        pct: Math.round(pfFreq * 100),
        expl: pfRow.exploitabilityBb.toFixed(5),
      },
    },
    {
      index: 1,
      kind: 'icm_bubble',
      tier: 'exact',
      handClass: '88',
      board: [],
      promptKey: 'training.gauntlet.spot.icmPrompt',
      promptParams: {
        heroEq: flipEquity,
        chipReq: bubbleRes.chipEvRequiredEquityPct,
      },
      options: [
        { id: 'call', labelKey: 'training.gauntlet.opt.call' },
        { id: 'fold', labelKey: 'training.gauntlet.opt.fold' },
      ],
      correctOptionId: icmCorrect,
      debriefKey: 'training.gauntlet.spot.icmDebrief',
      debriefParams: {
        bf: bubbleRes.bubbleFactor.toFixed(2),
        icmReq: bubbleRes.icmRequiredEquityPct,
        premium: bubbleRes.riskPremiumPct,
      },
    },
    {
      index: 2,
      kind: 'pot_odds',
      tier: 'exact',
      handClass: 'As9s',
      board: ['Ks', '8s', '3d'],
      promptKey: 'training.gauntlet.spot.potOddsPrompt',
      promptParams: { pot: po.pot, call: po.call, heroEq: po.heroEq },
      options: [
        { id: 'call', labelKey: 'training.gauntlet.opt.call' },
        { id: 'fold', labelKey: 'training.gauntlet.opt.fold' },
      ],
      correctOptionId: poCorrect,
      debriefKey: 'training.gauntlet.spot.potOddsDebrief',
      debriefParams: { reqPct, heroEq: po.heroEq },
    },
    {
      index: 3,
      kind: 'flop_cbet',
      tier: 'estimated',
      handClass: 'AJo',
      board: flopBoard,
      promptKey: isDry
        ? 'training.gauntlet.spot.flopDryPrompt'
        : 'training.gauntlet.spot.flopWetPrompt',
      promptParams: { board: flopBoard.join(' ') },
      options: [
        { id: 'bet_small', labelKey: 'training.gauntlet.opt.bet33' },
        { id: 'check', labelKey: 'training.gauntlet.opt.check' },
      ],
      correctOptionId: flopCorrect,
      debriefKey: isDry
        ? 'training.gauntlet.spot.flopDryDebrief'
        : 'training.gauntlet.spot.flopWetDebrief',
      debriefParams: { board: flopBoard.join(' ') },
    },
    {
      index: 4,
      kind: 'river_catch',
      tier: 'estimated',
      handClass: 'QJs',
      board: riverSpot.board,
      promptKey: 'training.gauntlet.spot.riverPrompt',
      promptParams: { board: riverSpot.board.join(' ') },
      options: [
        { id: 'check', labelKey: 'training.gauntlet.opt.check' },
        { id: 'bet', labelKey: 'training.gauntlet.opt.bet50' },
      ],
      correctOptionId: riverCorrect,
      debriefKey: 'training.gauntlet.spot.riverDebrief',
      debriefParams: { checkPct: checkFreq, expl: riverSpot.exploitabilityPctPot },
    },
  ];
}

export function createGauntletStore(initialSeed = 1) {
  const seedSignal = signal<number>(initialSeed);
  const challengeSignal = signal<GauntletChallengeMeta | null>(null);
  const spotsSignal = computed(() => buildGauntletRun(seedSignal.value));
  const currentIndexSignal = signal<number>(0);
  const answersSignal = signal<readonly GauntletAnswerRecord[]>([]);

  const currentSpotSignal = computed(() => spotsSignal.value[currentIndexSignal.value] ?? null);
  const currentAnswerSignal = computed(
    () => answersSignal.value.find((a) => a.spotIndex === currentIndexSignal.value) ?? null,
  );
  const isCompleteSignal = computed(() => answersSignal.value.length >= spotsSignal.value.length);
  const alignedCountSignal = computed(
    () => answersSignal.value.filter((a) => a.isCorrect).length,
  );

  function submitAnswer(optionId: string) {
    const spot = currentSpotSignal.value;
    if (!spot) return;
    if (answersSignal.value.some((a) => a.spotIndex === spot.index)) return;
    answersSignal.value = [
      ...answersSignal.value,
      {
        spotIndex: spot.index,
        chosenId: optionId,
        isCorrect: optionId === spot.correctOptionId,
      },
    ];
  }

  function nextSpot() {
    if (currentIndexSignal.value < spotsSignal.value.length - 1) {
      currentIndexSignal.value += 1;
    }
  }

  function startNewRun() {
    seedSignal.value += 1;
    challengeSignal.value = null;
    currentIndexSignal.value = 0;
    answersSignal.value = [];
  }

  function loadChallenge(meta: GauntletChallengeMeta) {
    seedSignal.value = meta.seed;
    challengeSignal.value = meta;
    currentIndexSignal.value = 0;
    answersSignal.value = [];
  }

  return {
    seedSignal,
    challengeSignal,
    spotsSignal,
    currentIndexSignal,
    answersSignal,
    currentSpotSignal,
    currentAnswerSignal,
    isCompleteSignal,
    alignedCountSignal,
    submitAnswer,
    nextSpot,
    startNewRun,
    loadChallenge,
  };
}
