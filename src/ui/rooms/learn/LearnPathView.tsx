import { useState } from 'preact/hooks';
import { LearnGuidesPanel } from './LearnGuidesPanel';
import { LEARN_CONCEPT_IDS, type LearnConceptId, type LearnTrainerMode } from '../../../engine-api';
import type { LearnConceptStatus, LearnStore } from '../../../domain/learn';
import {
  EQUITY_INTUITION_BUCKETS,
  EQUITY_INTUITION_SPOTS,
} from '../../../domain/learn/equityIntuitionSpots';
import {
  getFoundationBridge,
  getGtoConcept,
  GTO_CONCEPT_IDS,
  readGtoUnderstoodMap,
  writeGtoUnderstoodMap,
  type GtoConceptId,
} from '../../../domain/learn/gtoConcepts';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import { formatNumber, loc, t, tNodes } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { OptionTickets, type OptionTicketItem } from '../../kit/option-tickets/OptionTickets';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { TeacherStrip } from '../../kit/teacher-strip/TeacherStrip';
import styles from './LearnRoom.module.css';

type LearnTrackFilter = 'all' | 'foundations' | 'gto' | 'exploits';

const GTO_THEORY_IDS: readonly GtoConceptId[] = [
  'range_nut_advantage',
  'mdf_indifference',
  'depth_limited_gto',
];

const EXPLOIT_ICM_IDS: readonly GtoConceptId[] = ['node_locking', 'icm_bubble'];

interface ShapeBarSpec {
  readonly label: string;
  readonly pct: number;
  readonly tone: 'emerald' | 'brass' | 'coral';
}

function getConceptShapeBars(key: string): readonly ShapeBarSpec[] {
  switch (key) {
    case 'range_nut_advantage':
      return [
        { label: loc('Nuts', 'Натсы', 'נאטס'), pct: 92, tone: 'brass' },
        { label: loc('Strong', 'Сильные', 'חזק'), pct: 74, tone: 'emerald' },
        { label: loc('Mid', 'Средние', 'בינוני'), pct: 48, tone: 'emerald' },
        { label: loc('Draws', 'Дро', 'דרוז'), pct: 40, tone: 'brass' },
        { label: loc('Air', 'Воздух', 'אוויר'), pct: 24, tone: 'coral' },
      ];
    case 'node_locking':
      return [
        { label: loc('Value', 'Велью', 'ווליו'), pct: 88, tone: 'emerald' },
        { label: loc('Thin', 'Тонкое', 'דק'), pct: 55, tone: 'brass' },
        { label: loc('Catch', 'Блефкетч', 'קצ׳'), pct: 22, tone: 'coral' },
        { label: loc('Semi', 'Полублеф', 'סמי'), pct: 85, tone: 'coral' },
        { label: loc('Pure', 'Блеф', 'בלוף'), pct: 70, tone: 'coral' },
      ];
    case 'blockers':
      return [
        { label: loc('Nut Blk', 'Блок натс', 'חוסם'), pct: 95, tone: 'emerald' },
        { label: loc('Set Blk', 'Блок сет', 'סט'), pct: 68, tone: 'brass' },
        { label: loc('Neutral', 'Нейтр.', 'ניטרלי'), pct: 42, tone: 'brass' },
        { label: loc('Unblk', 'Не блок', 'פתוח'), pct: 82, tone: 'emerald' },
        { label: loc('Bad Blk', 'Плохой', 'חלש'), pct: 18, tone: 'coral' },
      ];
    case 'multiway':
      return [
        { label: loc('HU Eq', 'Хедз-ап', 'HU'), pct: 78, tone: 'emerald' },
        { label: loc('3-Way', '3-вей', '3-way'), pct: 52, tone: 'brass' },
        { label: loc('4-Way', '4-вей', '4-way'), pct: 36, tone: 'coral' },
        { label: loc('Bluff', 'Блефы', 'בלוף'), pct: 20, tone: 'coral' },
        { label: loc('Nutted', 'Натсы', 'נאטס'), pct: 92, tone: 'emerald' },
      ];
    default:
      return [
        { label: loc('Nuts', 'Натсы', 'נאטס'), pct: 86, tone: 'emerald' },
        { label: loc('Value', 'Велью', 'ווליו'), pct: 70, tone: 'emerald' },
        { label: loc('Showdn', 'ШДВ', 'SDV'), pct: 52, tone: 'brass' },
        { label: loc('Draws', 'Дро', 'דרוז'), pct: 62, tone: 'brass' },
        { label: loc('Bluffs', 'Блеф', 'בלוף'), pct: 34, tone: 'coral' },
      ];
  }
}

interface LearnPathViewProps {
  readonly store: LearnStore;
  readonly onDrillInTraining: () => void;
  readonly onOpenEquity?: () => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
  readonly onOpenTourney?: () => void;
}

const SUIT_GLYPHS: Readonly<Record<string, string>> = {
  s: '\u2660\uFE0E',
  h: '\u2665\uFE0E',
  d: '\u2666\uFE0E',
  c: '\u2663\uFE0E',
};

const CONCEPT_KEYS: Record<
  LearnConceptId,
  { readonly name: MessageKey; readonly one: MessageKey; readonly term: MessageKey }
> = {
  pot_odds: {
    name: 'learn.concept.pot_odds.name',
    one: 'learn.concept.pot_odds.one',
    term: 'learn.concept.pot_odds.term',
  },
  equity: {
    name: 'learn.concept.equity.name',
    one: 'learn.concept.equity.one',
    term: 'learn.concept.equity.term',
  },
  ranges: {
    name: 'learn.concept.ranges.name',
    one: 'learn.concept.ranges.one',
    term: 'learn.concept.ranges.term',
  },
  blockers: {
    name: 'learn.concept.blockers.name',
    one: 'learn.concept.blockers.one',
    term: 'learn.concept.blockers.term',
  },
  position: {
    name: 'learn.concept.position.name',
    one: 'learn.concept.position.one',
    term: 'learn.concept.position.term',
  },
  spr: {
    name: 'learn.concept.spr.name',
    one: 'learn.concept.spr.one',
    term: 'learn.concept.spr.term',
  },
  bluffing: {
    name: 'learn.concept.bluffing.name',
    one: 'learn.concept.bluffing.one',
    term: 'learn.concept.bluffing.term',
  },
  value: {
    name: 'learn.concept.value.name',
    one: 'learn.concept.value.one',
    term: 'learn.concept.value.term',
  },
  multiway: {
    name: 'learn.concept.multiway.name',
    one: 'learn.concept.multiway.one',
    term: 'learn.concept.multiway.term',
  },
};

