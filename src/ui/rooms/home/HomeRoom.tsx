import type { ExternalSolverSpotInput } from '../../../domain/solver/solverStore';
import { useEffect, useRef, useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import type {
  HomeNextStepAction,
  HomeNextStepItem,
  HomeStore,
} from '../../../domain/home';
import type { SavedObjectTagId } from '../../../domain/storage';
import type { StrategyFamilyId, StrategySpotRowId } from '../../../engine-api';
import { formatNumber, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { HeatGrid } from '../../kit/heat-grid/HeatGrid';
import { Chip } from '../../kit/chip/Chip';
import { Lamp, type LampMood } from '../../kit/lamp/Lamp';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { DailySpot } from './DailySpot';
import { HomeModeTiles } from './HomeModeTiles';
import styles from './HomeRoom.module.css';

const PLAN_MARK = { set: '✓', in_progress: '…', conflict: '!', not_asked: '+', cannot_happen: '' } as const;
const PLAN_TONE = {
  set: 'okHigh',
  in_progress: 'okLow',
  conflict: 'overLow',
  not_asked: 'neutral',
  cannot_happen: 'struck',
} as const;

export interface HomeRoomProps {
  readonly store: HomeStore;
  readonly onOpenTraining: (
    mode: 'hub' | 'sandbox' | 'gauntlet' | 'solver_table' | 'quick_drill' | 'duel' | 'leak_lab' | 'pokerdle' | 'revisit',
    leak?: { readonly position: string; readonly familyId: StrategyFamilyId },
  ) => void;
  readonly onOpenStrategy: (
    view: 'playbook' | 'spotMap' | 'builder' | 'leakMap' | 'postflopLab',
    spot?: { readonly rowId: StrategySpotRowId; readonly position: string; readonly leakCellKey?: string },
  ) => void;
  /** Opens the solver with this spot filled in. */
  readonly onSolveSpot: (spot: ExternalSolverSpotInput) => void;
  readonly onOpenReview: (handObjectId?: string, filterTag?: SavedObjectTagId) => void;
  /** Opens the saved hands and starts comparing them with the baseline. */
  readonly onCheckHands: () => void;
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

/** True while the viewport matches the query; follows window resizes. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function HomeRoom({
  store,
  onOpenTraining,
  onOpenStrategy,
  onSolveSpot,
  onOpenReview,
  onCheckHands,
  onOpenHandRecorder,
  onOpenEquity,
  onOpenNights,
  onOpenLearn,
}: HomeRoomProps) {
  const [lampWoken, setLampWoken] = useState(false);
  const tallScreen = useMediaQuery('(min-height: 900px)');
  const [fidgetCards, setFidgetCards] = useState<readonly [string, string]>(['Ah', 'Kh']);
  const [fidgetDealTick, setFidgetDealTick] = useState(0);
  const lastFidgetAtRef = useRef(0);

  const triggerCardFidget = () => {
    const now = Date.now();
    if (now - lastFidgetAtRef.current < 180) return;
    lastFidgetAtRef.current = now;
    setFidgetCards((prev) => dealRandomHolding(prev));
    setFidgetDealTick((n) => n + 1);
  };

  const easterEgg = getEasterEggNickname(fidgetCards[0], fidgetCards[1]);

  const prefs = appearanceSignal.value;
  const loading = store.loadingSignal.value;
  const greetingBucket = store.greetingBucketSignal.value;
  const visitState = store.visitStateSignal.value;
  const weekly = store.weeklySummarySignal.value;
  const momentum = store.studyMomentumSignal.value;
  const topLeak = store.topLeakSignal.value;
  const nextSteps = store.nextStepsSignal.value;
  const nightCard = store.nightCardSignal.value;
  const errors = store.sectionErrorsSignal.value;

  const hasAnyError =
    errors.hands || errors.matchups || errors.evidence || errors.training || errors.nights;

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
      case 'revisit_due':
        onOpenTraining('revisit');
        break;
      case 'check_hands':
        onCheckHands();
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
          reason: t(step.marked ? 'home.steps.reviewHand.reason' : 'home.steps.reviewHand.reasonLatest'),
          cta: t('home.steps.reviewHand.cta'),
        };
      case 'revisit_due':
        return {
          title: t('home.steps.revisit.title', { count: step.dueCount ?? 0 }),
          reason: t('home.steps.revisit.reason'),
          cta: t('home.steps.revisit.cta'),
        };
      case 'check_hands':
        return {
          title: t('home.steps.checkHands.title', { count: step.handCount ?? 0 }),
          reason: t('home.steps.checkHands.reason'),
          cta: t('home.steps.checkHands.cta'),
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

  const dayFormatter = new Intl.DateTimeFormat(prefs.lang, { weekday: 'narrow' });
  const dayLongFormatter = new Intl.DateTimeFormat(prefs.lang, { weekday: 'short' });
  const greetingText = prefs.playerName.trim()
    ? t('home.greeting.named', {
        greeting: t(`home.greeting.${greetingBucket}`).replace(/\.$/, ''),
        name: prefs.playerName.trim(),
      })
    : t(`home.greeting.${greetingBucket}`);
  // The live game night has its own block in Your hands, so never repeat it as the next step.
  const primaryStep =
    visitState !== 'first_visit'
      ? nextSteps.find((s) => !(nightCard && s.action.kind === 'continue_night'))
      : undefined;
  const primaryStepContent = primaryStep ? renderStepContent(primaryStep) : undefined;
  const moreSteps = primaryStep
    ? nextSteps
        .filter((s) => s !== primaryStep && !(nightCard && s.action.kind === 'continue_night'))
        .slice(0, 2)
    : [];
  // One primary button per view (AK-1): Play now owns it until anything is recorded,
  // then the next step in Your hands does. Both doors keep the same size.
  const spotMap = store.spotMapSignal.value;
  const handsHavePrimary = visitState !== 'first_visit';
  // The last three saved hands, so Your hands shows what you recorded, not only what to do next.
  const primaryHandId =
    primaryStep && 'handObjectId' in primaryStep.action ? primaryStep.action.handObjectId : undefined;
  const recentHands =
    visitState === 'first_visit'
      ? []
      : [...store.savedHandsSignal.value]
          .filter((h) => !h.archived && h.objectId !== primaryHandId && h.payload.excludedFromObservedPlay !== true)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 3);
  const arrow = t('home.door.arrow');

  return (
    <div className={styles.room}>
      <div className={styles.cardRoomStage}>
        <div className={styles.wingCol}>
          <section className={styles.lampTile} aria-labelledby="home-greeting-heading" data-tour="home-hero">
            {prefs.showLamp && (
              <div className={styles.lampStage}>
                <Lamp
                  size={tallScreen ? 72 : 44}
                  mood={lampMood}
                  onWake={() => setLampWoken(true)}
                />
              </div>
            )}
            <div className={styles.heroText}>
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
            </div>
          </section>

              {/* Door 1: Play now. Needs no recorded hands. */}
            <Panel label={t('home.door.play.label')} title={t('home.door.play.title')} tourAnchor="home-play" fullHeight>
              <div className={styles.doorBody}>
                <p className={cx(styles.doorReason, styles.playReason)}>{t('home.door.play.reason')}</p>
                <button
                  type="button"
                  className={styles.heroFeltOval}
                  data-tour="home-felt"
                  onClick={() => onOpenTraining('duel')}
                  onFocus={triggerCardFidget}
                  onMouseEnter={triggerCardFidget}
                  aria-label={t('home.door.play.feltAria')}
                >
                  <span key={fidgetDealTick} className={styles.heroFeltCards} dir="ltr">
                    <span className={styles.flipCardA}>
                      <PlayingCard card={fidgetCards[0]} size="large" />
                    </span>
                    <span className={styles.flipCardB}>
                      <PlayingCard card={fidgetCards[1]} size="large" />
                    </span>
                  </span>
                  {easterEgg && (
                    <span key={`egg-${fidgetDealTick}`} className={styles.feltEasterEgg}>
                      {easterEgg}
                    </span>
                  )}
                  <span className={styles.feltClickHint}>{t('home.door.play.feltHint')}</span>
                </button>

                <div className={styles.doorActions}>
                  <Button
                    variant={handsHavePrimary ? 'secondary' : 'primary'}
                    onClick={() => onOpenTraining('duel')}
                  >
                    {t('home.door.play.dealCta')}
                  </Button>
                  <Button variant="secondary" onClick={() => onOpenTraining('solver_table')}>
                    {t('training.rail.solverTable')}
                  </Button>
                  <Button variant="secondary" onClick={() => onOpenTraining('sandbox')}>
                    {t('training.rail.sandbox')}
                  </Button>
                </div>

                <button type="button" className={styles.doorLink} onClick={() => onOpenTraining('hub')}>
                  <span>{`${t('home.door.play.all')} ${arrow}`}</span>
                </button>
              </div>
            </Panel>
        </div>

        <div className={styles.stageCol}>
          <DailySpot
            onOpenPokerdle={() => onOpenTraining('pokerdle')}
            onSolve={onSolveSpot}
          />
        </div>

        <div className={styles.wingCol}>
          <div className={styles.wingGrow}>
            {/* Door 2: Your hands. Record, review, drill. */}
            <Panel
              tourAnchor="home-hands"
              fullHeight
              label={t('home.door.hands.label')}
              title={primaryStepContent ? primaryStepContent.title : t('home.firstVisit.title')}
            >
              <div className={cx(styles.doorBody, styles.doorBodyStack)}>
                <div className={styles.doorHead}>
                <p className={styles.doorReason}>
                  {primaryStepContent ? primaryStepContent.reason : t('home.door.hands.firstReason')}
                </p>
                <div className={styles.doorActions}>
                  {primaryStep && primaryStepContent ? (
                    <>
                      <Button variant="primary" onClick={() => runAction(primaryStep.action)}>
                        {primaryStepContent.cta}
                      </Button>
                      {primaryStep.action.kind !== 'record_hand' && (
                        <Button variant="secondary" onClick={onOpenHandRecorder}>
                          {t('home.firstVisit.primaryCta')}
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <Button
                        variant={handsHavePrimary ? 'primary' : 'secondary'}
                        onClick={onOpenHandRecorder}
                      >
                        {t('home.firstVisit.primaryCta')}
                      </Button>
                      {!nightCard && (
                        <Button variant="secondary" onClick={() => onOpenNights()}>
                          {t('home.door.hands.startNight')}
                        </Button>
                      )}
                    </>
                  )}
                </div>
                </div>

                {(visitState === 'first_visit' || (moreSteps.length === 0 && recentHands.length === 0)) && (
                  <PanelSection label={t('home.door.hands.howHeading')}>
                    <ol className={styles.howList}>
                      {(['how1', 'how2', 'how3'] as const).map((id, index) => (
                        <li key={id} className={styles.howItem}>
                          <span className={styles.howNum} aria-hidden="true">
                            {formatNumber(index + 1)}
                          </span>
                          <span className={styles.howBody}>
                            <span className={styles.howTitle}>{t(`home.door.hands.${id}.title`)}</span>
                            <span className={styles.howText}>{t(`home.door.hands.${id}.body`)}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  </PanelSection>
                )}

                {moreSteps.length > 0 && (
                  <PanelSection label={t('home.door.hands.more')}>
                    <ul className={styles.moreSteps}>
                      {moreSteps.map((step) => {
                        const content = renderStepContent(step);
                        return (
                          <li key={step.id}>
                            <button
                              type="button"
                              className={styles.moreStep}
                              onClick={() => runAction(step.action)}
                            >
                              <span className={styles.moreStepTitle}>{content.title}</span>
                              <span className={styles.moreStepCta}>
                                {content.cta}
                                <span aria-hidden="true"> {arrow}</span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </PanelSection>
                )}

                {recentHands.length > 0 && (
                  <PanelSection label={t('home.door.hands.recent')}>
                    <ul className={styles.moreSteps}>
                      {recentHands.map((hand) => (
                        <li key={hand.objectId}>
                          <button
                            type="button"
                            className={styles.moreStep}
                            onClick={() => onOpenReview(hand.objectId)}
                          >
                            <span className={styles.moreStepTitle}>
                              <PokerNotation>{hand.factTitle}</PokerNotation>
                            </span>
                            <span className={styles.moreStepCta}>
                              {t('home.night.reviewHand')}
                              <span aria-hidden="true"> {arrow}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </PanelSection>
                )}

                {nightCard && (
                  <PanelSection label={t('home.night.heading')}>
                    <div className={styles.nightHead}>
                      <span className={styles.nightTitle}>{nightCard.title}</span>
                      <Chip>
                        {nightCard.status === 'settled'
                          ? t('nights.status.settled')
                          : t('nights.status.active')}
                      </Chip>
                      <span className={styles.nightTotal} dir="ltr">
                        <PokerNotation>{formatNightMoneyDisplay(nightCard.totalInDisplay)}</PokerNotation>
                      </span>
                    </div>
                    <div className={styles.doorActions}>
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
                  </PanelSection>
                )}

                {spotMap.totalValidSpotsCount > 0 && (
                  <div className={styles.handsExtra}>
                    <PanelSection label={t('home.door.hands.plan')}>
                      <div className={styles.planRow}>
                        <span>
                          {t('home.door.hands.planCount', {
                            set: formatNumber(spotMap.setSpotsCount),
                            total: formatNumber(spotMap.totalValidSpotsCount),
                          })}
                        </span>
                        <button
                          type="button"
                          className={styles.doorLink}
                          onClick={() => onOpenStrategy('spotMap')}
                        >
                          <span>{`${t('home.door.hands.planOpen')} ${arrow}`}</span>
                        </button>
                      </div>
                      <HeatGrid
                        variant="leakMap"
                        compact
                        ariaLabel={t('home.door.hands.plan')}
                        columnHeaders={spotMap.positions}
                        rows={spotMap.rows.map((row) => ({
                          id: row.rowId,
                          label: t(`strategy.spotMap.row.${row.rowId}`),
                          cells: row.cells.map((cell) => ({
                            id: `${cell.rowId}:${cell.position}`,
                            label: PLAN_MARK[cell.state],
                            tone: PLAN_TONE[cell.state],
                            disabled: cell.state === 'cannot_happen',
                            ariaLabel: `${t(`strategy.spotMap.row.${cell.rowId}`)} ${cell.position}`,
                          })),
                        }))}
                        onActivateCell={(picked) => {
                          const cell = spotMap.rows.flatMap((r) => r.cells).find((c) => `${c.rowId}:${c.position}` === picked.id);
                          if (cell) onOpenStrategy('builder', { rowId: cell.rowId, position: cell.position });
                        }}
                      />
                    </PanelSection>
                  </div>
                )}

                {visitState !== 'first_visit' && topLeak && (
                  <div className={styles.handsExtra}>
                    <PanelSection label={t('home.leak.heading')}>
                      <p className={styles.doorReason}>
                        {topLeak.isWatching
                          ? tNodes('home.leak.captionWatching', {
                              sample: <PokerNotation>{topLeak.sampleHands}</PokerNotation>,
                            })
                          : tNodes('home.leak.captionTop', {
                              family: t(`strategy.family.${topLeak.familyId}`),
                              position: <PokerNotation>{topLeak.position}</PokerNotation>,
                              delta: <PokerNotation>{formatSignedDelta(topLeak.deltaPoints)}</PokerNotation>,
                              sample: <PokerNotation>{topLeak.sampleHands}</PokerNotation>,
                            })}
                      </p>
                      <button
                        type="button"
                        className={styles.doorLink}
                        onClick={() =>
                          onOpenStrategy('leakMap', {
                            rowId: 'first_in',
                            position: topLeak.position,
                            leakCellKey: topLeak.key,
                          })
                        }
                      >
                        <span>{`${t('home.leak.openLink')} ${arrow}`}</span>
                      </button>
                    </PanelSection>
                  </div>
                )}

                <button type="button" className={cx(styles.doorLink, styles.doorFoot)} onClick={() => onOpenReview()}>
                  <span>{`${t('home.door.hands.all')} ${arrow}`}</span>
                </button>
              </div>
            </Panel>
          </div>

          {(loading || weekly.hasAnyActivity) && (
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
                <span aria-hidden="true">{arrow}</span>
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
            {weekly.hasAnyActivity && (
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
            )}
            {!weekly.hasAnyActivity && (
              <p className={styles.weekEmptyNote}>{t('home.week.empty')}</p>
            )}
          </Panel>
          )}
        </div>

          <HomeModeTiles
            onOpenSolver={() => onOpenStrategy('postflopLab')}
            onOpenDuel={() => onOpenTraining('duel')}
            onOpenEquity={() => onOpenEquity()}
            onOpenGauntlet={() => onOpenTraining('gauntlet')}
            onOpenRecorder={onOpenHandRecorder}
          />
      </div>
    </div>
  );
}
