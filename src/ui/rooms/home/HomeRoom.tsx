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
import { computeWeeklyStudyLetter } from '../../../domain/home/weeklyLetter';
import {
  pinnedNotesSignal,
  removePinnedNote,
} from '../../../domain/notes/pinboardStore';
import { customVillainProfilesSignal } from '../../../domain/profiles/villainProfiles';
import type { SavedObjectTagId } from '../../../domain/storage';
import type { StrategyFamilyId, StrategySpotRowId } from '../../../engine-api';
import { formatNumber, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import {
  HeatGrid,
  type HeatGridCell,
  type HeatGridRow,
  type HeatTone,
} from '../../kit/heat-grid/HeatGrid';
import { Lamp, type LampMood } from '../../kit/lamp/Lamp';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './HomeRoom.module.css';

export interface HomeRoomProps {
  readonly store: HomeStore;
  readonly onOpenTraining: (
    mode: 'hub' | 'sandbox' | 'gauntlet' | 'solver_table' | 'quick_drill' | 'duel' | 'leak_lab',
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
      return 'Doyle Brunson';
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
  const [warmupIdx, setWarmupIdx] = useState(0);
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
  const primaryStep = visitState !== 'first_visit' ? nextSteps[0] : undefined;
  const primaryStepContent = primaryStep ? renderStepContent(primaryStep) : undefined;
  const secondarySteps = visitState !== 'first_visit' ? nextSteps.slice(1) : [];

  return (
    <div className={styles.room}>
      {!guideDismissed && visitState !== 'first_visit' && (
        <Panel title={t('home.guide.heading')}>
          <div className={styles.offerGrid}>
            <Button variant="secondary" onClick={() => (onOpenLearn ? onOpenLearn() : onOpenHandRecorder())}>
              {t('home.guide.step1')}
            </Button>
            <Button variant="secondary" onClick={() => onOpenEquity()}>
              {t('home.guide.step2')}
            </Button>
            <Button variant="secondary" onClick={() => onOpenTraining('quick_drill')}>
              {t('home.guide.step3')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setGuideDismissed(true);
                try {
                  window.localStorage.setItem('riverline.study-guide-dismissed.v1', '1');
                } catch {
                  // Ignore storage errors
                }
              }}
            >
              {t('home.guide.dismiss')}
            </Button>
          </div>
        </Panel>
      )}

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

              {topLeak !== null || visitState !== 'first_visit' ? (
                <div dir="ltr">
                  <HeatGrid
                    variant="leakMap"
                    compact
                    ariaLabel={t('home.leak.aria')}
                    columnHeaders={leakMap.positions}
                    rows={leakRows}
                    activeId={topLeak?.key ?? store.selectedLeakCellKeySignal.value}
                    animateEntrance={false}
                    onActivateCell={(cell) => {
                      store.selectLeakCell(cell.id);
                      const pos = cell.id.split('|')[1];
                      if (pos) {
                        onOpenStrategy('leakMap', {
                          rowId: 'first_in',
                          position: pos,
                          leakCellKey: cell.id,
                        });
                      }
                    }}
                  />
                </div>
              ) : (
                <div className={styles.leakGhostGrid} aria-hidden="true">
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
              )}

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

          {nightCard && (
            <Panel
              label={t('home.night.heading')}
              title={nightCard.title}
              tier={{ tier: 'exact', detail: t('nights.summary.tierDetail') }}
            >
              <div className={styles.nightCardBody}>
                <div className={styles.nightMetaRow}>
                  <Chip>
                    {nightCard.status === 'settled'
                      ? t('nights.status.settled')
                      : t('nights.status.active')}
                  </Chip>
                  <span className={styles.nightFactLine}>
                    {tNodes('home.night.meta', {
                      players: <PokerNotation>{nightCard.playerCount}</PokerNotation>,
                      status:
                        nightCard.status === 'settled'
                          ? t('nights.status.settled')
                          : t('nights.status.active'),
                      hands: <PokerNotation>{nightCard.linkedHandsCount}</PokerNotation>,
                    })}
                  </span>
                </div>
                <p className={styles.nightFactLine}>
                  {tNodes('home.night.totalIn', {
                    amount: <PokerNotation>{nightCard.totalInDisplay}</PokerNotation>,
                  })}
                </p>
                {nightCard.topNetDisplay && nightCard.topNetPlayerName ? (
                  <p className={styles.nightFactLine}>
                    {tNodes('home.night.topResult', {
                      name: nightCard.topNetPlayerName,
                      amount: <PokerNotation>{nightCard.topNetDisplay}</PokerNotation>,
                    })}
                  </p>
                ) : null}
                <div className={styles.actionRow}>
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
          )}

          <Panel loading={loading}>
            <div className={styles.weekHeaderRow}>
              <span className={styles.eyebrow}>{t('home.week.heading')}</span>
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
            {(visitState !== 'first_visit' || momentum.totalXp > 0) && (
              <PanelSection label={t('home.momentum.heading')}>
                <div className={styles.momentumStrip}>
                  <div className={styles.momentumTop}>
                    <span className={styles.momentumRank}>
                      {t('home.momentum.levelRank', {
                        level: formatNumber(momentum.level),
                        rank: t(`home.momentum.rank.${momentum.rankTier}`),
                      })}
                    </span>
                    <span className={styles.momentumXp}>
                      <PokerNotation>
                        {t('home.momentum.xpProgress', {
                          into: formatNumber(momentum.xpIntoLevel),
                          next: formatNumber(momentum.xpForNextLevel),
                          total: formatNumber(momentum.totalXp),
                        })}
                      </PokerNotation>
                    </span>
                  </div>
                  <div className={styles.momentumTrack} aria-hidden="true">
                    <div
                      className={styles.momentumFill}
                      style={{ transform: `scaleX(${Math.max(0.03, momentum.levelProgressPct / 100)})` }}
                    />
                  </div>
                  <div className={styles.momentumPills}>
                    <Chip>
                      {t('home.momentum.activeDays', {
                        count: formatNumber(momentum.activeDaysCount),
                      })}
                    </Chip>
                    <span
                      className={
                        momentum.todayGoalMet
                          ? `${styles.momentumGoalChip} ${styles.momentumGoalMet}`
                          : styles.momentumGoalChip
                      }
                    >
                      {t('home.momentum.todayGoal', {
                        today: formatNumber(momentum.todayUnits),
                        goal: formatNumber(momentum.dailyGoal),
                      })}
                    </span>
                  </div>
                </div>
              </PanelSection>
            )}
            {visitState !== 'first_visit' && habitSummary && (
              <PanelSection label={t('home.habits.heading')}>
                <div className={styles.habitRow}>
                  <div className={styles.habitMeta}>
                    {habitSummary.topTag && (
                      <span className={styles.habitLine}>
                        {t('home.habits.topTag', {
                          tag: t(`review.tags.${habitSummary.topTag}`),
                          count: formatNumber(habitSummary.topTagCount),
                        })}
                        {habitSummary.isWatching && (
                          <Chip>{t('home.habits.watching', { count: habitSummary.topTagCount })}</Chip>
                        )}
                      </span>
                    )}
                    {habitSummary.duelSessionsCount > 0 && (
                      <span className={styles.habitSub}>
                        {t('home.habits.duelsCount', {
                          count: formatNumber(habitSummary.duelSessionsCount),
                        })}
                      </span>
                    )}
                  </div>
                  {habitSummary.topTag && (
                    <Button variant="secondary" onClick={() => onOpenReview(undefined, habitSummary.topTag!)}>
                      {t('home.habits.openReview')}
                    </Button>
                  )}
                </div>
              </PanelSection>
            )}
            {visitState !== 'first_visit' && (() => {
              const letter = computeWeeklyStudyLetter({
                weekly,
                momentum,
                topLeak: store.topLeakSignal.value,
                nights: store.nightsSignal.value,
                trainingSessions: store.trainingSessionsSignal.value,
              });
              const regulars = customVillainProfilesSignal.value;
              return (
                <>
                  <PanelSection label={t('home.letter.heading')}>
                    <div className={styles.habitMeta}>
                      <span className={styles.habitLine}>
                        {t('home.letter.summary', {
                          days: formatNumber(letter.activeDaysCount),
                          spots: formatNumber(letter.totalSpots),
                          hands: formatNumber(letter.handsRecorded),
                        })}
                      </span>
                      {letter.orbitAndDuelSessions > 0 && (
                        <span className={styles.habitSub}>
                          {t('home.letter.tableSummary', {
                            sessions: formatNumber(letter.orbitAndDuelSessions),
                            net: `${letter.orbitAndDuelNetBb > 0 ? '+' : ''}${formatNumber(letter.orbitAndDuelNetBb)}`,
                          })}
                        </span>
                      )}
                    </div>
                    <Button variant="secondary" onClick={() => onOpenTraining('gauntlet')}>
                      {t('home.gauntletCta')}
                    </Button>
                  </PanelSection>
                  {pinnedNotesSignal.value.length > 0 && (
                    <PanelSection label={t('home.pinboard.heading')}>
                      <div className={styles.habitMeta}>
                        {pinnedNotesSignal.value.slice(0, 5).map((note) => (
                          <div key={note.id} className={styles.habitRow}>
                            <div className={styles.habitMeta}>
                              <span className={styles.habitLine}>{note.title}</span>
                              <span className={styles.habitSub}>{note.body}</span>
                            </div>
                            <Button
                              variant="secondary"
                              onClick={() => removePinnedNote(note.id)}
                            >
                              {t('home.pinboard.removeBtn')}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </PanelSection>
                  )}
                  {regulars.length > 0 && (
                    <PanelSection label={t('home.regulars.heading')}>
                      <div className={styles.habitMeta}>
                        {regulars.slice(0, 4).map((reg) => (
                          <div key={reg.id} className={styles.habitRow}>
                            <div className={styles.habitMeta}>
                              <span className={styles.habitLine}>{reg.name}</span>
                              <span className={styles.habitSub}>
                                <PokerNotation>{reg.rangeText}</PokerNotation>
                                {reg.tendencyNote ? ` · ${reg.tendencyNote}` : ''}
                              </span>
                            </div>
                            <Button
                              variant="secondary"
                              onClick={() =>
                                onOpenEquity(undefined, {
                                  name: reg.name,
                                  rangeText: reg.rangeText,
                                })
                              }
                            >
                              {t('home.regulars.openEquityBtn')}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </PanelSection>
                  )}
                </>
              );
            })()}
          </Panel>
        </div>

        {/* Center Stage: Teacher Lamp + Greeting + Glowing Brass Felt Oval + Single Primary CTA */}
        <section className={styles.cardRoomHero} aria-labelledby="home-greeting-heading">
          {prefs.showLamp && (
            <div className={styles.lampStage}>
              <Lamp
                size={72}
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

          <div className={styles.warmupStrip}>
            <div className={styles.warmupStripTop}>
              <span className={styles.warmupSpotPill} dir="ltr">
                <PokerNotation>{activeWarmup.heroText}</PokerNotation>
                <span className={styles.warmupDivider}>·</span>
                <span>{activeWarmup.spotLabel}</span>
              </span>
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
            </div>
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
                    variant="primary"
                    onClick={() => onOpenStrategy('postflopLab')}
                  >
                    {loc('Inspect in Solver', 'Открыть в солвере', 'בדוק בסולבר')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {visitState === 'first_visit' ? (
            <div className={styles.heroCtaStack}>
              <p className={styles.heroSubtitle}>{t('home.firstVisit.title')}</p>
            </div>
          ) : primaryStep && primaryStepContent ? (
            <div className={styles.heroCtaStack}>
              <p className={styles.heroSubtitle}>{primaryStepContent.title}</p>
              <p className={styles.heroReason}>{primaryStepContent.reason}</p>
              <div className={styles.heroActionRow}>
                <Button variant="primary" onClick={() => runAction(primaryStep.action)}>
                  {primaryStepContent.cta}
                </Button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Right Wing: Zero-Duplicate Studio Modes Showcase */}
        <div className={styles.wingCol}>
          <Panel label={loc('Studio modes', 'Режимы студии', 'מצבי הסטודיו')}>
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
                    {loc(
                      '45-card native Rust exact runouts and range heat',
                      'Точный расчёт 45 ранаутов на Rust и теплокарта',
                      'חישוב מדויק של 45 ראנאאוטים ב-Rust ומפת חום',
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
                <span className={styles.modeIconBox} aria-hidden="true">
                  <svg viewBox="0 0 16 16" className={styles.modeIcon}>
                    <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="8" cy="8" r="2.6" fill="currentColor" />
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

          {secondarySteps.length > 0 ? (
            <section aria-label={t('home.steps.heading')} className={styles.stepsList}>
              {secondarySteps.map((step, index) => {
                const content = renderStepContent(step);
                const rankClass =
                  step.rank === 1
                    ? styles.stepRankPrimary
                    : step.rank === 2
                      ? styles.stepRankSecond
                      : undefined;
                return (
                  <div
                    key={step.id}
                    className={`${styles.stepItem} ${styles.stepAnimated}`}
                    style={{ '--home-step': index } as Record<string, number>}
                  >
                    <Panel>
                      <div className={styles.stepRow}>
                        <span
                          className={
                            rankClass ? `${styles.stepRank} ${rankClass}` : styles.stepRank
                          }
                          aria-hidden="true"
                        >
                          {step.rank}
                        </span>
                        <div className={styles.stepBody}>
                          <h2 className={styles.stepTitle}>{content.title}</h2>
                          <p className={styles.stepReason}>{content.reason}</p>
                        </div>
                        <div className={styles.stepAction}>
                          <Button
                            variant={step.primary ? 'primary' : 'secondary'}
                            onClick={() => runAction(step.action)}
                          >
                            {content.cta}
                          </Button>
                        </div>
                      </div>
                    </Panel>
                  </div>
                );
              })}
            </section>
          ) : null}

          {visitState !== 'first_visit' && offers.length > 0 && (
            <section aria-label={t('home.offers.eyebrow')} className={styles.offersGrid}>
              {offers.map((offer) => {
                const info = renderOfferContent(offer);
                return (
                  <button
                    key={offer.id}
                    type="button"
                    className={styles.offerTile}
                    onClick={info.onClick}
                  >
                    <span className={styles.eyebrow}>{t('home.offers.eyebrow')}</span>
                    <span className={styles.offerTitle}>{info.title}</span>
                    <span className={styles.offerReason}>{info.reason}</span>
                  </button>
                );
              })}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
