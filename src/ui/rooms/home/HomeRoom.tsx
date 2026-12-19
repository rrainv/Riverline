import { useEffect, useRef, useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import {
  getNativeCapabilities,
  isTauriDesktop,
  type NativeCapabilities,
} from '../../../domain/desktop/desktopBridge';
import type {
  HomeNextStepAction,
  HomeNextStepItem,
  HomeOfferItem,
  HomeStore,
} from '../../../domain/home';
import type { SavedObjectTagId } from '../../../domain/storage';
import type { StrategyFamilyId, StrategySpotRowId } from '../../../engine-api';
import { formatNumber, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import {
  type HeatGridCell,
  type HeatGridRow,
  type HeatTone,
} from '../../kit/heat-grid/HeatGrid';
import { Lamp, type LampMood } from '../../kit/lamp/Lamp';
import { Panel } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './HomeRoom.module.css';

export interface HomeRoomProps {
  readonly store: HomeStore;
  readonly onOpenTraining: (
    mode: 'hub' | 'sandbox' | 'gauntlet' | 'solver_table' | 'quick_drill' | 'duel' | 'leak_lab' | 'pokerdle',
    leak?: { readonly position: string; readonly familyId: StrategyFamilyId },
  ) => void;
  readonly onOpenStrategy: (
    view: 'playbook' | 'spotMap' | 'builder' | 'leakMap' | 'postflopLab',
    spot?: { readonly rowId: StrategySpotRowId; readonly position: string; readonly leakCellKey?: string },
  ) => void;
  readonly onOpenReview: (handObjectId?: string, filterTag?: SavedObjectTagId) => void;
  readonly onOpenHandRecorder: () => void;
  readonly onOpenEquity: (
    matchupId?: string,
    regular?: { readonly name: string; readonly rangeText: string },
  ) => void;
  readonly onOpenNights: (sessionId?: string, tab?: 'ledger' | 'settle') => void;
  readonly onOpenLearn?: () => void;
}

const FIDGET_RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;
const FIDGET_SUITS = ['s', 'h', 'd', 'c'] as const;

function dealRandomHolding(prev?: readonly [string, string]): readonly [string, string] {
  const deck: string[] = [];
  for (const r of FIDGET_RANKS) {
    for (const s of FIDGET_SUITS) {
      deck.push(`${r}${s}`);
    }
  }
  for (let tries = 0; tries < 6; tries++) {
    const i = Math.floor(Math.random() * deck.length);
    let j = Math.floor(Math.random() * (deck.length - 1));
    if (j >= i) j += 1;
    const pair: readonly [string, string] = i < j ? [deck[i]!, deck[j]!] : [deck[j]!, deck[i]!];
    if (!prev || pair[0] !== prev[0] || pair[1] !== prev[1]) {
      return pair;
    }
  }
  return ['As', 'Ks'];
}

function getEasterEggNickname(c0: string, c1: string): string | null {
  const r0 = FIDGET_RANKS.indexOf(c0[0] as (typeof FIDGET_RANKS)[number]);
  const r1 = FIDGET_RANKS.indexOf(c1[0] as (typeof FIDGET_RANKS)[number]);
  const hi = r0 <= r1 ? c0[0]! : c1[0]!;
  const lo = r0 <= r1 ? c1[0]! : c0[0]!;
  const suited = c0[1] === c1[1];
  const key = `${hi}${lo}`;

  switch (key) {
    case 'AA':
      return 'Pocket Rockets!';
    case 'KK':
      return 'Cowboys';
    case 'QQ':
      return 'Ladies';
    case 'JJ':
      return 'Fishhooks';
    case 'TT':
      return 'Dimes';
    case '88':
      return 'Snowmen';
    case '77':
      return 'Hockey Sticks';
    case '22':
      return 'Ducks';
    case 'AK':
      return 'Big Slick';
    case 'AQ':
      return 'Big Chick';
    case 'AJ':
      return 'Blackjack';
    case 'KQ':
      return 'Royal Couple';
    case 'QJ':
      return 'Maverick';
    case 'T2':
      return suited ? null : 'Doyle Brunson';
    case '72':
      return suited ? null : 'The Hammer';
    case '95':
      return 'Dolly Parton';
    case 'K9':
      return 'Canine';
    case 'A8':
      return "Dead Man's Hand";
    case 'Q7':
      return 'Computer Hand';
    default:
      return null;
  }
}

interface HomeWarmupSpot {
  readonly id: string;
  readonly spotLabel: string;
  readonly heroText: string;
  readonly options: readonly { readonly label: string; readonly pct: number }[];
  readonly bestIdx: number;
  readonly verdict: string;
}

const HOME_WARMUP_SPOTS: readonly HomeWarmupSpot[] = [
  {
    id: 'k72r',
    spotLabel: 'BTN vs BB · K♠ 7♦ 2♣ · 6.5 bb',
    heroText: 'A♥ Q♦',
    options: [
      { label: 'Check', pct: 22 },
      { label: 'Bet 33%', pct: 74 },
      { label: 'Bet 75%', pct: 4 },
    ],
    bestIdx: 1,
    verdict: 'k72r',
  },
  {
    id: '986tt',
    spotLabel: 'BTN vs BB · 9♥ 8♥ 6♣ · 6.5 bb',
    heroText: 'A♠ K♦',
    options: [
      { label: 'Check', pct: 79 },
      { label: 'Bet 33%', pct: 16 },
      { label: 'Bet 75%', pct: 5 },
    ],
    bestIdx: 0,
    verdict: '986tt',
  },
  {
    id: 'a72r',
    spotLabel: 'CO vs BB · A♦ 7♠ 2♥ · 7 bb',
    heroText: 'Q♣ J♣',
    options: [
      { label: 'Check', pct: 28 },
      { label: 'Bet 33%', pct: 68 },
      { label: 'Bet 75%', pct: 4 },
    ],
    bestIdx: 1,
    verdict: 'a72r',
  },
  {
    id: 'q94r',
    spotLabel: '3BP IP · Q♥ 9♦ 4♠ · 22 bb (SPR 2)',
    heroText: 'A♠ Q♠',
    options: [
      { label: 'Check', pct: 18 },
      { label: 'Bet 33%', pct: 64 },
      { label: 'Bet 75%', pct: 18 },
    ],
    bestIdx: 1,
    verdict: 'q94r',
  },
];

function getWarmupVerdict(id: string): string {
  switch (id) {
    case 'k72r':
      return loc(
        'BTN owns range and nut advantage on K-7-2r; small 33% c-bets print with high-card equity.',
        'У BTN преимущество диапазона и натсов на K-7-2r; мелкий контбет 33% отлично работает с оверкартами.',
        'ל-BTN יש יתרון טווח ונאטס על K-7-2r; הימור המשך קטן של 33% עובד מצוין עם קלפים גבוהים.',
      );
    case '986tt':
      return loc(
        'BB holds more two-pair and straights on 9-8-6; protect your check-back range with unimproved overcards.',
        'У BB больше двух пар и стритов на 9-8-6; защищайте чек-бэк не попавшими оверкартами.',
        'ל-BB יש יותר זוגיים וסטרייטים על 9-8-6; הגן על טווח הצ׳ק-בק עם אוברקארדס שלא פגעו.',
      );
    case 'a72r':
      return loc(
        'Dry Ace-high flops heavily favor the preflop raiser; range-betting 33% folds out BB equity cheaply.',
        'Сухие тузовые флопы сильно в пользу префлоп-рейзера; ставка 33% дёшево выбивает эквити BB.',
        'פלופ יבש עם אס נוטה חזק לרייזר; הימור 33% מקפל את האקוויטי של BB בזול.',
      );
    default:
      return loc(
        'At low SPR, 33% sets up a clean turn jam while keeping worse Qx and 9x calling.',
        'При низком SPR ставка 33% готовит чистый пуш на тёрне, удерживая слабые Qx и 9x.',
        'ב-SPR נמוך, 33% מכין אול-אין נקי בטרן ומשאיר ידי Qx ו-9x חלשות בקול.',
      );
  }
}

function getWarmupOptionLabel(label: string): string {
  if (label === 'Check') return loc('Check', 'Чек', 'צ׳ק');
  if (label === 'Bet 33%') return loc('Bet 33%', 'Бет 33%', 'בט 33%');
  if (label === 'Bet 75%') return loc('Bet 75%', 'Бет 75%', 'בט 75%');
  return label;
}

function toneForCompactDelta(delta: number | null, sampleHands: number): HeatTone {
  if (sampleHands === 0 || delta === null) return 'neutral';
  if (delta >= 20) return 'overHigh';
  if (delta > 0) return 'overLow';
  if (delta <= -20) return 'underHigh';
  if (delta < 0) return 'underLow';
  return 'okLow';
}

function formatSignedDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

function formatNightMoneyDisplay(raw: string): string {
  return raw.replace(/\d+(?:\.\d+)?/, (numStr) => {
    const num = Number(numStr);
    if (!Number.isFinite(num)) return numStr;
    const dotIdx = numStr.indexOf('.');
    const decimals = dotIdx >= 0 ? numStr.length - dotIdx - 1 : 0;
    return formatNumber(num, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  });
}

export function HomeRoom({
  store,
  onOpenTraining,
  onOpenStrategy,
  onOpenReview,
  onOpenHandRecorder,
  onOpenEquity,
  onOpenNights,
  onOpenLearn,
}: HomeRoomProps) {
  const [lampWoken, setLampWoken] = useState(false);
  const [fidgetCards, setFidgetCards] = useState<readonly [string, string]>(['Ah', 'Kh']);
  const [fidgetDealTick, setFidgetDealTick] = useState(0);
  const lastFidgetAtRef = useRef(0);
  const [warmupIdx, setWarmupIdx] = useState(
    () => Math.floor(Date.now() / 86_400_000) % HOME_WARMUP_SPOTS.length,
  );
  const [warmupChoice, setWarmupChoice] = useState<number | null>(null);
  const [nativeCaps, setNativeCaps] = useState<NativeCapabilities | null>(null);
  const isDesktop = isTauriDesktop();

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    void getNativeCapabilities().then((caps) => {
      if (alive) setNativeCaps(caps);
    });
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  const triggerCardFidget = () => {
    const now = Date.now();
    if (now - lastFidgetAtRef.current < 180) return;
    lastFidgetAtRef.current = now;
    setFidgetCards((prev) => dealRandomHolding(prev));
    setFidgetDealTick((n) => n + 1);
  };

  const easterEgg = getEasterEggNickname(fidgetCards[0], fidgetCards[1]);
  const activeWarmup = HOME_WARMUP_SPOTS[warmupIdx % HOME_WARMUP_SPOTS.length]!;
  const [guideDismissed, setGuideDismissed] = useState(() => {
    try {
      return typeof window === 'undefined' || window.localStorage.getItem('riverline.study-guide-dismissed.v1') !== '0';
    } catch {
      return true;
    }
  });

  const prefs = appearanceSignal.value;
  const loading = store.loadingSignal.value;
  const greetingBucket = store.greetingBucketSignal.value;
  const visitState = store.visitStateSignal.value;
  const weekly = store.weeklySummarySignal.value;
  const momentum = store.studyMomentumSignal.value;
  const leakMap = store.leakMapSignal.value;
  const topLeak = store.topLeakSignal.value;
  const nextSteps = store.nextStepsSignal.value;
  const nightCard = store.nightCardSignal.value;
  const offers = store.offersSignal.value;
  const habitSummary = store.habitSummarySignal.value;
  const errors = store.sectionErrorsSignal.value;

  const hasAnyError =
    errors.hands || errors.matchups || errors.evidence || errors.training || errors.nights;

  const sampleByPos = new Map<string, number>();
  for (const foot of leakMap.columnFooters) {
    sampleByPos.set(foot.position, foot.sampleHands);
  }

  const snapshotIds = new Set<StrategyFamilyId>([
    'pairs',
    'suited_aces',
    'suited_connectors',
    'offsuit_broadways',
  ]);
  if (topLeak && !snapshotIds.has(topLeak.familyId)) {
    snapshotIds.delete('offsuit_broadways');
    snapshotIds.add(topLeak.familyId);
  }

  const leakRows: HeatGridRow[] = leakMap.rows
    .filter((row) => snapshotIds.has(row.familyId))
    .map((row) => ({
      id: row.familyId,
      label: t(`strategy.family.${row.familyId}`),
      cells: row.cells.map((cell): HeatGridCell => {
        const sampleHands = sampleByPos.get(cell.position) ?? 0;
        const hasData = sampleHands > 0 && cell.available && cell.deltaPoints !== null;
        const label = hasData ? formatSignedDelta(cell.deltaPoints!) : '—';
        return {
          id: `${cell.familyId}|${cell.position}`,
          label,
          ariaLabel: `${t(`strategy.family.${cell.familyId}`)} ${cell.position}: ${label}`,
          tone: toneForCompactDelta(cell.deltaPoints, sampleHands),
        };
      }),
    }));

  void leakRows;
  const lampMood: LampMood = loading
    ? 'thinking'
    : visitState === 'first_visit'
      ? lampWoken
        ? 'speaking'
        : 'curious'
      : topLeak === null && weekly.hasAnyActivity
        ? 'approving'
        : 'idle';

  const runAction = (action: HomeNextStepAction) => {
    switch (action.kind) {
      case 'continue_night':
        onOpenNights(action.sessionId, action.tab);
        break;
      case 'finish_spot':
      case 'review_hand':
        onOpenReview(action.handObjectId);
        break;
      case 'finish_plan':
        onOpenStrategy('builder', { rowId: action.rowId, position: action.position });
        break;
      case 'drill_leak':
        onOpenTraining('leak_lab', { position: action.position, familyId: action.familyId });
        break;
      case 'quick_drill':
        onOpenTraining('quick_drill');
        break;
      case 'record_hand':
        onOpenHandRecorder();
        break;
      case 'open_equity':
        onOpenEquity(action.matchupId);
        break;
      case 'open_learn':
        onOpenLearn?.();
        break;
    }
  };

  const renderStepContent = (step: HomeNextStepItem) => {
    switch (step.kind) {
      case 'continue_night':
        return {
          title: t('home.steps.continueNight.title', { title: step.titleText ?? '' }),
          reason: t('home.steps.continueNight.reason', { count: step.playerCount ?? 0 }),
          cta: t('home.steps.continueNight.cta'),
        };
      case 'finish_spot':
        return {
          title: tNodes('home.steps.finishSpot.title', {
            hand: <PokerNotation>{step.titleText ?? ''}</PokerNotation>,
          }),
          reason: t('home.steps.finishSpot.reason'),
          cta: t('home.steps.finishSpot.cta'),
        };
      case 'finish_plan':
        return {
          title: tNodes('home.steps.finishPlan.title', {
            position: <PokerNotation>{step.position ?? ''}</PokerNotation>,
          }),
          reason: t('home.steps.finishPlan.reason'),
          cta: t('home.steps.finishPlan.cta'),
        };
      case 'drill_leak': {
        const deltaStr = formatSignedDelta(step.deltaPoints ?? 0);
        const familyLabel = step.familyId ? t(`strategy.family.${step.familyId}`) : '';
        return {
          title: tNodes('home.steps.drillLeak.title', {
            family: familyLabel,
            position: <PokerNotation>{step.position ?? ''}</PokerNotation>,
          }),
          reason: step.isWatching
            ? tNodes('home.steps.drillLeak.reasonWatching', {
                delta: <PokerNotation>{deltaStr}</PokerNotation>,
                sample: <PokerNotation>{step.sampleCount ?? 0}</PokerNotation>,
              })
            : tNodes('home.steps.drillLeak.reason', {
                delta: <PokerNotation>{deltaStr}</PokerNotation>,
                sample: <PokerNotation>{step.sampleCount ?? 0}</PokerNotation>,
              }),
          cta: t('home.steps.drillLeak.cta'),
        };
      }
      case 'review_hand':
        return {
          title: tNodes('home.steps.reviewHand.title', {
            hand: <PokerNotation>{step.titleText ?? ''}</PokerNotation>,
          }),
          reason: t('home.steps.reviewHand.reason'),
          cta: t('home.steps.reviewHand.cta'),
        };
      case 'quick_drill':
      default:
        return {
          title: t('home.steps.quickDrill.title'),
          reason: t('home.steps.quickDrill.reason'),
          cta: t('home.steps.quickDrill.cta'),
        };
    }
  };

  const renderOfferContent = (offer: HomeOfferItem) => {
    switch (offer.kind) {
      case 'map_3bet':
        return {
          title: t('home.offers.map3bet.title'),
          reason: t('home.offers.map3bet.reason', { count: offer.unansweredSpotsCount ?? 0 }),
          onClick: () => runAction(offer.action),
        };
      case 'duel_astra':
        return {
          title: t('home.offers.duelAstra.title'),
          reason: t('home.offers.duelAstra.reason'),
          onClick: () => onOpenTraining('duel'),
        };
      case 'reopen_matchup':
        return {
          title: t('home.offers.reopenMatchup.title'),
          reason: tNodes('home.offers.reopenMatchup.reason', {
            matchup: <PokerNotation>{offer.matchupTitle ?? ''}</PokerNotation>,
          }),
          onClick: () => runAction(offer.action),
        };
      case 'explore_equity':
        return {
          title: t('home.offers.exploreEquity.title'),
          reason: t('home.offers.exploreEquity.reason'),
          onClick: () => runAction(offer.action),
        };
      case 'record_hand':
        return {
          title: t('home.offers.recordHand.title'),
          reason: t('home.offers.recordHand.reason'),
          onClick: () => runAction(offer.action),
        };
      case 'learn_concept':
        return {
          title: t('home.offers.learnConcept.title'),
          reason: t('home.offers.learnConcept.reason'),
          onClick: () => runAction(offer.action),
        };
    }
  };

  const dayFormatter = new Intl.DateTimeFormat(prefs.lang, { weekday: 'narrow' });
  const dayLongFormatter = new Intl.DateTimeFormat(prefs.lang, { weekday: 'short' });
  const greetingText = prefs.playerName.trim()
    ? t('home.greeting.named', {
        greeting: t(`home.greeting.${greetingBucket}`).replace(/\.$/, ''),
        name: prefs.playerName.trim(),
      })
    : t(`home.greeting.${greetingBucket}`);
  // The live game night already has its own tile on the right, so never repeat it as the center CTA.
  const primaryStep =
    visitState !== 'first_visit'
      ? nextSteps.find((s) => !(nightCard && s.action.kind === 'continue_night'))
      : undefined;
  const primaryStepContent = primaryStep ? renderStepContent(primaryStep) : undefined;
  void guideDismissed;
  void setGuideDismissed;
  void habitSummary;
  void onOpenLearn;
  void offers;
  void renderOfferContent;

  return (
    <div className={styles.room}>

      {/* Symmetrical 3-Column Card Room Stage (matches C · Card Room mockup) */}
      <div className={styles.cardRoomStage}>
        {/* Left Wing: Extra Tools & Study Context (Leak Map + Night & This Week) */}
        <div className={styles.wingCol}>
          <Panel as="section">
            <div className={styles.engineStatusCard}>
              <svg
                className={styles.panelWatermark}
                viewBox="0 0 120 44"
                aria-hidden="true"
              >
                <path
                  d="M2 36 C 22 34, 34 14, 54 18 C 72 22, 86 8, 118 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx="54" cy="18" r="2.5" fill="currentColor" />
                <circle cx="118" cy="6" r="2.5" fill="currentColor" />
              </svg>
              <div className={styles.leakHeader}>
                <span className={styles.eyebrow}>{loc('Solver Engine', 'Движок солвера', 'מנוע הסולבר')}</span>
                <Button variant="secondary" onClick={() => onOpenStrategy('postflopLab')}>
                  {loc('Open Solver', 'Открыть солвер', 'פתח סולבר')}
                </Button>
              </div>
              <div className={styles.engineBadgeRow}>
                <span className={styles.engineBadgeAccent} dir="ltr">
                  <span className={styles.engineDotLive} aria-hidden="true" />
                  {isDesktop && nativeCaps
                    ? `Rust Native · ${nativeCaps.cpuThreads}T`
                    : loc('Web DCFR Core', 'Web DCFR ядро', 'ליבת Web DCFR')}
                </span>
                <span className={styles.engineBadge}>
                  {nativeCaps?.loadedOnnxModel
                    ? `${loc('Neural', 'Нейросеть', 'מודל עצבי')}: ${nativeCaps.loadedOnnxModel}`
                    : loc('Neural Flop: Standby', 'Нейро-флоп: ожидание', 'פלופ עצבי: המתנה')}
                </span>
              </div>
            </div>
          </Panel>

          <Panel
            as="section"
            tier={
              topLeak
                ? { tier: topLeak.tier, source: t('tier.source.baseline') }
                : undefined
            }
            loading={loading}
          >
            <div className={styles.coachCard}>
              <div className={styles.leakWatermark} aria-hidden="true">
                {Array.from({ length: 18 }).map((_, i) => (
                  <span
                    key={i}
                    className={
                      i === 4 || i === 11
                        ? `${styles.leakGhostCell} ${styles.leakGhostCellAccent}`
                        : i === 7 || i === 14
                          ? `${styles.leakGhostCell} ${styles.leakGhostCellOk}`
                          : styles.leakGhostCell
                    }
                  />
                ))}
              </div>
              <div className={styles.leakHeader}>
                <div className={styles.leakTitleGroup}>
                  <span className={styles.eyebrow}>{t('home.leak.heading')}</span>
                  {topLeak?.isWatching && (
                    <Chip>{t('home.leak.watchingBadge', { count: topLeak.sampleHands })}</Chip>
                  )}
                </div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    onOpenStrategy(
                      'leakMap',
                      topLeak
                        ? {
                            rowId: 'first_in',
                            position: topLeak.position,
                            leakCellKey: topLeak.key,
                          }
                        : undefined,
                    )
                  }
                >
                  {t('home.leak.openLink')}
                </Button>
              </div>

              <div
                className={styles.leakVisSpacer}
                role="img"
                aria-label={t('home.leak.aria')}
              />

              <p className={styles.leakCaption}>
                {topLeak
                  ? topLeak.isWatching
                    ? tNodes('home.leak.captionWatching', {
                        sample: <PokerNotation>{topLeak.sampleHands}</PokerNotation>,
                      })
                    : tNodes('home.leak.captionTop', {
                        family: t(`strategy.family.${topLeak.familyId}`),
                        position: <PokerNotation>{topLeak.position}</PokerNotation>,
                        delta: <PokerNotation>{formatSignedDelta(topLeak.deltaPoints)}</PokerNotation>,
                        sample: <PokerNotation>{topLeak.sampleHands}</PokerNotation>,
                      })
                  : t('home.leak.captionEmpty')}
              </p>
            </div>
          </Panel>

          <Panel loading={loading}>
            <div className={styles.weekHeaderRow}>
              <div className={styles.weekHeadLeft}>
                <span className={styles.eyebrow}>{t('home.week.heading')}</span>
                {momentum.totalXp > 0 && (
                  <span className={styles.levelPill} dir="ltr">
                    {`Lv.${formatNumber(momentum.level)}`}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={styles.weekHeaderLink}
                onClick={() => onOpenTraining('hub')}
              >
                <span>{t('home.week.openTraining')}</span>
                <span aria-hidden="true">›</span>
              </button>
            </div>
            <div className={styles.weekMetrics}>
              <div className={styles.weekMetricItem}>
                <b className={styles.weekMetricValue}>
                  {formatNumber(weekly.sessionsCount, { maximumFractionDigits: 0 })}
                </b>
                <span className={styles.weekMetricLabel}>{t('home.week.sessions')}</span>
              </div>
              <div className={styles.weekMetricItem}>
                <b className={styles.weekMetricValue}>
                  {formatNumber(weekly.spotsCount, { maximumFractionDigits: 0 })}
                </b>
                <span className={styles.weekMetricLabel}>{t('home.week.spots')}</span>
              </div>
              <div className={styles.weekMetricItem}>
                <b className={styles.weekMetricValue}>
                  {formatNumber(weekly.handsRecordedCount, { maximumFractionDigits: 0 })}
                </b>
                <span className={styles.weekMetricLabel}>{t('home.week.hands')}</span>
              </div>
            </div>
            <div className={styles.weekBars} role="list" aria-label={t('home.week.chartAria')}>
              {weekly.days.map((day) => {
                const dateObj = new Date(day.dateMs);
                const shortDay = dayFormatter.format(dateObj);
                const ariaDay = dayLongFormatter.format(dateObj);
                return (
                  <div
                    key={day.dateKey}
                    role="listitem"
                    className={styles.weekDayCol}
                    aria-label={t('home.week.dayAria', {
                      day: ariaDay,
                      spots: day.spotsCount,
                      hands: day.handsCount,
                    })}
                  >
                    <div className={styles.weekBarTrack} aria-hidden="true">
                      {day.heightPct > 0 ? (
                        <span
                          className={styles.weekBarFill}
                          style={{ transform: `scaleY(${day.heightPct / 100})` }}
                        />
                      ) : (
                        <span className={styles.weekBarEmpty} />
                      )}
                    </div>
                    <span className={styles.weekDayLabel}>{shortDay}</span>
                  </div>
                );
              })}
            </div>
            {!weekly.hasAnyActivity && (
              <p className={styles.weekEmptyNote}>{t('home.week.empty')}</p>
            )}
          </Panel>
        </div>

        {/* Center Mosaic: Hero Tile + 2-Tile Bottom Bento Row wrapping underneath */}
        <div className={styles.bentoCenterCol}>
          <section className={styles.cardRoomHero} aria-labelledby="home-greeting-heading" data-tour="home-hero">
            {prefs.showLamp && (
              <div className={styles.lampStage}>
                <Lamp
                  size={44}
                  mood={lampMood}
                  onWake={() => setLampWoken(true)}
                />
              </div>
            )}
            <div className={styles.eyebrow}>{t('home.teacher.eyebrow')}</div>
            <h1 id="home-greeting-heading" className={styles.heroGreeting}>
              {greetingText}
            </h1>
            <p className={styles.heroTeacherLine}>
              {visitState === 'first_visit'
                ? t('home.coach.firstVisitSummary')
                : t('home.coach.returningSummary', { count: nextSteps.length })}
            </p>
            {hasAnyError && <p className={styles.errorNote}>{t('home.coach.partialError')}</p>}

            <button
              type="button"
              className={styles.heroFeltOval}
              data-tour="home-felt"
              onClick={() => onOpenTraining('solver_table')}
              onFocus={triggerCardFidget}
              onMouseEnter={triggerCardFidget}
              aria-label="Play a live hand against the solver"
            >
              <span key={fidgetDealTick} className={styles.heroFeltCards} dir="ltr">
                <span className={styles.flipCardA}>
                  <PlayingCard card={fidgetCards[0]} />
                </span>
                <span className={styles.flipCardB}>
                  <PlayingCard card={fidgetCards[1]} />
                </span>
              </span>
              {easterEgg && (
                <span key={`egg-${fidgetDealTick}`} className={styles.feltEasterEgg}>
                  {easterEgg}
                </span>
              )}
              <span className={styles.feltClickHint}>
                {loc(
                  'Click table to deal a live hand →',
                  'Нажмите на стол, чтобы раздать руку →',
                  '← לחץ על השולחן לחלוקת יד חיה',
                )}
              </span>
            </button>
          </section>

          <div className={styles.bentoBottomRow}>
            <div
              className={styles.bentoWarmupTile}
              data-tour="home-warmup"
              onPointerMove={(e) => {
                const el = e.currentTarget;
                const rect = el.getBoundingClientRect();
                el.style.setProperty('--px', `${Math.round(e.clientX - rect.left)}px`);
                el.style.setProperty('--py', `${Math.round(e.clientY - rect.top)}px`);
              }}
            >
              <div className={styles.warmupTileHead}>
                <span className={styles.eyebrow}>{loc('Daily spot', 'Ежедневный спот', 'ספוט יומי')}</span>
                <span className={styles.warmupSpotPill} dir="ltr">
                  <PokerNotation>{activeWarmup.heroText}</PokerNotation>
                  <span className={styles.warmupDivider}>·</span>
                  <span>{activeWarmup.spotLabel}</span>
                </span>
              </div>
              <div className={styles.warmupBtns}>
                {activeWarmup.options.map((opt, idx) => {
                  const picked = warmupChoice === idx;
                  const isBest = warmupChoice !== null && idx === activeWarmup.bestIdx;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      className={
                        isBest
                          ? `${styles.warmupBtn} ${styles.warmupBtnBest}`
                          : picked
                            ? `${styles.warmupBtn} ${styles.warmupBtnPicked}`
                            : styles.warmupBtn
                      }
                      onClick={() => setWarmupChoice(idx)}
                    >
                      <span>{getWarmupOptionLabel(opt.label)}</span>
                      {warmupChoice !== null && (
                        <span className={styles.warmupPct} dir="ltr">{`${opt.pct}%`}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              {warmupChoice === null && (
                <p className={styles.warmupVerdictText}>
                  {loc(
                    'Pick an action to reveal the baseline mix and quick verdict.',
                    'Выберите действие, чтобы увидеть базовый микс и разбор.',
                    'בחר פעולה כדי לחשוף את מיקס הבסיס וההסבר.',
                  )}
                </p>
              )}
              {warmupChoice !== null && (
                <div className={styles.warmupVerdictRow}>
                  <p className={styles.warmupVerdictText}>{getWarmupVerdict(activeWarmup.verdict)}</p>
                  <div className={styles.warmupVerdictActions}>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setWarmupIdx((i) => (i + 1) % HOME_WARMUP_SPOTS.length);
                        setWarmupChoice(null);
                      }}
                    >
                      {loc('Next spot', 'Следующий спот', 'ספוט הבא')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => onOpenTraining('pokerdle')}
                    >
                      {loc('Daily Pokerdle', 'Pokerdle дня', 'Pokerdle יומי')}
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => onOpenStrategy('postflopLab')}
                    >
                      {loc('Inspect in Solver', 'Открыть в солвере', 'בדוק בסולבר')}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {nightCard ? (
              <Panel>
                <div className={styles.bentoNightTile}>
                  <div className={styles.bentoNightHead}>
                    <span className={styles.eyebrow}>{t('home.night.heading')}</span>
                    <Chip>
                      {nightCard.status === 'settled'
                        ? t('nights.status.settled')
                        : t('nights.status.active')}
                    </Chip>
                  </div>
                  <div className={styles.bentoNightTitleRow}>
                    <span className={styles.bentoNightTitle}>{nightCard.title}</span>
                    <span className={styles.bentoNightTotal} dir="ltr">
                      <PokerNotation>{formatNightMoneyDisplay(nightCard.totalInDisplay)}</PokerNotation>
                    </span>
                  </div>
                  <div className={styles.bentoNightActions}>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        onOpenNights(
                          nightCard.sessionId,
                          nightCard.status === 'settled' ? 'settle' : 'ledger',
                        )
                      }
                    >
                      {t('home.night.openNight')}
                    </Button>
                    {nightCard.firstLinkedHandId && (
                      <Button
                        variant="secondary"
                        onClick={() => onOpenReview(nightCard.firstLinkedHandId!)}
                      >
                        {t('home.night.reviewHand')}
                      </Button>
                    )}
                  </div>
                </div>
              </Panel>
            ) : (
              <Panel>
                <div className={styles.bentoNightTile}>
                  <span className={styles.eyebrow}>
                    {visitState === 'first_visit'
                      ? loc('Quick start', 'Быстрый старт', 'התחלה מהירה')
                      : loc('Recommended next', 'Следующий шаг', 'הצעד הבא')}
                  </span>
                  <span className={styles.bentoNightTitle}>
                    {primaryStepContent ? primaryStepContent.title : t('home.firstVisit.title')}
                  </span>
                  <div className={styles.bentoNightActions}>
                    {primaryStep && primaryStepContent ? (
                      <Button variant="primary" onClick={() => runAction(primaryStep.action)}>
                        {primaryStepContent.cta}
                      </Button>
                    ) : (
                      <Button variant="primary" onClick={onOpenHandRecorder}>
                        {t('home.firstVisit.primaryCta')}
                      </Button>
                    )}
                  </div>
                </div>
              </Panel>
            )}
          </div>
        </div>

        {/* Right Wing: Full-Height Studio Modes Bento Tile */}
        <div className={styles.wingCol}>
          <Panel label={loc('Studio modes', 'Режимы студии', 'מצבי הסטודיו')} fullHeight>
            <div
              className={styles.modeMenuList}
              onPointerMove={(e) => {
                const target = (e.target as HTMLElement | null)?.closest('button');
                if (!target) return;
                const rect = target.getBoundingClientRect();
                target.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
                target.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
              }}
            >
              <button
                type="button"
                className={styles.modeMenuRow}
                onClick={() => onOpenStrategy('postflopLab')}
              >
                <svg viewBox="0 0 96 72" className={styles.modeCardBg} aria-hidden="true">
                  <rect x="18" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.65" />
                  <rect x="36" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.4" />
                  <rect x="54" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.22" />
                  <rect x="72" y="8" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
                  <rect x="18" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.45" />
                  <rect x="36" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.72" />
                  <rect x="54" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.3" />
                  <rect x="72" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.18" />
                  <rect x="18" y="44" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
                  <rect x="36" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.32" />
                  <rect x="54" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.58" />
                  <rect x="72" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.42" />
                </svg>
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" opacity="0.55" />
                    <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" opacity="0.3" />
                    <rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                </span>
                <span className={styles.modeMenuBody}>
                  <span className={styles.modeMenuLabel}>
                    {loc('Postflop DCFR Solver', 'Постфлоп DCFR-солвер', 'סולבר DCFR לפוסטפלופ')}
                  </span>
                  <span className={styles.modeMenuSub}>
                    {loc(
                      '13x13 strategy matrix, node-locking and convergence',
                      'Матрица 13x13, нод-локинг и график сходимости',
                      'מטריצת 13x13, נעילת צמתים וגרף התכנסות',
                    )}
                  </span>
                </span>
                <span className={styles.modeMenuArrow} aria-hidden="true">{loc('›', '›', '‹')}</span>
              </button>
              <button
                type="button"
                className={styles.modeMenuRow}
                onClick={() => onOpenTraining('duel')}
              >
                <svg viewBox="0 0 96 72" className={styles.modeCardBg} aria-hidden="true">
                  <ellipse cx="56" cy="58" rx="34" ry="12" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
                  <rect x="36" y="14" width="22" height="32" rx="3.5" transform="rotate(-10 47 30)" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
                  <rect x="52" y="12" width="22" height="32" rx="3.5" transform="rotate(9 63 28)" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.5" />
                  <circle cx="63" cy="28" r="3" fill="currentColor" opacity="0.65" />
                </svg>
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="8" cy="8" r="2" fill="currentColor" />
                  </svg>
                </span>
                <span className={styles.modeMenuBody}>
                  <span className={styles.modeMenuLabel}>
                    {loc('Heads-up duel vs Astra', 'Хедз-ап дуэль с Astra', 'דו-קרב ראש בראש מול Astra')}
                  </span>
                  <span className={styles.modeMenuSub}>
                    {loc(
                      '10-hand live match with biggest-pot GTO review',
                      'Матч из 10 раздач с GTO-разбором крупнейшего банка',
                      'משחק של 10 ידיים עם סקירת GTO לקופה הגדולה',
                    )}
                  </span>
                </span>
                <span className={styles.modeMenuArrow} aria-hidden="true">{loc('›', '›', '‹')}</span>
              </button>
              <button
                type="button"
                className={styles.modeMenuRow}
                onClick={() => onOpenEquity()}
              >
                <svg viewBox="0 0 96 72" className={styles.modeCardBg} aria-hidden="true">
                  <rect x="18" y="42" width="9" height="20" rx="2" fill="currentColor" opacity="0.28" />
                  <rect x="31" y="30" width="9" height="32" rx="2" fill="currentColor" opacity="0.45" />
                  <rect x="44" y="36" width="9" height="26" rx="2" fill="currentColor" opacity="0.35" />
                  <rect x="57" y="18" width="9" height="44" rx="2" fill="currentColor" opacity="0.65" />
                  <rect x="70" y="10" width="9" height="52" rx="2" fill="currentColor" opacity="0.82" />
                  <path d="M18 38 C32 28, 44 34, 58 18 S74 12, 82 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
                </svg>
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <path d="M2.5 12.5V8.5M6.2 12.5V5.5M9.8 12.5V7M13.5 12.5V3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </span>
                <span className={styles.modeMenuBody}>
                  <span className={styles.modeMenuLabel}>
                    {loc('Equity & runout matrix', 'Эквити и матрица ранаутов', 'אקוויטי ומטריצת ראנאאוטים')}
                  </span>
                  <span className={styles.modeMenuSub}>
                    {isTauriDesktop()
                      ? loc(
                          '45-card native Rust exact runouts and range heat',
                          'Точный расчёт 45 ранаутов на Rust и теплокарта',
                          'חישוב מדויק של 45 ראנאאוטים ב-Rust ומפת חום',
                        )
                      : loc(
                          '45-card exact runout sweep and range heat map',
                          'Точный расчёт 45 ранаутов и теплокарта диапазона',
                          'סריקה מדויקת של 45 ראנאאוטים ומפת חום לטווח',
                        )}
                  </span>
                </span>
                <span className={styles.modeMenuArrow} aria-hidden="true">{loc('›', '›', '‹')}</span>
              </button>
              <button
                type="button"
                className={styles.modeMenuRow}
                onClick={() => onOpenTraining('gauntlet')}
              >
                <svg viewBox="0 0 96 72" className={styles.modeCardBg} aria-hidden="true">
                  <path d="M16 50 L32 38 L48 44 L64 24 L80 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.55" />
                  <circle cx="16" cy="50" r="4" fill="currentColor" opacity="0.4" />
                  <circle cx="32" cy="38" r="4" fill="currentColor" opacity="0.55" />
                  <circle cx="48" cy="44" r="4" fill="currentColor" opacity="0.5" />
                  <circle cx="64" cy="24" r="4.5" fill="currentColor" opacity="0.72" />
                  <circle cx="80" cy="18" r="5.5" fill="currentColor" opacity="0.88" />
                </svg>
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <path d="M9 2L3.5 9h4.2L7 14l5.5-7H8.3L9 2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className={styles.modeMenuBody}>
                  <span className={styles.modeMenuLabel}>
                    {loc('5-spot friend gauntlet', 'Испытание из 5 спотов', 'אתגר 5 ספוטים לחברים')}
                  </span>
                  <span className={styles.modeMenuSub}>
                    {loc(
                      'Timed quiz with shareable RLG1 challenge codes',
                      'Тест на время с кодами вызова RLG1 для друзей',
                      'חידון מתוזמן עם קודי אתגר RLG1 לשיתוף',
                    )}
                  </span>
                </span>
                <span className={styles.modeMenuArrow} aria-hidden="true">{loc('›', '›', '‹')}</span>
              </button>
              <button
                type="button"
                className={styles.modeMenuRow}
                onClick={onOpenHandRecorder}
              >
                <svg viewBox="0 0 96 72" className={styles.modeCardBg} aria-hidden="true">
                  <line x1="16" y1="36" x2="82" y2="36" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
                  <circle cx="22" cy="36" r="4" fill="currentColor" opacity="0.45" />
                  <circle cx="42" cy="36" r="4" fill="currentColor" opacity="0.6" />
                  <circle cx="62" cy="36" r="4" fill="currentColor" opacity="0.72" />
                  <circle cx="80" cy="36" r="5" fill="currentColor" opacity="0.9" />
                  <rect x="52" y="12" width="16" height="20" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.45" />
                  <rect x="64" y="14" width="16" height="20" rx="2.5" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="1.3" />
                </svg>
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <rect x="3" y="2.2" width="10" height="11.6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M5.5 6h5M5.5 8.8h5M5.5 11.4h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                  </svg>
                </span>
                <span className={styles.modeMenuBody}>
                  <span className={styles.modeMenuLabel}>{t('home.firstVisit.primaryCta')}</span>
                  <span className={styles.modeMenuSub}>
                    {loc(
                      'Tap-flow logger, shorthand and inline Check GTO',
                      'Быстрая запись раздач, шортхенд и GTO-проверка',
                      'תיעוד ידיים מהיר, קיצורים ובדיקת GTO מובנית',
                    )}
                  </span>
                </span>
                <span className={styles.modeMenuArrow} aria-hidden="true">{loc('›', '›', '‹')}</span>
              </button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