const STATUS_KEYS: Record<LearnConceptStatus, MessageKey> = {
  understood: 'learn.state.understood',
  in_progress: 'learn.state.in_progress',
  ready: 'learn.state.ready',
  later: 'learn.state.later',
};

function formatCardsInline(cards: readonly string[] | undefined): string {
  if (!cards || cards.length === 0) return '';
  return cards
    .map((code) => {
      const rank = code.slice(0, -1).toUpperCase();
      const suit = SUIT_GLYPHS[code.slice(-1).toLowerCase()] ?? code.slice(-1);
      return `${rank}${suit}`;
    })
    .join(' ');
}

function renderExampleLine(conceptId: LearnConceptId, store: LearnStore) {
  const ex = store.conceptExampleSignal.value;
  if (!ex || ex.conceptId !== conceptId) return null;
  const n = ex.numbers;

  switch (conceptId) {
    case 'pot_odds':
      return tNodes('learn.concept.pot_odds.ex', {
        bet: <PokerNotation>{formatNumber(n.betBb ?? 0)}</PokerNotation>,
        potBeforeBet: <PokerNotation>{formatNumber(n.potBeforeBetBb ?? 0)}</PokerNotation>,
        potBeforeCall: <PokerNotation>{formatNumber(n.potBeforeCallBb ?? 0)}</PokerNotation>,
        potAfterCall: <PokerNotation>{formatNumber(n.potAfterCallBb ?? 0)}</PokerNotation>,
        pct: <PokerNotation>{formatNumber(n.requiredPercent ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
      });
    case 'equity':
      return tNodes('learn.concept.equity.ex', {
        hero: <PokerNotation>{formatCardsInline(ex.cards)}</PokerNotation>,
        villain: <PokerNotation>{formatCardsInline(ex.opponentCards)}</PokerNotation>,
        board: <PokerNotation>{formatCardsInline(ex.board)}</PokerNotation>,
        wins: <PokerNotation>{formatNumber(n.wins ?? 0)}</PokerNotation>,
        trials: <PokerNotation>{formatNumber(n.trials ?? 0)}</PokerNotation>,
        pct: <PokerNotation>{formatNumber(n.equityPercent ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
      });
    case 'ranges':
      return tNodes('learn.concept.ranges.ex', {
        pct: <PokerNotation>{formatNumber(n.openPercent ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
        combos: <PokerNotation>{formatNumber(n.openCombos ?? 0)}</PokerNotation>,
        total: <PokerNotation>{formatNumber(n.totalCombos ?? 1326)}</PokerNotation>,
      });
    case 'blockers':
      return tNodes('learn.concept.blockers.ex', {
        cards: <PokerNotation>{formatCardsInline(ex.cards)}</PokerNotation>,
        full: <PokerNotation>{formatNumber(n.fullCombos ?? 6)}</PokerNotation>,
        rem: <PokerNotation>{formatNumber(n.remainingCombos ?? 3)}</PokerNotation>,
      });
    case 'position':
      return tNodes('learn.concept.position.ex', {
        seats: <PokerNotation>{formatNumber(n.tableSize ?? 6)}</PokerNotation>,
        utg: <PokerNotation>{formatNumber(n.utgBehind ?? 5)}</PokerNotation>,
        sb: <PokerNotation>{formatNumber(n.sbBehind ?? 1)}</PokerNotation>,
      });
    case 'spr':
      return tNodes('learn.concept.spr.ex', {
        pot: <PokerNotation>{formatNumber(n.flopPotBb ?? 5)}</PokerNotation>,
        behind: <PokerNotation>{formatNumber(n.effectiveBehindBb ?? 97.5, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
        spr: <PokerNotation>{formatNumber(n.spr ?? 19.5, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
      });
    case 'bluffing':
      return tNodes('learn.concept.bluffing.ex', {
        bet: <PokerNotation>{formatNumber(n.betBb ?? 5)}</PokerNotation>,
        pot: <PokerNotation>{formatNumber(n.potBeforeBetBb ?? 10)}</PokerNotation>,
        foldPct: <PokerNotation>{formatNumber(n.requiredFoldPercent ?? 33.3, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
      });
    case 'value':
      return tNodes('learn.concept.value.ex', {
        bet: <PokerNotation>{formatNumber(n.betBb ?? 8)}</PokerNotation>,
        pot: <PokerNotation>{formatNumber(n.potBeforeBetBb ?? 12)}</PokerNotation>,
        needPct: <PokerNotation>{formatNumber(n.callerNeedPercent ?? 28.6, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
        mdfPct: <PokerNotation>{formatNumber(n.mdfPercent ?? 71.4, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
      });
    case 'multiway':
      return tNodes('learn.concept.multiway.ex', {
        board: <PokerNotation>{formatCardsInline(ex.board)}</PokerNotation>,
        hero: <PokerNotation>{formatCardsInline(ex.cards)}</PokerNotation>,
        v1: <PokerNotation>{formatCardsInline(ex.opponentCards)}</PokerNotation>,
        v2: <PokerNotation>{formatCardsInline(ex.thirdPlayerCards)}</PokerNotation>,
        huPct: <PokerNotation>{formatNumber(n.headsUpEquityPercent ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
        mwPct: <PokerNotation>{formatNumber(n.threeWayEquityPercent ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</PokerNotation>,
        trials: <PokerNotation>{formatNumber(n.threeWayTrials ?? 903)}</PokerNotation>,
      });
  }
}

export function LearnPathView({
  store,
  onDrillInTraining,
  onOpenEquity,
  onSolveSpot,
  onOpenTourney,
}: LearnPathViewProps) {
  const selectedId = store.selectedConceptIdSignal.value;
  const understoodMap = store.understoodMapSignal.value;
  const ex = store.conceptExampleSignal.value;

  const [selectedGtoId, setSelectedGtoId] = useState<GtoConceptId | null>(null);
  const [trackFilter, setTrackFilter] = useState<LearnTrackFilter>('all');
  const [trainerOpen, setTrainerOpen] = useState<boolean>(true);
  const [gtoUnderstood, setGtoUnderstood] = useState<Partial<Record<GtoConceptId, boolean>>>(() =>
    readGtoUnderstoodMap(),
  );
  const [betPctSlider, setBetPctSlider] = useState<number>(65);
  const [sprStackSlider, setSprStackSlider] = useState<number>(60);
  const [bubbleFactorSlider, setBubbleFactorSlider] = useState<number>(16); // tenths -> 1.6x

  const foundationDoneCount = LEARN_CONCEPT_IDS.filter((id) => understoodMap[id]).length;
  const gtoDoneCount = GTO_CONCEPT_IDS.filter((id) => gtoUnderstood[id]).length;
  const totalConcepts = LEARN_CONCEPT_IDS.length + GTO_CONCEPT_IDS.length;
  const totalDoneCount = foundationDoneCount + gtoDoneCount;
  const understoodPct = Math.round((totalDoneCount / totalConcepts) * 100);
  const nextConceptId = store.getSuggestedNextConcept();

  const toggleGtoUnderstood = (id: GtoConceptId) => {
    setGtoUnderstood((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      writeGtoUnderstoodMap(next);
      return next;
    });
  };

  const showTrainer = selectedId === 'pot_odds' || selectedId === 'equity';
  const trainerMode = store.trainerModeSignal.value;
  const [equityGuessActive, setEquityGuessActive] = useState(false);
  const [equitySpotIdx, setEquitySpotIdx] = useState(0);
  const [equityChosenBucket, setEquityChosenBucket] = useState<number | null>(null);
  const [equityResults, setEquityResults] = useState<(boolean | null)[]>(() =>
    Array.from({ length: EQUITY_INTUITION_SPOTS.length }, () => null),
  );
  const [equitySessionCorrect, setEquitySessionCorrect] = useState(0);
  const [equitySessionTotal, setEquitySessionTotal] = useState(0);

  const trainerRound = store.trainerRoundSignal.value;
  const trainerChosen = store.trainerChosenOptionSignal.value;
  const trainerGrade = store.trainerGradeSignal.value;
  const roundResults = store.trainerRoundResultsSignal.value;
  const recordSummary = store.trainerRecordSummarySignal.value;

  const equitySpot =
    EQUITY_INTUITION_SPOTS[equitySpotIdx % EQUITY_INTUITION_SPOTS.length]!;

  const tickets: OptionTicketItem[] = equityGuessActive
    ? EQUITY_INTUITION_BUCKETS.map((bucket) => {
        let outcome: 'correct' | 'wrong' | undefined;
        if (equityChosenBucket !== null) {
          if (bucket.index === equitySpot.correctBucketIndex) {
            outcome = 'correct';
          } else if (equityChosenBucket === bucket.index) {
            outcome = 'wrong';
          }
        }
        return {
          id: `opt-${bucket.index}`,
          shortcut: String(bucket.index + 1),
          label: bucket.label,
          outcome,
          disabled: equityChosenBucket !== null,
        };
      })
    : trainerRound.options.map((opt, idx) => {
        const label =
          trainerRound.mode === 'pot_odds'
            ? `${formatNumber(opt.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
            : t('learn.trainer.outsUnit', { count: opt.value });

        let outcome: 'correct' | 'wrong' | undefined;
        if (trainerGrade !== null) {
          if (opt.isCorrect) {
            outcome = 'correct';
          } else if (trainerChosen === idx) {
            outcome = 'wrong';
          }
        }

        return {
          id: `opt-${idx}`,
          shortcut: String(idx + 1),
          label,
          outcome,
          disabled: trainerGrade !== null,
        };
      });

  const conceptTierDetail =
    ex?.qualifier === 'price_only'
      ? t('tier.detail.priceOnly')
      : ex?.qualifier === 'known_cards'
        ? t('tier.detail.knownCards')
        : undefined;

  const isUnderstood = Boolean(understoodMap[selectedId]);

  const trainerFeedback = (() => {
    if (equityGuessActive) {
      if (equityChosenBucket === null) return t('learn.trainer.pickPrompt');
      const prefix =
        equityChosenBucket === equitySpot.correctBucketIndex
          ? t('learn.trainer.correctPrefix')
          : t('learn.trainer.wrongPrefix');
      const exactLine = t('learn.trainer.equityGuessExact', {
        pct: formatNumber(equitySpot.exactEquityPct, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }),
        trials: formatNumber(equitySpot.trials),
      });
      return `${prefix} ${exactLine}`;
    }
    if (!trainerGrade) return t('learn.trainer.pickPrompt');
    const prefix = trainerGrade.isCorrect
      ? t('learn.trainer.correctPrefix')
      : t('learn.trainer.wrongPrefix');

    if (trainerGrade.mode === 'pot_odds') {
      const formula = t('learn.trainer.potOddsFormula', {
        bet: formatNumber(trainerGrade.betBb ?? 0),
        potAfterBet: formatNumber(trainerGrade.potAfterBetBb ?? 0),
        pct: formatNumber(trainerGrade.correctValue, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }),
      });
      return `${prefix} ${formula}`;
    }

    const overlapCount = trainerGrade.overlapCount ?? 0;
    const formula =
      overlapCount > 0
        ? t('learn.trainer.outsFormulaOverlap', {
            flush: formatNumber(trainerGrade.flushCount ?? 0),
            straight: formatNumber(trainerGrade.straightCount ?? 0),
            overlap: formatNumber(overlapCount),
            count: formatNumber(trainerGrade.uniqueOutsCount ?? 0),
          })
        : t('learn.trainer.outsFormulaSimple', {
            count: formatNumber(trainerGrade.uniqueOutsCount ?? 0),
          });
    return `${prefix} ${formula}`;
  })();

  const isLastSpot = equityGuessActive
    ? equitySpotIdx >= EQUITY_INTUITION_SPOTS.length - 1
    : trainerRound.spotIndex >= trainerRound.totalSpots - 1;
  const activeUiMode: LearnTrainerMode | 'equity_guess' = equityGuessActive
    ? 'equity_guess'
    : trainerMode;
  const activeRoundResults = equityGuessActive ? equityResults : roundResults;
  const activeSpotIndex = equityGuessActive ? equitySpotIdx : trainerRound.spotIndex;

  const activeGto = selectedGtoId ? getGtoConcept(selectedGtoId) : null;
  const activeFoundationBridge = getFoundationBridge(selectedId);

  const renderInteractiveSlider = (kind: 'pot_odds' | 'bluff' | 'spr' | 'mdf_slider' | 'icm_slider') => {
    if (kind === 'spr') {
      const potBb = 10;
      const spr = sprStackSlider / potBb;
      const commitment =
        spr <= 3
          ? loc(
              'Low SPR: top pair+ is stack-off territory.',
              'Низкий SPR: топ-пара+ уже играет на стек.',
              'SPR נמוך: טופ-פייר+ כבר בטריטוריית אול-אין.',
            )
          : spr <= 7
            ? loc(
                'Mid SPR: strong top pair calls down, two-pair+ stacks off.',
                'Средний SPR: сильная топ-пара коллирует, две пары+ играют на стек.',
                'SPR בינוני: טופ-פייר חזק משווה, זוגיים+ נכנסים אול-אין.',
              )
            : loc(
                'Deep SPR: implied odds dominate; sets and nut draws gain value.',
                'Глубокий SPR: решают имплайд-оддсы; сеты и натс-дро резко растут в цене.',
                'SPR עמוק: אודס גלומים שולטים; סטים ודרוז לנאטס צוברים ערך.',
              );
      const needlePct = Math.min(98, Math.max(2, ((sprStackSlider - 10) / 140) * 100));
      return (
        <div className={styles.interactiveLab}>
          <div className={styles.interactiveHeader}>
            <span className={styles.microLabel}>
              {loc('Live SPR sandbox (10 bb pot)', 'Интерактивный SPR (банк 10 bb)', 'ארגז חול SPR חי (קופה 10 bb)')}
            </span>
            <PokerNotation>{`Stack ${sprStackSlider} bb · SPR ${spr.toFixed(1)}`}</PokerNotation>
          </div>
          <div className={styles.sprZones} aria-hidden="true">
            <div className={styles.visualSegCoral} />
            <div className={styles.visualSegBrass} />
            <div className={styles.visualSegEmerald} />
            <span className={styles.sprNeedle} style={{ left: `${needlePct}%` }} />
          </div>
          <div className={styles.visualLegendRow}>
            <span className={styles.visualLegendItem}>
              <span className={styles.legendSwatchCoral} />
              {loc('≤3 Stack-off', '≤3 На стек', '≤3 אול-אין')}
            </span>
            <span className={styles.visualLegendItem}>
              <span className={styles.legendSwatchBrass} />
              {loc('3 to 7 Mid', '3 до 7 Средний', '3 עד 7 בינוני')}
            </span>
            <span className={styles.visualLegendItem}>
              <span className={styles.legendSwatchEmerald} />
              {loc('7+ Deep', '7+ Глубокий', '7+ עמוק')}
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={150}
            step={5}
            value={sprStackSlider}
            className={styles.labSlider}
            aria-label={loc('Effective stack in big blinds', 'Эффективный стек в bb', 'ערימה אפקטיבית ב-bb')}
            onInput={(e) => setSprStackSlider(Number((e.target as HTMLInputElement).value))}
          />
          <p className={styles.interactiveHint}>{commitment}</p>
        </div>
      );
    }

    if (kind === 'icm_slider') {
      const bf = bubbleFactorSlider / 10;
      const chipEq = 50;
      const icmEq = (bf / (bf + 1)) * 100;
      const extraEq = icmEq - chipEq;
      return (
        <div className={styles.interactiveLab}>
          <div className={styles.interactiveHeader}>
            <span className={styles.microLabel}>
              {loc('Live ICM call-off tax', 'Интерактивный налог ICM', 'מס השוואה של ICM בזמן אמת')}
            </span>
            <PokerNotation>{`BF ${bf.toFixed(1)}x · ${icmEq.toFixed(1)}% (+${extraEq.toFixed(1)}%)`}</PokerNotation>
          </div>
          <div className={styles.visualBarTrack} aria-hidden="true">
            <div className={styles.visualSegEmerald} style={{ width: `${chipEq}%` }} />
            <div className={styles.visualSegCoral} style={{ width: `${Math.max(0, extraEq)}%` }} />
          </div>
          <div className={styles.visualLegendRow}>
            <span className={styles.visualLegendItem}>
              <span className={styles.legendSwatchEmerald} />
              {loc('Chip-EV baseline 50%', 'База по фишкам 50%', 'בסיס צ׳יפים 50%')}
            </span>
            <span className={styles.visualLegendItem}>
              <span className={styles.legendSwatchCoral} />
              {loc(`ICM survival tax +${extraEq.toFixed(1)}%`, `Налог ICM +${extraEq.toFixed(1)}%`, `מס ICM +${extraEq.toFixed(1)}%`)}
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={25}
            step={1}
            value={bubbleFactorSlider}
            className={styles.labSlider}
            aria-label={loc('ICM bubble factor', 'Баббл-фактор ICM', 'פקטור באבל ICM')}
            onInput={(e) => setBubbleFactorSlider(Number((e.target as HTMLInputElement).value))}
          />
          <p className={styles.interactiveHint}>
            {loc(
              `Even in a 50/50 chip-EV flip, ICM demands ${icmEq.toFixed(1)}% equity to call off your tournament life.`,
              `Даже в коинфлипе 50/50 по фишкам ICM требует ${icmEq.toFixed(1)}% эквити для колла на вылет.`,
              `גם בקוינפליפ 50/50 בצ׳יפים, ICM דורש ${icmEq.toFixed(1)}% אקוויטי כדי להשוות על חיי הטורניר.`,
            )}
          </p>
        </div>
      );
    }

    const betFrac = betPctSlider / 100;
    const reqEq = (betFrac / (1 + 2 * betFrac)) * 100;
    const autoFold = (betFrac / (1 + betFrac)) * 100;
    const mdf = (1 / (1 + betFrac)) * 100;
    return (
      <div className={styles.interactiveLab}>
        <div className={styles.interactiveHeader}>
          <span className={styles.microLabel}>
            {loc('Live bet-size sandbox', 'Сайзинг-песочница', 'ארגז חול לגודל הימור')}
          </span>
          <PokerNotation>{`${betPctSlider}% pot`}</PokerNotation>
        </div>
        <div className={styles.visualBarTrack} aria-hidden="true">
          <div className={styles.visualSegEmerald} style={{ width: `${mdf}%` }} />
          <div className={styles.visualSegCoral} style={{ width: `${100 - mdf}%` }} />
        </div>
        <div className={styles.visualLegendRow}>
          <span className={styles.visualLegendItem}>
            <span className={styles.legendSwatchEmerald} />
            {loc(`Defend (MDF) ${mdf.toFixed(1)}%`, `Защита (MDF) ${mdf.toFixed(1)}%`, `הגנה (MDF) ${mdf.toFixed(1)}%`)}
          </span>
          <span className={styles.visualLegendItem}>
            <span className={styles.legendSwatchCoral} />
            {loc(`Max fold ${(100 - mdf).toFixed(1)}%`, `Макс. фолд ${(100 - mdf).toFixed(1)}%`, `מקס׳ פולד ${(100 - mdf).toFixed(1)}%`)}
          </span>
        </div>
        <input
          type="range"
          min={25}
          max={150}
          step={5}
          value={betPctSlider}
          className={styles.labSlider}
          aria-label={loc('Bet size percentage of pot', 'Размер ставки в % банка', 'גודל הימור באחוזים מהקופה')}
          onInput={(e) => setBetPctSlider(Number((e.target as HTMLInputElement).value))}
        />
        <div className={styles.labMetricsRow}>
          <span className={styles.labMetric}>
            {loc('Call needs', 'Колл требует', 'קול דורש')}{' '}
            <strong dir="ltr">{reqEq.toFixed(1)}%</strong>
          </span>
          <span className={styles.labMetric}>
            {loc('Bluff needs', 'Блефу нужно фолдов', 'בלוף דורש פולד')}{' '}
            <strong dir="ltr">{autoFold.toFixed(1)}%</strong>
          </span>
          <span className={styles.labMetric}>
            MDF <strong dir="ltr">{mdf.toFixed(1)}%</strong>
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className={styles.pathLayout}>
      <div className={styles.pathColumn}>
        <Panel label={t('learn.path.heading')} headingLevel="h2">
          <div className={styles.pathMetaRow}>
            <span>
              {loc(
                `${formatNumber(totalDoneCount)} of ${formatNumber(totalConcepts)} marked understood`,
                `Отмечено как понятое: ${formatNumber(totalDoneCount)} из ${formatNumber(totalConcepts)}`,
                `סומנו כמובנים: ${formatNumber(totalDoneCount)} מתוך ${formatNumber(totalConcepts)}`,
              )}
            </span>
            <PokerNotation>{`${understoodPct}%`}</PokerNotation>
          </div>
          <div className={styles.masteryTrack} aria-hidden="true">
            <div className={styles.masteryFill} style={{ width: `${understoodPct}%` }} />
          </div>

          <div className={styles.trackFilterRow} role="group" aria-label={loc('Filter concept tracks', 'Фильтр разделов', 'סינון מסלולים')}>
            {(
              [
                { id: 'all', label: loc('All', 'Все', 'הכל'), cls: '' },
                { id: 'foundations', label: loc('Foundations', 'Основы', 'יסודות'), cls: styles.trackPillEmerald },
                { id: 'gto', label: loc('GTO', 'GTO', 'GTO'), cls: '' },
                { id: 'exploits', label: loc('Exploits', 'Эксплойты', 'אקספלויט'), cls: styles.trackPillCoral },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={cx(
                  styles.trackPill,
                  opt.cls,
                  trackFilter === opt.id && styles.trackPillActive,
                )}
                onClick={() => setTrackFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {(trackFilter === 'all' || trackFilter === 'foundations') && (
            <>
              <div className={cx(styles.trackGroupLabel, styles.trackGroupEmerald)}>
                {loc('Foundations', 'Основы', 'יסודות')}
              </div>
              <div className={styles.pathList}>
                {LEARN_CONCEPT_IDS.map((id, index) => {
                  const status = store.getConceptStatus(id, index);
                  const isSelected = selectedGtoId === null && selectedId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={cx(
                        styles.pathNode,
                        styles.pathNodeEmerald,
                        isSelected && styles.pathNodeActive,
                      )}
                      aria-current={isSelected ? 'step' : undefined}
                      onClick={() => {
                        setSelectedGtoId(null);
                        store.selectConcept(id);
                      }}
                    >
                      <span
                        className={cx(
                          styles.statusDot,
                          status === 'understood' && styles.statusDotEmerald,
                          status === 'in_progress' && styles.statusDotNow,
                          status === 'ready' && styles.statusDotReady,
                          status === 'later' && styles.statusDotLater,
                        )}
                        aria-hidden="true"
                      />
                      <span className={styles.nodeText}>
                        <span className={styles.nodeName}>{t(CONCEPT_KEYS[id].name)}</span>
                        <span className={styles.nodeState}>{t(STATUS_KEYS[status])}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {(trackFilter === 'all' || trackFilter === 'gto') && (
            <>
              <div className={cx(styles.trackGroupLabel, styles.trackGroupBrass)}>
                {loc('GTO & Solver Theory', 'GTO и теория солвера', 'תיאוריית GTO וסולבר')}
              </div>
              <div className={styles.pathList}>
                {GTO_THEORY_IDS.map((gtoId) => {
                  const spec = getGtoConcept(gtoId);
                  const isSelected = selectedGtoId === gtoId;
                  const isDone = Boolean(gtoUnderstood[gtoId]);
                  return (
                    <button
                      key={gtoId}
                      type="button"
                      className={cx(
                        styles.pathNode,
                        styles.pathNodeBrass,
                        isSelected && styles.pathNodeActive,
                      )}
                      aria-current={isSelected ? 'step' : undefined}
                      onClick={() => setSelectedGtoId(gtoId)}
                    >
                      <span
                        className={cx(
                          styles.statusDot,
                          isDone ? styles.statusDotDone : isSelected ? styles.statusDotNow : styles.statusDotReady,
                        )}
                        aria-hidden="true"
                      />
                      <span className={styles.nodeText}>
                        <span className={styles.nodeName}>{spec.name}</span>
                        <span className={styles.nodeState}>{isDone ? t('learn.state.understood') : 'GTO'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {(trackFilter === 'all' || trackFilter === 'exploits') && (
            <>
              <div className={cx(styles.trackGroupLabel, styles.trackGroupCoral)}>
                {loc('Exploits & ICM', 'Эксплойты и ICM', 'אקספלויטים ו-ICM')}
              </div>
              <div className={styles.pathList}>
                {EXPLOIT_ICM_IDS.map((gtoId) => {
                  const spec = getGtoConcept(gtoId);
                  const isSelected = selectedGtoId === gtoId;
                  const isDone = Boolean(gtoUnderstood[gtoId]);
                  return (
                    <button
                      key={gtoId}
                      type="button"
                      className={cx(
                        styles.pathNode,
                        styles.pathNodeCoral,
                        isSelected && styles.pathNodeActive,
                      )}
                      aria-current={isSelected ? 'step' : undefined}
                      onClick={() => setSelectedGtoId(gtoId)}
                    >
                      <span
                        className={cx(
                          styles.statusDot,
                          isDone ? styles.statusDotCoral : isSelected ? styles.statusDotNow : styles.statusDotReady,
                        )}
                        aria-hidden="true"
                      />
                      <span className={styles.nodeText}>
                        <span className={styles.nodeName}>{spec.name}</span>
                        <span className={styles.nodeState}>{isDone ? t('learn.state.understood') : 'EV+'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className={styles.pathFooter}>
            <Button
              variant="secondary"
              onClick={() => {
                setSelectedGtoId(null);
                store.selectConcept(nextConceptId);
              }}
            >
              {t('learn.path.continueWith', {
                concept: t(CONCEPT_KEYS[nextConceptId].name),
              })}
            </Button>
          </div>
        </Panel>
        <LearnGuidesPanel />
      </div>

      <div className={styles.detailColumn}>
        <TeacherStrip
          mood={activeGto ? 'curious' : isUnderstood ? 'approving' : 'speaking'}
          accent={
            activeGto
              ? EXPLOIT_ICM_IDS.includes(activeGto.id)
                ? 'coral'
                : 'brass'
              : 'emerald'
          }
          eyebrow={loc('Study Teacher', 'Наставник · Обучение', 'מורה · למידה')}
          message={
            activeGto
              ? activeGto.interactiveKind
                ? loc(
                    `Key takeaway: ${activeGto.insightLabel}. Drag the live bar below or load the exact board in Solver to see it in action.`,
                    `Главное правило: ${activeGto.insightLabel}. Подвигайте ползунок ниже или откройте эту доску в солвере.`,
                    `כלל מפתח: ${activeGto.insightLabel}. גרור את הסרגל למטה או טען את הלוח בסולבר.`,
                  )
                : loc(
                    `Key takeaway: ${activeGto.insightLabel}. Explore the range shape below or load the exact board in Solver to see it in action.`,
                    `Главное правило: ${activeGto.insightLabel}. Изучите форму диапазона ниже или откройте эту доску в солвере.`,
                    `כלל מפתח: ${activeGto.insightLabel}. בחן את צורת הטווח למטה או טען את הלוח בסולבר.`,
                  )
              : loc(
                  `Rule of thumb: memorize the quick anchor numbers below, then test yourself in 1 spot so it becomes automatic at the table.`,
                  `Правило: запомните базовые ориентиры ниже и проверьте себя на 1 споте, чтобы считать за столом на автомате.`,
                  `כלל אצבע: זכור את מספרי העוגן למטה ובחן את עצמך בספוט אחד כדי שזה יהפוך לאוטומטי בשולחן.`,
                )
          }
          bullets={[
            {
              label: loc('At the table', 'За столом', 'בשולחן'),
              detail: activeGto
                ? activeGto.insightLabel
                : t('learn.concept.keyTerm', { term: t(CONCEPT_KEYS[selectedId].term) }),
            },
            {
              label: loc('Progress', 'Прогресс', 'התקדמות'),
              detail: loc(
                `${totalDoneCount} of ${totalConcepts} concepts marked understood`,
                `Отмечено как понятое: ${totalDoneCount} из ${totalConcepts} тем`,
                `סומנו כמובנים: ${totalDoneCount} מתוך ${totalConcepts} מושגים`,
              ),
            },
            {
              label: loc('Apply it', 'Применение', 'יישום'),
              detail: loc(
                'Drag the live sandbox bar below or jump straight into Solver / Play to test this concept on a real board.',
                'Двигайте ползунок песочницы ниже или откройте Солвер / Игру, чтобы проверить концепцию на живой доске.',
                'גרור את ארגז החול למטה או קפוץ ישר לסולבר / משחק כדי לבדוק את המושג על לוח אמיתי.',
              ),
            },
          ]}
          compact
        />
        {activeGto ? (
          <Panel
            label={loc('Solver theory lab', 'Лаборатория теории солвера', 'מעבדת תיאוריית סולבר')}
            title={activeGto.name}
            headingLevel="h2"
          >
            <div key={activeGto.id} className={styles.conceptBody}>
              <div className={styles.conceptLeadRow}>
                <p className={styles.conceptLead}>{activeGto.lead}</p>
                <ChipButton
                  selected={Boolean(gtoUnderstood[activeGto.id])}
                  onToggle={() => toggleGtoUnderstood(activeGto.id)}
                >
                  {gtoUnderstood[activeGto.id]
                    ? t('learn.concept.understoodBtn')
                    : t('learn.concept.markUnderstood')}
                </ChipButton>
              </div>

              <div className={styles.exampleBox}>
                <div className={styles.exampleHeader}>
                  <span className={styles.microLabel}>{activeGto.insightLabel}</span>
                </div>
                {activeGto.board && (
                  <div className={styles.cardsStrip} dir="ltr">
                    <div className={styles.cardGroup}>
                      {activeGto.board.map((code) => (
                        <PlayingCard key={`gto-${code}`} card={code} size="small" />
                      ))}
                    </div>
                  </div>
                )}
                <p className={styles.exampleText}>{activeGto.insightBody}</p>
                {activeGto.interactiveKind ? (
                  renderInteractiveSlider(activeGto.interactiveKind)
                ) : (
                  <div className={styles.visualAnchor} aria-hidden="true">
                    <span className={styles.microLabel}>
                      {loc('Strategic range shape', 'Форма стратегического диапазона', 'צורת טווח אסטרטגית')}
                    </span>
                    <div className={styles.shapeBars}>
                      {getConceptShapeBars(activeGto.id).map((bar) => (
                        <div key={bar.label} className={styles.shapeCol}>
                          <div className={styles.shapeBarWrap}>
                            <div
                              className={cx(
                                styles.shapeBarFill,
                                bar.tone === 'emerald' && styles.visualSegEmerald,
                                bar.tone === 'brass' && styles.visualSegBrass,
                                bar.tone === 'coral' && styles.visualSegCoral,
                              )}
                              style={{ height: `${bar.pct}%` }}
                            />
                          </div>
                          <span className={styles.shapeBarLabel}>{bar.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className={styles.bridgeBar}>
                <div className={styles.cardGroup}>
                  {activeGto.bridgeKind === 'solver' && activeGto.solverSpot && onSolveSpot && (
                    <Button
                      variant="primary"
                      onClick={() => onSolveSpot(activeGto.solverSpot!)}
                    >
                      {activeGto.bridgeLabel}
                    </Button>
                  )}
                  {activeGto.bridgeKind === 'tourney' && onOpenTourney && (
                    <Button variant="primary" onClick={onOpenTourney}>
                      {activeGto.bridgeLabel}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={onDrillInTraining}>
                    {t('learn.concept.drillBtn')}
                  </Button>
                </div>
              </div>
            </div>
          </Panel>
        ) : (
          <Panel
            label={t('learn.concept.eyebrow')}
            title={t(CONCEPT_KEYS[selectedId].name)}
            headingLevel="h2"
            tier={{ tier: 'exact', detail: conceptTierDetail }}
          >
            <div key={selectedId} className={styles.conceptBody}>
              <div className={styles.conceptLeadRow}>
                <p className={styles.conceptLead}>{t(CONCEPT_KEYS[selectedId].one)}</p>
                <ChipButton
                  selected={isUnderstood}
                  onToggle={() => {
                    void store.toggleConceptUnderstood(selectedId);
                  }}
                >
                  {isUnderstood
                    ? t('learn.concept.understoodBtn')
                    : t('learn.concept.markUnderstood')}
                </ChipButton>
              </div>

              <div className={styles.exampleBox}>
                <div className={styles.exampleHeader}>
                  <span className={styles.microLabel}>{t('learn.concept.workedExample')}</span>
                </div>
                {(ex?.cards || ex?.board) && (
                  <div className={styles.cardsStrip} dir="ltr">
                    {ex.cards && (
                      <div className={styles.cardGroup}>
                        {ex.cards.map((code) => (
                          <PlayingCard key={`hero-${code}`} card={code} size="small" />
                        ))}
                      </div>
                    )}
                    {ex.board && (
                      <div className={styles.cardGroup}>
                        {ex.board.map((code) => (
                          <PlayingCard key={`board-${code}`} card={code} size="small" />
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <p className={styles.exampleText}>{renderExampleLine(selectedId, store)}</p>
                {activeFoundationBridge.interactiveSlider ? (
                  renderInteractiveSlider(activeFoundationBridge.interactiveSlider)
                ) : (
                  <div className={styles.visualAnchor} aria-hidden="true">
                    <span className={styles.microLabel}>
                      {loc('Strategic range shape', 'Форма стратегического диапазона', 'צורת טווח אסטרטגית')}
                    </span>
                    <div className={styles.shapeBars}>
                      {getConceptShapeBars(selectedId).map((bar) => (
                        <div key={bar.label} className={styles.shapeCol}>
                          <div className={styles.shapeBarWrap}>
                            <div
                              className={cx(
                                styles.shapeBarFill,
                                bar.tone === 'emerald' && styles.visualSegEmerald,
                                bar.tone === 'brass' && styles.visualSegBrass,
                                bar.tone === 'coral' && styles.visualSegCoral,
                              )}
                              style={{ height: `${bar.pct}%` }}
                            />
                          </div>
                          <span className={styles.shapeBarLabel}>{bar.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {showTrainer ? (
                <div className={styles.trainerSlot}>
                  <PanelSection>
                    <div className={styles.trainerToggleRow}>
                      <span className={styles.microLabel}>{t('learn.trainer.heading')}</span>
                      <Button
                        variant="secondary"
                        onClick={() => setTrainerOpen((v) => !v)}
                      >
                        {trainerOpen
                          ? loc('Hide practice', 'Скрыть тренажёр', 'הסתר תרגול')
                          : loc('Test yourself', 'Проверить себя', 'בחן את עצמך')}
                      </Button>
                    </div>
                    {trainerOpen && (
                    <div className={styles.trainerStack}>
                      <div className={styles.trainerToolbar}>
                        <SegmentedControl<LearnTrainerMode | 'equity_guess'>
                          options={[
                            { value: 'pot_odds', label: t('learn.trainer.modePotOdds') },
                            { value: 'outs', label: t('learn.trainer.modeOuts') },
                            { value: 'equity_guess', label: t('learn.trainer.modeEquityGuess') },
                          ]}
                          value={activeUiMode}
                          onChange={(nextMode) => {
                            if (nextMode === 'equity_guess') {
                              setEquityGuessActive(true);
                            } else {
                              setEquityGuessActive(false);
                              store.setTrainerMode(nextMode);
                            }
                          }}
                          ariaLabel={t('learn.trainer.ariaMode')}
                        />
                        <div className={styles.progressDots} aria-hidden="true">
                          {activeRoundResults.map((res, idx) => (
                            <span
                              key={idx}
                              className={cx(
                                styles.progressDot,
                                res === true && styles.progressDotHit,
                                res === false && styles.progressDotMiss,
                                res === null && idx === activeSpotIndex && styles.progressDotCurrent,
                              )}
                            />
                          ))}
                        </div>
                      </div>

                      {equityGuessActive ? (
                        <div className={styles.cardsStrip} dir="ltr">
                          <div className={styles.cardGroup}>
                            {equitySpot.heroCards.map((code) => (
                              <PlayingCard key={`eh-${code}`} card={code} size="small" />
                            ))}
                          </div>
                          <div className={styles.cardGroup}>
                            {equitySpot.villainCards.map((code) => (
                              <PlayingCard key={`ev-${code}`} card={code} size="small" />
                            ))}
                          </div>
                          <div className={styles.cardGroup}>
                            {equitySpot.board.map((code) => (
                              <PlayingCard key={`eb-${code}`} card={code} size="small" />
                            ))}
                          </div>
                        </div>
                      ) : (
                        trainerRound.mode === 'outs' &&
                        trainerRound.heroCards &&
                        trainerRound.board && (
                          <div className={styles.cardsStrip} dir="ltr">
                            <div className={styles.cardGroup}>
                              {trainerRound.heroCards.map((code) => (
                                <PlayingCard key={`th-${code}`} card={code} size="small" />
                              ))}
                            </div>
                            <div className={styles.cardGroup}>
                              {trainerRound.board.map((code) => (
                                <PlayingCard key={`tb-${code}`} card={code} size="small" />
                              ))}
                            </div>
                          </div>
                        )
                      )}

                      <p className={styles.trainerPrompt}>
                        {equityGuessActive
                          ? tNodes('learn.trainer.equityGuessPrompt', {
                              hero: <PokerNotation>{formatCardsInline(equitySpot.heroCards)}</PokerNotation>,
                              villain: <PokerNotation>{formatCardsInline(equitySpot.villainCards)}</PokerNotation>,
                              board: <PokerNotation>{formatCardsInline(equitySpot.board)}</PokerNotation>,
                            })
                          : trainerRound.mode === 'pot_odds'
                            ? tNodes('learn.trainer.potOddsPrompt', {
                                pot: <PokerNotation>{formatNumber(trainerRound.potBeforeBetBb ?? 0)}</PokerNotation>,
                                bet: <PokerNotation>{formatNumber(trainerRound.betBb ?? 0)}</PokerNotation>,
                              })
                            : tNodes('learn.trainer.outsPrompt', {
                                board: <PokerNotation>{formatCardsInline(trainerRound.board)}</PokerNotation>,
                                hero: <PokerNotation>{formatCardsInline(trainerRound.heroCards)}</PokerNotation>,
                              })}
                      </p>

                      <OptionTickets
                        tickets={tickets}
                        selectedTicketId={
                          equityGuessActive
                            ? equityChosenBucket !== null
                              ? `opt-${equityChosenBucket}`
                              : undefined
                            : trainerChosen !== null
                              ? `opt-${trainerChosen}`
                              : undefined
                        }
                        onSelectTicket={(ticketId) => {
                          const idx = Number(ticketId.replace('opt-', ''));
                          if (!Number.isInteger(idx)) return;
                          if (equityGuessActive) {
                            if (equityChosenBucket !== null) return;
                            const isCorrect = idx === equitySpot.correctBucketIndex;
                            setEquityChosenBucket(idx);
                            setEquitySessionTotal((n) => n + 1);
                            if (isCorrect) setEquitySessionCorrect((n) => n + 1);
                            setEquityResults((prev) => {
                              const next = [...prev];
                              next[equitySpotIdx] = isCorrect;
                              return next;
                            });
                            void store.recordEquityIntuitionAttempt(equitySpot.id, isCorrect);
                          } else {
                            void store.pickTrainerOption(idx);
                          }
                        }}
                        showConfirm={false}
                        ariaLabel={t('learn.trainer.heading')}
                      />

                      <div className={styles.trainerFeedbackRow} aria-live="polite">
                        <p className={styles.trainerFeedbackText}>{trainerFeedback}</p>
                        {(equityGuessActive ? equityChosenBucket !== null : trainerGrade !== null) && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              if (equityGuessActive) {
                                const nextIdx = (equitySpotIdx + 1) % EQUITY_INTUITION_SPOTS.length;
                                setEquitySpotIdx(nextIdx);
                                setEquityChosenBucket(null);
                                if (nextIdx === 0) {
                                  setEquityResults(
                                    Array.from({ length: EQUITY_INTUITION_SPOTS.length }, () => null),
                                  );
                                }
                              } else {
                                store.nextTrainerSpot();
                              }
                            }}
                          >
                            {isLastSpot
                              ? t('learn.trainer.startOver')
                              : t('learn.trainer.nextSpot')}
                          </Button>
                        )}
                      </div>

                      <p className={styles.trainerRecordLine}>
                        {equityGuessActive
                          ? `${t('learn.trainer.recordEquityGuess', {
                              correct: formatNumber(equitySessionCorrect),
                              total: formatNumber(equitySessionTotal),
                            })}${
                              recordSummary.equityGuessTotal > equitySessionTotal
                                ? ` · ${t('learn.trainer.equityGuessAllTime', {
                                    correct: formatNumber(recordSummary.equityGuessCorrect),
                                    total: formatNumber(recordSummary.equityGuessTotal),
                                  })}`
                                : ''
                            }`
                          : trainerMode === 'pot_odds'
                            ? t('learn.trainer.recordPotOdds', {
                                correct: formatNumber(recordSummary.potOddsCorrect),
                                total: formatNumber(recordSummary.potOddsTotal),
                              })
                            : t('learn.trainer.recordOuts', {
                                correct: formatNumber(recordSummary.outsCorrect),
                                total: formatNumber(recordSummary.outsTotal),
                              })}
                      </p>
                    </div>
                    )}
                  </PanelSection>
                </div>
              ) : null}

              <div className={styles.bridgeBar}>
                <div className={styles.cardGroup}>
                  {activeFoundationBridge.kind === 'solver' &&
                    activeFoundationBridge.solverSpot &&
                    onSolveSpot && (
                      <Button
                        variant="primary"
                        onClick={() => onSolveSpot(activeFoundationBridge.solverSpot!)}
                      >
                        {activeFoundationBridge.label}
                      </Button>
                    )}
                  {activeFoundationBridge.kind === 'equity' && onOpenEquity && (
                    <Button variant="primary" onClick={onOpenEquity}>
                      {activeFoundationBridge.label}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={onDrillInTraining}>
                    {t('learn.concept.drillBtn')}
                  </Button>
                  {!showTrainer && (
                    <Button
                      variant="secondary"
                      onClick={() => store.selectConcept('pot_odds')}
                    >
                      {t('learn.concept.openTrainerBtn')}
                    </Button>
                  )}
                </div>
                <span className={styles.termTriplet}>
                  {t('learn.concept.keyTerm', {
                    term: t(CONCEPT_KEYS[selectedId].term),
                  })}
                </span>
              </div>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
