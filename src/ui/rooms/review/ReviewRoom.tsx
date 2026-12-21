import { useEffect, useRef, useState } from 'preact/hooks';
import {
  REPLAY_FRAME_OPERATIONS,
  handClassOfCards,
  realizeHandStory,
  type HandCategory,
  type HandStoryFacts,
} from '../../../engine-api';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  appearanceSignal,
  askBeforeVerdictSignal,
  langSignal,
  minimalCardsSignal,
  motionSignal,
  shortcutsSignal,
  teacherVoiceSignal,
} from '../../../domain/appearance';
import { getSharedHandRecorderStore } from '../../../domain/hand';
import { allVillainProfilesSignal } from '../../../domain/profiles/villainProfiles';
import {
  runBatchSessionAudit,
  type BatchAuditReport,
} from '../../../domain/review/batchAudit';
import type {
  CounterfactualRangeId,
  ReplayFrameMeta,
  ReviewStore,
} from '../../../domain/review';
import { preflopVerdictForDecision } from '../../../domain/review/preflopBaseline';
import { computeStreetBaseline, type StreetBaselineState } from '../../../domain/review/streetBaseline';
import { unwrap } from '../../../domain/review/reviewHelpers';
import { StreetBaselineSection } from './StreetBaselineSection';
import { PreflopBaselineSection } from './PreflopBaselineSection';
import { navigateTo } from '../../../domain/shellState';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import type { EquityStreet, SavedObjectTagId, ThinkingReasonId } from '../../../domain/storage';
import { formatLocaleFixed, formatNumber, formatPercent, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { AskTeacherMenu } from '../../kit/explanation-card/AskTeacherMenu';
import { exportSpotSnapshotPng } from '../../kit/snapshot-card/exportSpotPng';
import { Button } from '../../kit/button/Button';
import { Chip, Kbd, TierBadge, type TierBadgeProps } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl, type SegmentOption } from '../../kit/choice/Choice';
import { EquityList, EquityRow } from '../../kit/equity-row/EquityRow';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import {
  FeltTable,
  type SeatEmblem,
  type TableCardSpec,
  type TableSeat,
} from '../../kit/felt-table/FeltTable';
import {
  HistoryRail,
  type HistoryStreetGroup,
} from '../../kit/history-rail/HistoryRail';
import { TextField } from '../../kit/input/TextField';
import { TeacherCallout, type LampMood } from '../../kit/lamp/Lamp';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PlayingCard, parseCardCode } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { formatCardGlyph, formatCategoryLabel } from '../equity/equityFormatters';
import { InlineEquityDrawer } from '../equity/InlineEquityDrawer';
import { MyPlayView } from './MyPlayView';
import { SavedLibraryView } from './SavedLibraryView';
import styles from './ReviewRoom.module.css';

interface ReviewMotionSnapshot {
  readonly recordId: string;
  readonly frameIndex: number;
  readonly board: readonly string[];
  readonly street: string;
  readonly potMilliBb: number;
  readonly isSettled: boolean;
  readonly foldedIds: ReadonlySet<string>;
  readonly revealedIds: ReadonlySet<string>;
  readonly contributingSeatIds: readonly string[];
  readonly activeNonFoldedSeatIds: readonly string[];
}

interface ReviewMotionTracker {
  lastSig: string | null;
  prev: ReviewMotionSnapshot | null;
  dealHero: boolean;
  dealBoardFrom: number;
  foldedSeatIds: ReadonlySet<string>;
  revealedSeatIds: ReadonlySet<string>;
  chipTrigger: number;
  chipSeats: readonly string[];
}

export interface ReviewOpenInEquityInput {
  readonly board: readonly string[];
  readonly players: readonly {
    readonly label: string;
    readonly rawInput: string;
    readonly isHero: boolean;
  }[];
  readonly potBeforeBetBb?: number;
  readonly betToCallBb?: number;
  readonly remainingStackBb?: number;
}

export interface ReviewDrillDecisionInput {
  readonly position: string;
  readonly heroCards: readonly [string, string];
}

export interface ReviewRoomProps {
  readonly store: ReviewStore;
  readonly onOpenInEquity?: (input: ReviewOpenInEquityInput) => void;
  readonly onDrillDecision?: (input: ReviewDrillDecisionInput) => void;
  readonly onPlayAgain?: () => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
}

const SEAT_EMBLEMS: readonly SeatEmblem[] = ['wave', 'bars', 'prism', 'orbits', 'arc', 'grid', 'pie', 'eye'];
const THINKING_REASONS: readonly ThinkingReasonId[] = [
  'stealing',
  'value',
  'draw',
  'pot_committed',
  'bluff_catch',
];
const HAND_TAGS: readonly SavedObjectTagId[] = ['review_later', 'unsure', 'study'];
const STREET_ORDER: readonly EquityStreet[] = ['preflop', 'flop', 'turn', 'river'];
const MINI_SUIT_GLYPH: Record<'s' | 'h' | 'd' | 'c', string> = {
  s: '\u2660\uFE0E',
  h: '\u2665\uFE0E',
  d: '\u2666\uFE0E',
  c: '\u2663\uFE0E',
};

function renderMiniCard(code: string) {
  const parsed = parseCardCode(code);
  if (!parsed) {
    return (
      <span key={code} className={styles.miniCard}>
        {code}
      </span>
    );
  }
  const rank = parsed.rank === '10' ? 'T' : parsed.rank;
  const isRed = parsed.suit === 'h' || parsed.suit === 'd';
  return (
    <span
      key={code}
      className={cx(
        styles.miniCard,
        isRed && styles.miniCardRed,
        parsed.suit === 'd' && styles.miniCardDiamond,
        parsed.suit === 'c' && styles.miniCardClub,
      )}
    >
      {`${rank}${MINI_SUIT_GLYPH[parsed.suit]}`}
    </span>
  );
}

function formatAmount(valueBb: number, unit: 'bb' | '₪'): string {
  const num = formatNumber(valueBb, { maximumFractionDigits: 1 });
  return unit === '₪' ? `₪${num}` : `${num} bb`;
}

function formatSignedAmount(valueBb: number, unit: 'bb' | '₪'): string {
  const abs = formatNumber(Math.abs(valueBb), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const sign = valueBb > 0 ? '+' : valueBb < 0 ? '-' : '';
  return unit === '₪' ? `${sign}₪${abs}` : `${sign}${abs} bb`;
}

function formatStreetName(street: EquityStreet): string {
  switch (street) {
    case 'preflop':
      return t('recorder.street.preflop');
    case 'flop':
      return t('recorder.street.flop');
    case 'turn':
      return t('recorder.street.turn');
    case 'river':
      return t('recorder.street.river');
  }
}

function formatActionWord(actionType: string): string {
  switch (actionType) {
    case 'fold':
      return t('recorder.tickets.fold');
    case 'check':
      return t('recorder.tickets.check');
    case 'call':
      return t('recorder.tickets.call');
    case 'bet':
      return t('recorder.tickets.bet');
    case 'raise':
      return t('recorder.tickets.raise');
    case 'all_in':
      return t('recorder.tickets.allIn');
    default:
      return actionType;
  }
}

function formatFrameLabel(
  frame: ReplayFrameMeta,
  unit: 'bb' | '₪',
  heroCards?: readonly string[],
  revealedCardsById?: Readonly<Record<string, readonly string[]>>,
): string {
  switch (frame.operation) {
    case REPLAY_FRAME_OPERATIONS.INITIALIZE_HAND:
      return t('review.replay.frameInit');
    case REPLAY_FRAME_OPERATIONS.DEAL_HOLE:
    case REPLAY_FRAME_OPERATIONS.DEAL_HOLE_OBSERVED:
      return t('review.replay.frameDealHole', {
        cards: heroCards ? heroCards.join(' ') : '',
      });
    case REPLAY_FRAME_OPERATIONS.DEAL_BOARD:
      return t('review.replay.frameBoard', {
        street: formatStreetName(frame.street),
        cards: frame.boardAdded ? frame.boardAdded.join(' ') : '',
      });
    case REPLAY_FRAME_OPERATIONS.REVEAL_HOLE: {
      const revealed = frame.revealedPlayerId
        ? revealedCardsById?.[frame.revealedPlayerId]
        : undefined;
      return t('review.replay.frameReveal', {
        position: frame.positionLabel ?? frame.revealedPlayerId ?? '',
        cards: revealed ? revealed.join(' ') : '',
      });
    }
    case REPLAY_FRAME_OPERATIONS.SHOWDOWN:
    case REPLAY_FRAME_OPERATIONS.RECORDED_SETTLEMENT:
      return t('review.replay.frameShowdown');
    default: {
      const pos = frame.positionLabel ?? frame.playerId ?? '';
      const act = formatActionWord(frame.actionType ?? frame.operation);
      if (
        frame.amountMilliBb !== undefined &&
        frame.actionType !== 'fold' &&
        frame.actionType !== 'check'
      ) {
        return t('review.replay.frameActionAmount', {
          position: pos,
          action: act,
          amount: formatAmount(frame.amountMilliBb / 1000, unit),
        });
      }
      return t('review.replay.frameAction', { position: pos, action: act });
    }
  }
}

function formatCounterfactualLabel(mode: CounterfactualRangeId): string {
  switch (mode) {
    case 'showed':
      return t('review.decision.rangeShowed');
    case 'tight':
      return t('review.decision.rangeTight');
    case 'standard':
      return t('review.decision.rangeStandard');
    case 'loose':
      return t('review.decision.rangeLoose');
  }
}

/**
 * Hand review room (`/review`): frame replay, equity-vs-price decisions, counterfactual villain
 * ranges, Decisions vs luck separation, and the unified local Saved library.
 */
export function ReviewRoom({ store, onOpenInEquity, onDrillDecision, onPlayAgain, onSolveSpot }: ReviewRoomProps) {
  const activeTab = store.activeSideTabSignal.value;
  const record = store.activeRecordSignal.value;
  const snap = store.replaySnapshotSignal.value;
  const frameIndex = store.frameIndexSignal.value;
  const frameMeta = store.currentFrameMetaSignal.value;
  const pokerState = store.currentPokerStateSignal.value;
  const currentDecision = store.currentDecisionSignal.value;
  const selectedDecisionIdx = store.selectedDecisionIndexSignal.value;
  const counterfactualMode = store.counterfactualRangeSignal.value;
  const evalData = store.decisionEvaluationSignal.value;
  const luck = store.decisionsVsLuckSignal.value;
  const [inspectorTab, setInspectorTab] = useState<'verdict' | 'whatif' | 'notes'>('verdict');
  const [whatIfFraction, setWhatIfFraction] = useState<0.5 | 0.67 | 1>(0.67);
  const [sharePositions, setSharePositions] = useState(true);
  const [shareAmounts, setShareAmounts] = useState(true);
  const [shareNotes, setShareNotes] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [handCodeMsg, setHandCodeMsg] = useState<string | null>(null);
  const [importHandOpen, setImportHandOpen] = useState(false);
  const [importHandDraft, setImportHandDraft] = useState('');
  const [batchAuditReport, setBatchAuditReport] = useState<BatchAuditReport | null>(null);
  const [selectedPresetProfileId, setSelectedPresetProfileId] = useState<string | null>(null);
  const [revealHindsightCards, setRevealHindsightCards] = useState(false);
  const [flopBaseline, setFlopBaseline] = useState<{ key: string; state: StreetBaselineState } | null>(null);
  const flopBaselineRun = useRef(0);
  const [inlineGto, setInlineGto] = useState<{
    readonly decisionKey: string;
    readonly status: 'solving' | 'done' | 'error';
    readonly elapsedMs?: number;
    readonly exploitabilityPct?: number;
    readonly heroClassLabel?: string;
    readonly segments?: MixSegment[];
    readonly oopEvBb?: number;
    readonly error?: string;
  } | null>(null);
  const activeNote = store.activeHeroNoteSignal.value;
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [equityOverlayOpen, setEquityOverlayOpen] = useState(false);
  const [retryEnabled, setRetryEnabled] = useState(false);
  const [retryChoiceByKey, setRetryChoiceByKey] = useState<Readonly<Record<string, string>>>({});
  const [opponentEye, setOpponentEye] = useState(false);
  const motionRef = useRef<ReviewMotionTracker>({
    lastSig: null,
    prev: null,
    dealHero: false,
    dealBoardFrom: 0,
    foldedSeatIds: new Set<string>(),
    revealedSeatIds: new Set<string>(),
    chipTrigger: 0,
    chipSeats: [],
  });

  const allowCardMotion = motionSignal.value !== 'reduced' && !minimalCardsSignal.value;
  const shortcuts = shortcutsSignal.value;
  const isGentleVoice = teacherVoiceSignal.value === 'gentle';
  const askBeforeVerdict = askBeforeVerdictSignal.value;

  useEffect(() => {
    if (activeTab !== 'review') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      const liveSnap = store.replaySnapshotSignal.value;
      const liveDecisionIdx = store.selectedDecisionIndexSignal.value;
      const liveFrameIdx = store.frameIndexSignal.value;
      const isRtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
      const nextArrow = isRtl ? 'ArrowLeft' : 'ArrowRight';
      const prevArrow = isRtl ? 'ArrowRight' : 'ArrowLeft';
      const lower = event.key.toLowerCase();
      if (lower === 'j' || event.key === nextArrow) {
        if (liveSnap.decisions.length > 0 && liveDecisionIdx < liveSnap.decisions.length - 1) {
          event.preventDefault();
          store.selectDecision(liveDecisionIdx + 1);
        } else if (liveFrameIdx < liveSnap.frames.length - 1) {
          event.preventDefault();
          store.stepFrame(1);
        }
      } else if (lower === 'k' || event.key === prevArrow) {
        if (liveSnap.decisions.length > 0 && liveDecisionIdx > 0) {
          event.preventDefault();
          store.selectDecision(liveDecisionIdx - 1);
        } else if (liveFrameIdx > 0) {
          event.preventDefault();
          store.stepFrame(-1);
        }
      } else if (event.key === ']' && liveSnap.decisions.length > 0 && liveDecisionIdx < liveSnap.decisions.length - 1) {
        event.preventDefault();
        store.selectDecision(liveDecisionIdx + 1);
      } else if (event.key === '[' && liveSnap.decisions.length > 0 && liveDecisionIdx > 0) {
        event.preventDefault();
        store.selectDecision(liveDecisionIdx - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, store]);

  const unit = record.payload.unitLabel;

  if (activeTab === 'myPlay') {
    return <MyPlayView store={store} />;
  }

  if (activeTab === 'saved') {
    return (
      <section className={styles.room} aria-label={t('savedLibrary.heading')}>
        <header className={styles.roomHeader}>
          <div className={styles.headingGroup}>
            <h1 className={styles.roomTitle}>{t('savedLibrary.heading')}</h1>
            <p className={styles.roomSubtitle}>{t('savedLibrary.subtitle')}</p>
          </div>
          <div className={styles.headerControls}>
            <Button
              variant="primary"
              onClick={() => {
                setBatchAuditReport(runBatchSessionAudit(store.savedHandsSignal.value));
              }}
            >
              {loc('Audit session (Top-5 bleeds)', 'Аудит сессии (Топ-5 потерь)', 'סרוק סשן (5 דליפות מובילות)')}
            </Button>
            <Button variant="secondary" onClick={() => store.setActiveSideTab('review')}>
              {t('review.side.review')}
            </Button>
          </div>
        </header>

        {batchAuditReport && (
          <Panel
            label={loc('Batch Leak Detective', 'Пакетный поиск ликов', 'בלש דליפות מרוכז')}
            title={loc(
              `Scanned ${batchAuditReport.scannedCount} hands · ${batchAuditReport.flaggedCount} flagged`,
              `Проверено раздач: ${batchAuditReport.scannedCount} · найдено: ${batchAuditReport.flaggedCount}`,
              `נסרקו ${batchAuditReport.scannedCount} ידיים · סומנו ${batchAuditReport.flaggedCount}`,
            )}
            tier={{
              tier: batchAuditReport.unavailableFlopCount > 0 ? 'estimated' : 'exact',
              detail:
                batchAuditReport.unavailableFlopCount > 0
                  ? `${batchAuditReport.unavailableFlopCount} flop spots need review`
                  : 'Exact pot & preflop rules',
            }}
          >
            {batchAuditReport.topBleeds.length === 0 ? (
              <p className={styles.honestyNote}>
                {loc(
                  'No major preflop folds or 5+ bb turn/river losses detected across your saved hands.',
                  'Крупных фолдов на префлопе или потерь от 5+ bb на тёрне/ривере не обнаружено.',
                  'לא נמצאו קיפולי פרימיום בפריפלופ או הפסדים של 5+ bb בטרן/ריבר.',
                )}
              </p>
            ) : (
              <div className={styles.thinkingStack}>
                {batchAuditReport.topBleeds.map((bleed) => {
                  const rec = store.savedHandsSignal.value.find((h) => h.objectId === bleed.objectId);
                  return (
                    <div key={bleed.objectId} className={styles.decisionActions}>
                      <Chip>
                        <PokerNotation>{bleed.heroCards}</PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>{bleed.board}</PokerNotation>
                      </Chip>
                      <TierBadge tier={bleed.tier} />
                      <span className={styles.honestyNote}>
                        <strong>{bleed.headline}</strong> · {bleed.detail}
                      </span>
                      {rec && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            store.openSavedHand(rec);
                            store.setActiveSideTab('review');
                          }}
                        >
                          {loc('Review hand', 'Разобрать', 'סקור יד')}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        )}

        <SavedLibraryView store={store} onOpenInEquity={onOpenInEquity} />
      </section>
    );
  }

  // History rail grouped by street from replay frames
  const historyGroups: HistoryStreetGroup[] = [];
  for (const st of STREET_ORDER) {
    const rowsForStreet = snap.frames.filter(
      (f) => f.street === st && f.actionSeq !== undefined,
    );
    if (rowsForStreet.length === 0) continue;
    const summary = snap.streetSummaries.find((s) => s.street === st);
    historyGroups.push({
      id: st,
      streetLabel: formatStreetName(st),
      potLabel: summary && summary.available
        ? formatAmount(summary.potMilliBb / 1000, unit)
        : undefined,
      rows: rowsForStreet.map((f) => {
        const verb = formatActionWord(f.actionType ?? f.operation);
        const amtText =
          f.amountMilliBb !== undefined &&
          f.actionType !== 'fold' &&
          f.actionType !== 'check'
            ? ` ${f.approximate ? '~' : ''}${formatAmount(f.amountMilliBb / 1000, unit)}`
            : '';
        return {
          id: `frame-${f.index}`,
          actor: f.positionLabel ?? f.playerId ?? '',
          isHero: Boolean(f.isHero),
          action: <PokerNotation>{`${verb}${amtText}`}</PokerNotation>,
          tag: f.isDecisionFrame
            ? `D${(snap.decisions.find((d) => d.actionFrameIndex === f.index)?.decisionIndex ?? 0) + 1}`
            : undefined,
        };
      }),
    });
  }

  // Optional FeltTable mapped directly from projected replay PokerState (no leakage before reveal)
  const winningCardSet = new Set<string>();
  if (pokerState.showdown.handRanksByPlayer) {
    for (const wId of pokerState.terminal.winnerPlayerIds) {
      const rank = pokerState.showdown.handRanksByPlayer[wId];
      if (rank) {
        for (const c of rank.bestFiveCards) winningCardSet.add(c);
      }
    }
  }

  const lastActionFrameByPlayer = new Map<string, ReplayFrameMeta>();
  for (let i = 0; i <= frameIndex && i < snap.frames.length; i += 1) {
    const f = snap.frames[i]!;
    if (f.playerId && f.actionSeq !== undefined && f.street === pokerState.street) {
      lastActionFrameByPlayer.set(f.playerId, f);
    }
  }

  const curFoldedIds = new Set(pokerState.players.filter((p) => p.folded).map((p) => p.playerId));
  const curRevealedIds = new Set(
    pokerState.players
      .filter(
        (p) =>
          p.playerId !== record.payload.heroPlayerId &&
          !p.folded &&
          Array.isArray(p.holeCards),
      )
      .map((p) => p.playerId),
  );
  const curContributingSeats = pokerState.players
    .filter((p) => p.streetContributionMilliBb > 0)
    .map((p) => p.playerId);
  const curActiveSeats = pokerState.players
    .filter((p) => !p.folded)
    .map((p) => p.playerId);
  const isSettledNow = pokerState.phase === 'showdown' || pokerState.terminal.isTerminal;

  const curMotionSnapshot: ReviewMotionSnapshot = {
    recordId: record.objectId,
    frameIndex,
    board: [...pokerState.board],
    street: pokerState.street,
    potMilliBb: frameMeta.potMilliBb,
    isSettled: isSettledNow,
    foldedIds: curFoldedIds,
    revealedIds: curRevealedIds,
    contributingSeatIds: curContributingSeats,
    activeNonFoldedSeatIds: curActiveSeats,
  };

  const curMotionSig = [
    curMotionSnapshot.recordId,
    curMotionSnapshot.frameIndex,
    curMotionSnapshot.board.join(','),
    curMotionSnapshot.street,
    curMotionSnapshot.potMilliBb,
    curMotionSnapshot.isSettled ? 1 : 0,
    [...curFoldedIds].join(','),
    [...curRevealedIds].join(','),
    curContributingSeats.join(','),
  ].join('|');

  if (!allowCardMotion) {
    motionRef.current.dealHero = false;
    motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
    motionRef.current.foldedSeatIds = new Set<string>();
    motionRef.current.revealedSeatIds = new Set<string>();
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  } else if (motionRef.current.lastSig !== curMotionSig) {
    const prev = motionRef.current.prev;
    if (!prev || prev.recordId !== curMotionSnapshot.recordId) {
      motionRef.current.dealHero = false;
      motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
      motionRef.current.foldedSeatIds = new Set<string>();
      motionRef.current.revealedSeatIds = new Set<string>();
    } else if (curMotionSnapshot.frameIndex < prev.frameIndex) {
      motionRef.current.dealHero = false;
      motionRef.current.dealBoardFrom = curMotionSnapshot.board.length;
      motionRef.current.foldedSeatIds = new Set<string>();
      motionRef.current.revealedSeatIds = new Set<string>();
    } else if (curMotionSnapshot.frameIndex > prev.frameIndex) {
      motionRef.current.dealHero =
        frameMeta.operation === REPLAY_FRAME_OPERATIONS.DEAL_HOLE ||
        frameMeta.operation === REPLAY_FRAME_OPERATIONS.DEAL_HOLE_OBSERVED;
      if (curMotionSnapshot.board.length > prev.board.length) {
        motionRef.current.dealBoardFrom = prev.board.length;
      }
      motionRef.current.foldedSeatIds = new Set(
        [...curFoldedIds].filter((id) => !prev.foldedIds.has(id)),
      );
      motionRef.current.revealedSeatIds = new Set(
        [...curRevealedIds].filter((id) => !prev.revealedIds.has(id)),
      );

      const streetChanged = prev.street !== curMotionSnapshot.street;
      const settledNow = !prev.isSettled && curMotionSnapshot.isSettled;
      if (
        (streetChanged || settledNow) &&
        (prev.contributingSeatIds.length > 0 || curMotionSnapshot.potMilliBb > prev.potMilliBb)
      ) {
        motionRef.current.chipTrigger += 1;
        motionRef.current.chipSeats =
          prev.contributingSeatIds.length > 0
            ? [...prev.contributingSeatIds]
            : [...curMotionSnapshot.activeNonFoldedSeatIds];
      }
    }
    motionRef.current.lastSig = curMotionSig;
    motionRef.current.prev = curMotionSnapshot;
  }

  const activeMotion = motionRef.current;

  const feltSeats: TableSeat[] = pokerState.players.map((p, idx) => {
    const isHero = p.playerId === record.payload.heroPlayerId;
    const isWinner =
      pokerState.terminal.isTerminal &&
      pokerState.terminal.winnerPlayerIds.includes(p.playerId);
    const lastAct = lastActionFrameByPlayer.get(p.playerId);
    let actionBubble: string | undefined;
    if (p.folded) {
      actionBubble = t('recorder.turn.folded');
    } else if (lastAct) {
      const verb = formatActionWord(lastAct.actionType ?? lastAct.operation);
      if (
        lastAct.amountMilliBb !== undefined &&
        lastAct.actionType !== 'fold' &&
        lastAct.actionType !== 'check'
      ) {
        actionBubble = `${verb} ${formatAmount(lastAct.amountMilliBb / 1000, unit)}`;
      } else {
        actionBubble = verb;
      }
    }

    let cards: TableCardSpec[] | undefined;
    if (!p.folded) {
      if (opponentEye && isHero && !pokerState.terminal.isTerminal) {
        cards = [
          { state: 'back' as const, motion: 'none' },
          { state: 'back' as const, motion: 'none' },
        ];
      } else if (Array.isArray(p.holeCards)) {
        cards = p.holeCards.map((c) => ({
          card: c,
          state: 'face' as const,
          winning: isWinner && winningCardSet.has(c),
          motion: !allowCardMotion
            ? 'none'
            : isHero && activeMotion.dealHero
              ? 'deal'
              : !isHero && activeMotion.revealedSeatIds.has(p.playerId)
                ? 'flip'
                : 'none',
        }));
      } else if (
        p.holeCards &&
        typeof p.holeCards === 'object' &&
        'status' in p.holeCards &&
        p.holeCards.status === 'hidden'
      ) {
        cards = [{ state: 'back' as const }, { state: 'back' as const }];
      }
    } else if (allowCardMotion && activeMotion.foldedSeatIds.has(p.playerId)) {
      cards = Array.isArray(p.holeCards)
        ? p.holeCards.map((c) => ({ card: c, state: 'face' as const, motion: 'fold' as const }))
        : [
            { state: 'back' as const, motion: 'fold' as const },
            { state: 'back' as const, motion: 'fold' as const },
          ];
    }

    return {
      id: p.playerId,
      name: isHero ? `${p.position} (${t('recorder.table.heroLabel')})` : p.position,
      stack: formatAmount(p.currentStackMilliBb / 1000, unit),
      emblem: isHero ? 'hero' : SEAT_EMBLEMS[idx % SEAT_EMBLEMS.length],
      isHero,
      isDealer: p.seat === pokerState.buttonSeat,
      folded: p.folded,
      thinking: pokerState.phase === 'betting' && pokerState.actingPlayerId === p.playerId,
      actionBubble,
      bet:
        !pokerState.terminal.isTerminal && p.streetContributionMilliBb > 0
          ? formatAmount(p.streetContributionMilliBb / 1000, unit)
          : undefined,
      cards,
    };
  });

  const feltBoard: TableCardSpec[] = pokerState.board.map((c, idx) => ({
    card: c,
    state: 'face' as const,
    winning: pokerState.terminal.isTerminal && winningCardSet.has(c),
    motion: allowCardMotion && idx >= activeMotion.dealBoardFrom ? 'deal' : 'none',
  }));

  const showdownResultText =
    pokerState.terminal.isTerminal && pokerState.terminal.reason === 'showdown'
      ? pokerState.terminal.winnerPlayerIds
          .map((wId) => {
            const p = pokerState.players.find((pl) => pl.playerId === wId);
            const pos =
              p?.playerId === record.payload.heroPlayerId
                ? t('recorder.table.heroLabel')
                : p?.position ?? wId;
            const cat = pokerState.showdown.handRanksByPlayer?.[wId]?.category;
            return cat ? `${pos} (${formatCategoryLabel(cat as HandCategory)})` : pos;
          })
          .join(', ')
      : undefined;

  const currentStreetSummary = snap.streetSummaries.find((s) => s.street === frameMeta.street);
  const currentPotText = formatAmount(frameMeta.potMilliBb / 1000, unit);
  const hasAnyHiddenVillainNow = pokerState.players.some(
    (p) =>
      p.playerId !== record.payload.heroPlayerId &&
      !p.folded &&
      !Array.isArray(p.holeCards),
  );

  // Decision panel tier & honesty copy
  const decisionTier: TierBadgeProps =
    evalData.tier === 'exact'
      ? {
          tier: 'exact',
          detail: t('review.decision.tierKnownDetail', {
            trials: formatNumber(evalData.trials ?? 0),
          }),
        }
      : evalData.tier === 'estimated'
        ? {
            tier: 'estimated',
            detail:
              evalData.detailKey === 'showdown_sampled'
                ? t('review.decision.tierSampledDetail', {
                    trials: formatNumber(evalData.trials ?? 0),
                  })
                : evalData.rangeSampled
                  ? t('review.decision.tierAssumptionSampledDetail', {
                      trials: formatNumber(evalData.trials ?? 0),
                    })
                  : t('review.decision.tierAssumptionDetail'),
          }
        : { tier: 'unavailable', detail: t('review.decision.tierUnavailableDetail') };

  const counterfactualOptions: SegmentOption<CounterfactualRangeId>[] = [
    { value: 'showed', label: t('review.decision.rangeShowed') },
    { value: 'tight', label: t('review.decision.rangeTight') },
    { value: 'standard', label: t('review.decision.rangeStandard') },
    { value: 'loose', label: t('review.decision.rangeLoose') },
  ];

  const rangeLabelText = formatCounterfactualLabel(counterfactualMode);
  const heroHadPctText =
    evalData.heroEquityPct !== null ? formatPercent(evalData.heroEquityPct / 100, 1) : '-';
  const neededPctText =
    evalData.requiredEquityPct !== null
      ? formatPercent(evalData.requiredEquityPct / 100, 1)
      : '-';
  const heroHadPlainText =
    evalData.heroEquityPct !== null ? formatLocaleFixed(evalData.heroEquityPct, 1) : '-';
  const neededPlainText =
    evalData.requiredEquityPct !== null ? formatLocaleFixed(evalData.requiredEquityPct, 1) : '-';

  const decisionKey = currentDecision
    ? `${record.objectId}:${currentDecision.decisionIndex}`
    : null;
  const preflopVerdict =
    currentDecision && currentDecision.street === 'preflop'
      ? preflopVerdictForDecision(record.payload, currentDecision.actionMeta.seq)
      : null;
  const runStreetBaseline = () => {
    if (!currentDecision || !decisionKey) return;
    const key = decisionKey;
    const run = (flopBaselineRun.current += 1);
    setFlopBaseline({ key, state: { status: 'loading' } });
    void computeStreetBaseline({
      payload: record.payload,
      decisionSeq: currentDecision.actionMeta.seq,
      frames: snap.frames,
      stateAtFrame: (i) => unwrap(store.engine.sync.projectReplayState(snap.replaySource, i), 'projectReplayState'),
    }).then((state) => {
      if (flopBaselineRun.current === run) setFlopBaseline({ key, state });
    });
  };
  const flopBaselineState: StreetBaselineState =
    flopBaseline && flopBaseline.key === decisionKey ? flopBaseline.state : { status: 'idle' };
  const retryChoice = decisionKey ? retryChoiceByKey[decisionKey] : undefined;
  const retryMasked = Boolean(retryEnabled && currentDecision && !retryChoice);

  const hasThinkingNote = Boolean(
    activeNote?.reasonChip || (activeNote?.customText ?? '').trim(),
  );
  const verdictGated =
    askBeforeVerdict &&
    Boolean(currentDecision) &&
    !hasThinkingNote &&
    evalData.heroEquityPct !== null;

  const canShowVillainExactCards =
    isSettledNow || revealHindsightCards || curRevealedIds.size > 0;
  const visibleVillainCards = canShowVillainExactCards ? evalData.villainRevealedCards : null;
  const maskedVillainCardsText = visibleVillainCards
    ? visibleVillainCards.map(formatCardGlyph).join(' ')
    : loc('hidden cards', 'скрытых карт', 'קלפים מוסתרים');

  let coachHeading: string | undefined;
  let coachText = t('review.decision.unavailableBody');
  let coachMood: LampMood = 'idle';

  if (evalData.isLoading) {
    coachMood = 'thinking';
  } else if (retryMasked) {
    coachHeading = t('review.retry.heading');
    coachText = t('review.retry.maskedHint');
    coachMood = 'curious';
  } else if (verdictGated) {
    coachHeading = t('review.teacher.heading');
    coachText = t('review.decision.thinkingHeading');
    coachMood = 'curious';
  } else if (evalData.isMathMistake && evalData.villainRevealedCards) {
    coachHeading = t('review.decision.mistakeTitle');
    coachText = isGentleVoice
      ? t('review.verdict.gentleMistake', {
          needed: neededPlainText,
          equity: heroHadPlainText,
        })
      : t('review.decision.mistakeBody', {
          needed: neededPctText,
          had: heroHadPctText,
          cards: maskedVillainCardsText,
        }).replace('record your thinking below', 'record your thinking in the Notes tab');
    coachMood = isGentleVoice ? 'curious' : 'stern';
  } else if (evalData.tier === 'estimated' && evalData.detailKey === 'showdown_sampled') {
    coachText = t('review.decision.sampledKnownBody', {
      had: heroHadPctText,
      cards: maskedVillainCardsText,
      trials: formatNumber(evalData.trials ?? 0),
    });
    coachMood = 'speaking';
  } else if (evalData.tier === 'estimated') {
    coachText = t('review.decision.counterfactualBody', {
      range: rangeLabelText,
      had: heroHadPctText,
    });
    coachMood = 'speaking';
  } else if (evalData.tier === 'exact' && evalData.heroEquityPct !== null) {
    if (evalData.requiredEquityPct === null) {
      coachText = t('review.decision.exactOpenBody', {
        had: heroHadPctText,
        cards: maskedVillainCardsText,
      });
      coachMood = 'speaking';
    } else if (isGentleVoice && evalData.heroEquityPct >= evalData.requiredEquityPct) {
      coachText = t('review.verdict.gentleWithin', {
        equity: heroHadPlainText,
        needed: neededPlainText,
      });
      coachMood =
        evalData.heroEquityPct >= evalData.requiredEquityPct + 15 ? 'celebrating' : 'approving';
    } else {
      coachText = t('review.decision.goodCallBody', {
        needed: neededPctText,
        had: heroHadPctText,
      });
      coachMood =
        evalData.heroEquityPct >= evalData.requiredEquityPct + 15
          ? 'celebrating'
          : evalData.heroEquityPct >= evalData.requiredEquityPct
            ? 'approving'
            : 'speaking';
    }
  }

  if (!verdictGated && !evalData.isLoading && activeNote?.reasonChip && evalData.heroEquityPct !== null) {
    if (activeNote.reasonChip === 'bluff_catch' && evalData.heroEquityPct >= 60) {
      coachText = `${coachText} ${t('review.decision.noteCheckAhead', {
        reason: t('recorder.thinking.bluff_catch'),
        had: heroHadPctText,
      })}`;
    } else if (activeNote.reasonChip === 'value' && evalData.heroEquityPct < 45) {
      coachText = `${coachText} ${t('review.decision.noteCheckBehind', {
        reason: t('recorder.thinking.value'),
        had: heroHadPctText,
      })}`;
    }
  }

  const teacherDepth = appearanceSignal.value.teacherDepth;
  if (!verdictGated && !evalData.isLoading) {
    if (teacherDepth === 'concise') {
      const firstSentenceEnd = coachText.indexOf('. ');
      if (firstSentenceEnd > 0) {
        coachText = coachText.slice(0, firstSentenceEnd + 1);
      }
    } else if (
      teacherDepth === 'deep' &&
      evalData.heroEquityPct !== null &&
      evalData.requiredEquityPct !== null
    ) {
      const edgePct = Math.round((evalData.heroEquityPct - evalData.requiredEquityPct) * 10) / 10;
      coachText = `${coachText} ${t('review.teacher.deepMathNote', {
        edge: formatNumber(edgePct),
      })}`;
    }
  }

  // Decisions vs luck tier, prior invested reference & decomposition bars
  const luckTier: TierBadgeProps = !luck.isAvailable
    ? { tier: 'unavailable' }
    : luck.tier === 'estimated'
      ? {
          tier: 'estimated',
          detail: t('review.luck.tierSampledDetail', {
            trials: formatNumber(luck.trials ?? 0),
          }),
        }
      : { tier: 'exact', detail: t('review.luck.tierDetail') };

  const decisiveDecision =
    [...snap.decisions].reverse().find((d) => d.facingBet) ??
    snap.decisions[snap.decisions.length - 1] ??
    null;
  const priorInvestedBb = decisiveDecision
    ? decisiveDecision.heroInvestedBeforeDecisionMilliBb / 1000
    : 0;

  const decompScaleMax =
    luck.isAvailable &&
    luck.handEvBb !== null &&
    luck.runoutLuckBb !== null &&
    luck.actualNetBb !== null
      ? Math.max(
          Math.abs(luck.handEvBb),
          Math.abs(luck.runoutLuckBb),
          Math.abs(luck.actualNetBb),
          1,
        )
      : 1;

  const notesCount =
    (activeNote?.reasonChip ? 1 : 0) +
    ((activeNote?.customText ?? '').trim() ? 1 : 0) +
    ((record.payload.handNote ?? '').trim() ? 1 : 0) +
    record.tags.length;

  const streetTimelineNodes = STREET_ORDER.map((street) => {
    const summary = snap.streetSummaries.find((s) => s.street === street);
    const available = Boolean(summary?.available);
    const streetFrames = snap.frames.filter((f) => f.street === street);
    const startPotMilliBb = summary?.potMilliBb ?? 0;
    const endPotMilliBb =
      streetFrames.length > 0
        ? Math.max(startPotMilliBb, ...streetFrames.map((f) => f.potMilliBb))
        : startPotMilliBb;
    const potDeltaMilliBb = Math.max(0, endPotMilliBb - startPotMilliBb);
    const boardCards = summary?.boardCards ?? [];
    const dealtCards =
      street === 'flop'
        ? boardCards.slice(0, 3)
        : street === 'turn'
          ? boardCards.slice(3, 4)
          : street === 'river'
            ? boardCards.slice(4, 5)
            : [];
    return {
      street,
      available,
      startPotMilliBb,
      endPotMilliBb,
      potDeltaMilliBb,
      dealtCards,
    };
  });

  const maxTimelinePotMilliBb = Math.max(
    1,
    ...streetTimelineNodes.map((n) => (n.available ? n.endPotMilliBb : 0)),
  );
  const availableTimelineNodes = streetTimelineNodes.filter((n) => n.available);
  const inflectionNode =
    availableTimelineNodes.reduce<(typeof streetTimelineNodes)[number] | null>((best, node) => {
      if (node.potDeltaMilliBb <= 0 && node.endPotMilliBb <= 0) return best;
      if (!best) return node;
      if (node.potDeltaMilliBb !== best.potDeltaMilliBb) {
        return node.potDeltaMilliBb > best.potDeltaMilliBb ? node : best;
      }
      return node.endPotMilliBb >= best.endPotMilliBb ? node : best;
    }, null);
  const inflectionStreet =
    inflectionNode && (inflectionNode.potDeltaMilliBb > 0 || inflectionNode.endPotMilliBb > 0)
      ? inflectionNode.street
      : null;

  const replayBoard = pokerState.board;
  const canSolveCurrentStreet = Boolean(
    onSolveSpot && replayBoard.length >= 3 && replayBoard.length <= 5,
  );

  const handleSolveCurrentStreet = () => {
    if (!onSolveSpot || replayBoard.length < 3 || replayBoard.length > 5) return;
    const isAtCurrentDecision =
      Boolean(currentDecision) &&
      currentDecision!.street === frameMeta.street &&
      frameIndex === currentDecision!.actionFrameIndex;
    const rawPotBb =
      isAtCurrentDecision && currentDecision!.potBeforeDecisionMilliBb > 0
        ? currentDecision!.potBeforeDecisionMilliBb / 1000
        : frameMeta.potMilliBb / 1000;
    const potBb = Math.max(1, Math.round(rawPotBb * 10) / 10);
    const liveStacks = pokerState.players
      .filter((p) => !p.folded && p.dealtIn && p.currentStackMilliBb > 0)
      .map((p) => p.currentStackMilliBb / 1000);
    const heroAtState = pokerState.players.find(
      (p) => p.playerId === record.payload.heroPlayerId,
    );
    const rawStackBb =
      liveStacks.length >= 2
        ? Math.min(...liveStacks)
        : heroAtState && heroAtState.currentStackMilliBb > 0
          ? heroAtState.currentStackMilliBb / 1000
          : record.payload.startingStackBb;
    const stackBb = Math.max(1, Math.round(rawStackBb * 10) / 10);
    const heroExact =
      record.payload.heroCards.length === 2 ? record.payload.heroCards.join('') : '';
    const chosenPreset = selectedPresetProfileId
      ? allVillainProfilesSignal.value.find((p) => p.id === selectedPresetProfileId)
      : null;
    const oopBase = 'QQ+, JJ, TT, AKs, AQs, AJs, KQs, KJs, QJs, JTs, T9s, 98s, AQo, KQo';
    const oopText = heroExact ? `${heroExact}, ${oopBase}` : oopBase;
    const ipText =
      chosenPreset?.rangeText ||
      evalData.villainRangeSpec?.canonical ||
      (evalData.villainRevealedCards
        ? `${evalData.villainRevealedCards.join('')}, KK+, QQ, JJ, TT, 99, AKs, AQs, KQs, QJs, JTs, 87s, AQo`
        : 'KK+, QQ, JJ, TT, AKs, AQs, KQs, QJs, JTs, 98s');
    const boardSlice = replayBoard.slice(0, 5);
    onSolveSpot({
      sourceRoomLabel: t('rooms.review.nav'),
      board: [...boardSlice],
      oopRangeText: oopText,
      ipRangeText: ipText,
      potBb,
      effectiveStackBb: stackBb,
      summaryLine: `${formatStreetName(frameMeta.street)} ${boardSlice.join(' ')} · ${formatAmount(potBb, unit)} · ${formatAmount(stackBb, unit)}${heroExact ? ` · ${heroExact}` : ''}`,
    });
  };

  return (
    <section className={styles.room} aria-label={t('review.title')}>
      <header className={styles.summaryBar}>
        <div className={styles.summaryLeft}>
          <div className={styles.heroCards} dir="ltr">
            {record.payload.heroCards.map((cardCode) => (
              <PlayingCard key={cardCode} card={cardCode} size="small" />
            ))}
          </div>
          <div className={styles.summaryText}>
            <div className={styles.summaryEyebrowRow}>
              <h1 className={styles.summaryTitle}>{t('review.title')}</h1>
              {snap.isStarterSample && <Chip>{t('review.starterBadge')}</Chip>}
            </div>
            <p className={styles.summaryFact}>
              <PokerNotation>{record.factTitle}</PokerNotation>
            </p>
          </div>
        </div>

        <div className={styles.summaryMeta} aria-label={loc('Hand summary metrics', 'Сводка раздачи', 'סיכום היד')}>
          {pokerState.players.find((p) => p.playerId === record.payload.heroPlayerId)?.position && (
            <Chip>
              <PokerNotation>
                {`${loc('Hero', 'Хиро', 'הירו')} ${pokerState.players.find((p) => p.playerId === record.payload.heroPlayerId)!.position}`}
              </PokerNotation>
            </Chip>
          )}
          <Chip>
            <PokerNotation>
              {`${formatStreetName(frameMeta.street)} · ${snap.decisions.length} ${loc('dec.', 'реш.', 'החל.')}`}
            </PokerNotation>
          </Chip>
          <Chip>
            <PokerNotation>
              {`${loc('Pot', 'Банк', 'קופה')} ${formatAmount(pokerState.potMilliBb / 1000, unit)}`}
            </PokerNotation>
          </Chip>
          {luck.isAvailable && luck.handEvBb !== null && (
            <Chip>
              <PokerNotation>
                {`${loc('EV', 'EV', 'EV')} ${formatSignedAmount(luck.handEvBb, luck.unitLabel)}`}
              </PokerNotation>
            </Chip>
          )}
          {luck.isAvailable && luck.runoutLuckBb !== null && (
            <Chip>
              <PokerNotation>
                {`${loc('Luck', 'Удача', 'מזל')} ${formatSignedAmount(luck.runoutLuckBb, luck.unitLabel)}`}
              </PokerNotation>
            </Chip>
          )}
        </div>

        <div className={styles.summaryRight}>
          <div className={styles.headerControls}>
            {!snap.isStarterSample && (
              <Button variant="secondary" onClick={() => store.openStarterFridayHand()}>
                {t('review.actions.loadExample')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => store.setActiveSideTab('saved')}>
              {t('review.actions.openLibrary')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                getSharedHandRecorderStore().loadSavedHand(record);
                navigateTo('hand');
              }}
            >
              {t('review.actions.editInRecorder')}
            </Button>
          </div>

          {luck.isAvailable && luck.actualNetBb !== null && (
            <div className={styles.totalReadout}>
              <span className={styles.microLabel}>{t('review.summary.totalLabel')}</span>
              <strong
                className={cx(
                  styles.totalValue,
                  luck.actualNetBb < 0
                    ? styles.totalNegative
                    : luck.actualNetBb > 0
                      ? styles.totalPositive
                      : undefined,
                )}
              >
                <PokerNotation>{formatSignedAmount(luck.actualNetBb, luck.unitLabel)}</PokerNotation>
              </strong>
            </div>
          )}
        </div>
      </header>

      <div className={styles.mainGrid}>
        {/* LEFT STAGE: Decision timeline + full-size Felt Table + clean playback bar */}
        <div className={styles.stageCol}>
          {snap.decisions.length > 0 && (
            <div className={styles.decisionList} role="navigation" aria-label={t('review.decisions.heading')}>
              {snap.decisions.map((dec) => {
                const isSel = selectedDecisionIdx === dec.decisionIndex;
                const actWord = formatActionWord(dec.actionMeta.type);
                const amtText =
                  dec.actionMeta.amountMilliBb !== undefined &&
                  dec.actionMeta.type !== 'fold' &&
                  dec.actionMeta.type !== 'check'
                    ? ` ${formatAmount(dec.actionMeta.amountMilliBb / 1000, unit)}`
                    : '';
                const isSelectedMistake = isSel && !verdictGated && evalData.isMathMistake;
                const isSelectedVerifiedOk =
                  isSel && !verdictGated && evalData.tier !== 'unavailable' && !evalData.isMathMistake;
                return (
                  <button
                    key={dec.decisionIndex}
                    type="button"
                    className={cx(styles.decisionRow, isSel && styles.decisionRowActive)}
                    aria-current={isSel ? 'step' : undefined}
                    onClick={() => store.selectDecision(dec.decisionIndex)}
                  >
                    <span className={styles.decisionIndex}>{dec.decisionIndex + 1}</span>
                    <span className={styles.decisionText}>
                      <span className={styles.decisionAction}>
                        <PokerNotation>{`${actWord}${amtText}`}</PokerNotation>
                      </span>
                      <span className={styles.decisionMeta}>
                        {`${t('review.replay.decisionTab', { index: dec.decisionIndex + 1 })} · ${formatStreetName(dec.street)}`}
                      </span>
                    </span>
                    <span
                      className={cx(
                        styles.decisionDot,
                        isSelectedMistake
                          ? styles.decisionDotOver
                          : isSelectedVerifiedOk
                            ? styles.decisionDotOk
                            : styles.decisionDotNeutral,
                      )}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          )}

          <Panel>
            <div className={styles.stageMetaBar}>
              <div className={styles.stageMetaStats}>
                <span>
                  {t('review.replay.frameCounter', {
                    current: formatNumber(frameIndex + 1),
                    total: formatNumber(snap.frames.length),
                  })}
                </span>
                <span className={styles.stageMetaDivider} aria-hidden="true" />
                <PokerNotation>
                  {currentStreetSummary && currentStreetSummary.spr !== null ? (
                    <PokerTerm term="spr">
                      {t('review.replay.potSpr', {
                        pot: currentPotText,
                        spr: formatNumber(currentStreetSummary.spr, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }),
                      })}
                    </PokerTerm>
                  ) : (
                    t('review.replay.potOnly', { pot: currentPotText })
                  )}
                </PokerNotation>
              </div>

              {canSolveCurrentStreet && (
                <div className={styles.solveBridgeSlot}>
                  <Button variant="secondary" onClick={handleSolveCurrentStreet}>
                    <svg
                      className={styles.solveBridgeIcon}
                      viewBox="0 0 16 16"
                      aria-hidden="true"
                    >
                      <path
                        d="M2.5 2.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9zm-6.5 6.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9z"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linejoin="round"
                      />
                    </svg>
                    {loc(
                      'Solve this street in DCFR',
                      'Решить этот стрит в DCFR',
                      'פתור רחוב זה ב-DCFR',
                    )}
                  </Button>
                </div>
              )}
            </div>

            <div className={styles.tableBox} data-tour="review-table">
              <FeltTable
                mode="hand"
                seats={feltSeats}
                activeSeatId={
                  pokerState.phase === 'betting'
                    ? (pokerState.actingPlayerId ?? undefined)
                    : undefined
                }
                pot={frameMeta.potMilliBb / 1000}
                potUnit={unit}
                board={feltBoard}
                showdownResult={showdownResultText}
                chipsToPotTrigger={allowCardMotion ? activeMotion.chipTrigger : 0}
                chipsToPotSeats={[...activeMotion.chipSeats]}
                ariaLabel={t('recorder.table.aria')}
              />
            </div>

            <nav
              className={styles.streetTimeline}
              aria-label={loc('Street timeline', 'Таймлайн стритов', 'ציר זמן לפי רחוב')}
              data-street-timeline="true"
            >
              {streetTimelineNodes.map((node) => {
                const isActive = frameMeta.street === node.street;
                const isInflection = node.available && inflectionStreet === node.street;
                const potRatio = node.available
                  ? Math.max(0.08, Math.min(1, node.endPotMilliBb / maxTimelinePotMilliBb))
                  : 0;
                return (
                  <button
                    key={node.street}
                    type="button"
                    disabled={!node.available}
                    aria-current={isActive ? 'step' : undefined}
                    className={cx(
                      styles.streetNode,
                      isActive && styles.streetNodeActive,
                      isInflection && styles.streetNodeInflection,
                    )}
                    onClick={() => {
                      const streetDecision = snap.decisions.find((d) => d.street === node.street);
                      if (streetDecision) {
                        store.selectDecision(streetDecision.decisionIndex);
                      } else {
                        store.selectStreet(node.street);
                      }
                    }}
                  >
                    <span className={styles.streetNodeTop}>
                      <span className={styles.streetNodeName}>
                        {formatStreetName(node.street)}
                      </span>
                      {isInflection && (
                        <span className={styles.streetInflectionPill}>
                          {loc('Key pot', 'Пик банка', 'קופה מכריעה')}
                        </span>
                      )}
                    </span>

                    <span className={styles.streetNodeCards} dir="ltr">
                      {!node.available ? (
                        <span className={styles.streetCardPlaceholder}>
                          {loc('Not reached', 'Не дошли', 'לא הגיע')}
                        </span>
                      ) : node.dealtCards.length > 0 ? (
                        node.dealtCards.map((c) => renderMiniCard(c))
                      ) : (
                        <span className={styles.streetCardPlaceholder}>
                          {loc('Hole cards', 'Карманные', 'קלפי יד')}
                        </span>
                      )}
                    </span>

                    <span className={styles.streetNodeFooter}>
                      <span className={styles.streetPotValue}>
                        {node.available ? (
                          <PokerNotation>
                            {formatAmount(node.endPotMilliBb / 1000, unit)}
                          </PokerNotation>
                        ) : (
                          '—'
                        )}
                      </span>
                      {node.available &&
                        node.street !== 'preflop' &&
                        node.potDeltaMilliBb > 0 && (
                          <span className={styles.streetPotDelta}>
                            <PokerNotation>
                              {`+${formatAmount(node.potDeltaMilliBb / 1000, unit)}`}
                            </PokerNotation>
                          </span>
                        )}
                    </span>

                    <span className={styles.streetPotMeter} aria-hidden="true">
                      <span
                        className={styles.streetPotMeterFill}
                        style={{ transform: `scaleX(${potRatio})` }}
                      />
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className={styles.playbackBar}>
              <div className={styles.playbackGroup}>
                <ChipButton
                  selected={false}
                  disabled={frameIndex <= 0}
                  onToggle={() => store.stepFrame(-1)}
                >
                  {t('review.replay.stepBack')}
                </ChipButton>
                <ChipButton
                  selected={false}
                  disabled={frameIndex >= snap.frames.length - 1}
                  onToggle={() => store.stepFrame(1)}
                >
                  {t('review.replay.stepNext')}
                </ChipButton>
              </div>

              <div className={styles.playbackGroup}>
                <ChipButton
                  selected={opponentEye}
                  onToggle={() => setOpponentEye((prev) => !prev)}
                >
                  {t('review.actions.opponentEye')}
                </ChipButton>
                {historyGroups.length > 0 && (
                  <ChipButton
                    selected={historyExpanded}
                    onToggle={() => setHistoryExpanded((prev) => !prev)}
                  >
                    {t('recorder.history.heading')}
                  </ChipButton>
                )}
                <ChipButton
                  selected={equityOverlayOpen}
                  onToggle={() => setEquityOverlayOpen((prev) => !prev)}
                >
                  {t('equityOverlay.trigger')} <Kbd>{shortcuts.inlineEquity}</Kbd>
                </ChipButton>
                {currentDecision && (
                  <ChipButton
                    selected={retryEnabled}
                    onToggle={() => setRetryEnabled((prev) => !prev)}
                  >
                    {t('review.retry.toggle')}
                  </ChipButton>
                )}
              </div>
            </div>

            {hasAnyHiddenVillainNow && (
              <p className={styles.noticeBanner}>{t('review.replay.hiddenNotice')}</p>
            )}

            {opponentEye && (
              <p className={styles.noticeBanner}>
                {t('review.opponentEye.banner', {
                  position: record.payload.heroPositionLabel,
                  line:
                    snap.frames
                      .slice(0, frameIndex + 1)
                      .filter(
                        (f) =>
                          f.playerId === record.payload.heroPlayerId &&
                          f.actionSeq !== undefined,
                      )
                      .map((f) => `${formatStreetName(f.street)}: ${formatFrameLabel(f, unit)}`)
                      .join(' · ') || t('review.opponentEye.noActions'),
                })}
              </p>
            )}

            {historyExpanded && historyGroups.length > 0 && (
              <div className={styles.historyScroll}>
                <HistoryRail
                  groups={historyGroups}
                  currentRowId={`frame-${frameIndex}`}
                  onSelectRow={(rowId) => {
                    const idx = Number(rowId.replace('frame-', ''));
                    if (Number.isInteger(idx)) store.jumpToFrame(idx);
                  }}
                />
              </div>
            )}

            {(() => {
              const decisionBoard = currentDecision?.boardAtDecision ?? [];
              const heroCardsPair =
                record.payload.heroCards.length === 2
                  ? ([record.payload.heroCards[0]!, record.payload.heroCards[1]!] as const)
                  : null;
              const canOpenDecisionInEquity =
                Boolean(onOpenInEquity) &&
                heroCardsPair !== null &&
                [0, 3, 4, 5].includes(decisionBoard.length);
              const canDrillDecision = Boolean(onDrillDecision) && heroCardsPair !== null;
              if (!canOpenDecisionInEquity && !canDrillDecision && !heroCardsPair) return null;

              return (
                <div className={styles.decisionActions}>
                  {canDrillDecision && heroCardsPair && (
                    <Button
                      variant="primary"
                      onClick={() => {
                        onDrillDecision?.({
                          position:
                            currentDecision?.actionMeta.positionLabel ??
                            record.payload.heroPositionLabel,
                          heroCards: heroCardsPair,
                        });
                      }}
                    >
                      {t('review.actions.drillThis')}
                    </Button>
                  )}
                  {canOpenDecisionInEquity && heroCardsPair && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        onOpenInEquity?.({
                          board: [...decisionBoard],
                          players: [
                            {
                              label:
                                currentDecision?.actionMeta.positionLabel ??
                                (record.payload.heroPositionLabel || t('recorder.table.heroLabel')),
                              rawInput: heroCardsPair.join(''),
                              isHero: true,
                            },
                            {
                              label:
                                evalData.villainPositionLabel ??
                                t('equity.row.villain', { index: 1 }),
                              rawInput:
                                evalData.villainRevealedCards?.join('') ||
                                evalData.villainRangeSpec?.canonical ||
                                'any',
                              isHero: false,
                            },
                            ...(evalData.additionalVillains ?? []).map((v) => ({
                              label: v.positionLabel,
                              rawInput: v.revealedCards?.join('') || 'any',
                              isHero: false,
                            })),
                          ],
                          potBeforeBetBb: currentDecision
                            ? currentDecision.potBeforeDecisionMilliBb / 1000
                            : undefined,
                          betToCallBb:
                            currentDecision && currentDecision.facingBet
                              ? currentDecision.callEconomics.callCommitmentMilliBb / 1000
                              : undefined,
                          remainingStackBb: (() => {
                            const heroAtState = pokerState.players.find(
                              (p) => p.playerId === record.payload.heroPlayerId,
                            );
                            if (!heroAtState) return undefined;
                            const callExtra =
                              currentDecision && currentDecision.facingBet
                                ? currentDecision.callEconomics.callCommitmentMilliBb
                                : 0;
                            return (heroAtState.currentStackMilliBb + callExtra) / 1000;
                          })(),
                        });
                      }}
                    >
                      {t('review.actions.openInEquity')}
                    </Button>
                  )}
                  {heroCardsPair && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const potBb = currentDecision
                          ? Math.max(1, currentDecision.potBeforeDecisionMilliBb / 1000)
                          : 7.5;
                        const heroAtState = pokerState.players.find(
                          (p) => p.playerId === record.payload.heroPlayerId,
                        );
                        const stackBb = heroAtState
                          ? Math.max(4, heroAtState.currentStackMilliBb / 1000)
                          : record.payload.startingStackBb;
                        const posLabel =
                          currentDecision?.actionMeta.positionLabel ??
                          record.payload.heroPositionLabel;
                        void import('../../../domain/training').then((m) => {
                          m.queueSandboxSpot({
                            heroCards: heroCardsPair,
                            board: [...decisionBoard],
                            potBb,
                            stackBb,
                            position: posLabel,
                          });
                          m.getSharedTrainingStore().setActiveView('sandbox');
                          navigateTo('training');
                        });
                      }}
                    >
                      {t('training.sandbox.openFromBridge')}
                    </Button>
                  )}
                  {onPlayAgain && (
                    <Button variant="secondary" onClick={() => onPlayAgain()}>
                      {t('review.actions.playAgainBtn')}
                    </Button>
                  )}
                </div>
              );
            })()}
          </Panel>
        </div>

        {/* RIGHT INSPECTOR: Integrated 3-tab panel (Verdict & EV | What-If & Share | Notes) */}
        <div className={styles.inspectorCol}>
          <Panel
            label={t('review.decision.heading', {
              index: currentDecision ? currentDecision.decisionIndex + 1 : 1,
              street: formatStreetName(currentDecision?.street ?? frameMeta.street),
            })}
            loading={evalData.isLoading}
            tier={decisionTier}
          >
            <div className={styles.inspectorHeader}>
              <SegmentedControl<'verdict' | 'whatif' | 'notes'>
                ariaLabel={loc('Review inspector', 'Инспектор разбора', 'מפקח סקירה')}
                options={[
                  { value: 'verdict', label: loc('Verdict & EV', 'Вердикт и EV', 'פסק דין ו-EV') },
                  { value: 'whatif', label: loc('What if & Share', 'Что если и код', 'מה אם ושיתוף') },
                  {
                    value: 'notes',
                    label:
                      notesCount > 0
                        ? `${loc('Notes', 'Заметки', 'הערות')} (${notesCount})`
                        : loc('Notes', 'Заметки', 'הערות'),
                  },
                ]}
                value={inspectorTab}
                onChange={(v) => setInspectorTab(v)}
              />
            </div>

            {inspectorTab === 'verdict' && (
              <div className={styles.inspectorBody}>
                {currentDecision && (
                  <p className={styles.priceLine}>
                    {currentDecision.facingBet && currentDecision.requiredEquityPct !== null ? (
                      tNodes('review.decision.priceLine', {
                        call: (
                          <PokerNotation>
                            {formatAmount(
                              currentDecision.callEconomics.callCommitmentMilliBb / 1000,
                              unit,
                            )}
                          </PokerNotation>
                        ),
                        potAfter: (
                          <PokerNotation>
                            {formatAmount(
                              currentDecision.callEconomics.actorContestablePotAfterCallMilliBb /
                                1000,
                              unit,
                            )}
                          </PokerNotation>
                        ),
                        needed: <PokerNotation>{neededPctText}</PokerNotation>,
                      })
                    ) : (
                      tNodes('review.decision.openPriceLine', {
                        action: formatActionWord(currentDecision.actionMeta.type),
                        street: formatStreetName(currentDecision.street),
                        pot: (
                          <PokerNotation>
                            {formatAmount(currentDecision.potBeforeDecisionMilliBb / 1000, unit)}
                          </PokerNotation>
                        ),
                      })
                    )}
                  </p>
                )}

                <div className={styles.counterfactualBar}>
                  <span className={styles.microLabel}>
                    <PokerTerm term="counterfactual_range">{t('review.decision.rangeAria')}</PokerTerm>
                  </span>
                  <SegmentedControl
                    ariaLabel={t('review.decision.rangeAria')}
                    options={counterfactualOptions}
                    value={counterfactualMode}
                    onChange={(next) => {
                      setSelectedPresetProfileId(null);
                      store.setCounterfactualRange(next);
                    }}
                  />
                  {!isSettledNow && curRevealedIds.size === 0 && evalData.villainRevealedCards && (
                    <ChipButton
                      selected={revealHindsightCards}
                      onToggle={() => setRevealHindsightCards((prev) => !prev)}
                    >
                      {revealHindsightCards
                        ? loc('Hide villain cards', 'Скрыть карты оппонента', 'הסתר קלפי יריב')
                        : loc('Reveal villain cards', 'Показать карты оппонента', 'חשוף קלפי יריב')}
                    </ChipButton>
                  )}
                </div>
                {counterfactualMode !== 'showed' && allVillainProfilesSignal.value.length > 0 && (
                  <div className={styles.chipGroup}>
                    {allVillainProfilesSignal.value.slice(0, 6).map((prof) => (
                      <ChipButton
                        key={prof.id}
                        selected={selectedPresetProfileId === prof.id}
                        onToggle={() => {
                          setSelectedPresetProfileId((prev) => (prev === prof.id ? null : prof.id));
                        }}
                      >
                        <PokerNotation>{prof.name}</PokerNotation>
                      </ChipButton>
                    ))}
                  </div>
                )}

                {counterfactualMode !== 'showed' && (
                  <p className={styles.noticeBanner}>
                    {t('review.decision.assumptionNote', { range: rangeLabelText })}
                  </p>
                )}

                {retryEnabled && currentDecision && decisionKey && (
                  <div className={styles.decisionActions}>
                    {retryMasked ? (
                      (currentDecision.facingBet
                        ? (['fold', 'call', 'raise'] as const)
                        : (['check', 'bet'] as const)
                      ).map((act) => (
                        <Button
                          key={act}
                          variant="secondary"
                          onClick={() =>
                            setRetryChoiceByKey((prev) => ({
                              ...prev,
                              [decisionKey]: act,
                            }))
                          }
                        >
                          {formatActionWord(act)}
                        </Button>
                      ))
                    ) : (
                      <p className={styles.noticeBanner}>
                        {t('review.retry.result', {
                          retried: formatActionWord(retryChoice ?? ''),
                          played: formatActionWord(currentDecision.actionMeta.type),
                        })}
                      </p>
                    )}
                  </div>
                )}

                <EquityList
                  ariaLabel={t('review.decision.barsAria')}
                  rowKeys={[
                    ...(evalData.requiredEquityPct !== null ? ['required-equity'] : []),
                    ...(evalData.heroEquityPct !== null ? ['hero-decision-equity'] : []),
                    ...(evalData.villainEquityPct !== null ? ['villain-decision-equity'] : []),
                    ...(evalData.additionalVillains ?? []).map((v) => `villain-${v.playerId}`),
                  ]}
                >
                  {evalData.requiredEquityPct !== null && (
                    <EquityRow
                      id="required-equity"
                      density="dense"
                      who={t('review.decision.neededRow')}
                      whoMeta={<PokerTerm term="pot_odds">{t('review.decision.neededMeta')}</PokerTerm>}
                      hideCards
                      barTone="brass"
                      equityPct={evalData.requiredEquityPct}
                    />
                  )}

                  {evalData.heroEquityPct !== null && (
                    <EquityRow
                      id="hero-decision-equity"
                      density="dense"
                      who={t('review.decision.hadRow')}
                      whoMeta={
                        counterfactualMode === 'showed' && evalData.villainRevealedCards
                          ? t('review.decision.hadExactMeta', {
                              position: evalData.villainPositionLabel ?? '',
                              cards: visibleVillainCards
                                ? visibleVillainCards.join(' ')
                                : loc('hidden', 'скрыты', 'מוסתר'),
                            })
                          : t('review.decision.hadRangeMeta', { range: rangeLabelText })
                      }
                      isHero
                      cards={record.payload.heroCards.map((c) => ({ card: c, state: 'face' as const }))}
                      barTone={evalData.isMathMistake ? 'over' : 'accent'}
                      equityPct={evalData.heroEquityPct}
                      deltaPct={evalData.deltaVsRequiredPct ?? undefined}
                    />
                  )}

                  {evalData.villainEquityPct !== null && (
                    <EquityRow
                      id="villain-decision-equity"
                      density="dense"
                      who={t('review.decision.villainRow', {
                        position: evalData.villainPositionLabel ?? '',
                      })}
                      cards={
                        evalData.villainRevealedCards
                          ? visibleVillainCards
                            ? visibleVillainCards.map((c) => ({
                                card: c,
                                state: 'face' as const,
                              }))
                            : [{ state: 'back' as const }, { state: 'back' as const }]
                          : undefined
                      }
                      rangeLabel={evalData.villainRangeSpec?.canonical}
                      rangeMatrix={evalData.villainRangeSpec?.rangeMatrix}
                      rangeComboLabel={
                        evalData.villainRangeSpec
                          ? t('review.decision.combosLabel', {
                              count: evalData.villainRangeSpec.eligibleCombos,
                            })
                          : undefined
                      }
                      barTone="under"
                      equityPct={evalData.villainEquityPct}
                    />
                  )}

                  {(evalData.additionalVillains ?? []).map((v) => (
                    <EquityRow
                      key={v.playerId}
                      id={`villain-${v.playerId}`}
                      density="dense"
                      who={t('review.decision.villainRow', { position: v.positionLabel })}
                      whoMeta={v.revealedCards ? undefined : t('kit.equity.factUnknown')}
                      cards={
                        v.revealedCards
                          ? isSettledNow || revealHindsightCards || curRevealedIds.has(v.playerId)
                            ? v.revealedCards.map((c) => ({ card: c, state: 'face' as const }))
                            : [{ state: 'back' as const }, { state: 'back' as const }]
                          : undefined
                      }
                      barTone="under"
                      equityPct={v.equityPct}
                    />
                  ))}
                </EquityList>

                {preflopVerdict && (
                  <PreflopBaselineSection verdict={preflopVerdict} wipeKey={frameIndex} />
                )}

                {currentDecision &&
                  (currentDecision.street === 'flop' ||
                    currentDecision.street === 'turn' ||
                    currentDecision.street === 'river') && (
                  <StreetBaselineSection
                    street={currentDecision.street}
                    state={flopBaselineState}
                    handClass={handClassOfCards(record.payload.heroCards) ?? ''}
                    onRun={runStreetBaseline}
                    wipeKey={frameIndex}
                  />
                )}

                {pokerState.board.length >= 4 && record.payload.heroCards && decisionKey && (
                  <div className={styles.counterfactualBar}>
                    <span className={styles.microLabel}>
                      {loc('Inline solver check', 'Быстрая проверка солвером', 'בדיקת סולבר מהירה')}
                    </span>
                    <Button
                      variant="secondary"
                      disabled={inlineGto?.decisionKey === decisionKey && inlineGto.status === 'solving'}
                      onClick={() => {
                        const keyNow = decisionKey;
                        const boardCards = [...pokerState.board];
                        const heroPair = record.payload.heroCards!;
                        const potBb = currentDecision
                          ? Math.max(1, currentDecision.potBeforeDecisionMilliBb / 1000)
                          : 12;
                        const heroAtState = pokerState.players.find(
                          (p) => p.playerId === record.payload.heroPlayerId,
                        );
                        const stackBb = heroAtState
                          ? Math.max(2, heroAtState.currentStackMilliBb / 1000)
                          : 40;
                        setInlineGto({ decisionKey: keyNow, status: 'solving' });
                        void import('../../../engine-api').then(async (api) => {
                          try {
                            const client = api.getSharedSolverClient();
                            const baseClasses = [
                              'AA', 'KK', 'QQ', 'JJ', 'TT', '99',
                              'AKs', 'AQs', 'AJs', 'KQs', 'KJs', 'QJs', 'JTs', 'T9s', '98s', 'AQo', 'KQo',
                            ];
                            const r0 = heroPair[0]![0]!;
                            const r1 = heroPair[1]![0]!;
                            const suited = heroPair[0]![1] === heroPair[1]![1];
                            const ranks = 'AKQJT98765432';
                            const heroClass =
                              r0 === r1
                                ? `${r0}${r1}`
                                : ranks.indexOf(r0) < ranks.indexOf(r1)
                                  ? `${r0}${r1}${suited ? 's' : 'o'}`
                                  : `${r1}${r0}${suited ? 's' : 'o'}`;
                            const oopClasses = baseClasses.includes(heroClass)
                              ? baseClasses
                              : [heroClass, ...baseClasses];
                            const oopRange = api.expandHandClassesToComboMap(oopClasses);
                            const ipRange = api.expandHandClassesToComboMap(baseClasses);
                            const betMenu = {
                              betPcts: [0.5, 1.0],
                              raisePcts: [0.75],
                              raiseCap: 1,
                              includeAllIn: true,
                            };
                            const result =
                              boardCards.length >= 5
                                ? await client.startRiverSolve(
                                    {
                                      spotId: `review-inline-${keyNow}`,
                                      board: boardCards.slice(0, 5) as [string, string, string, string, string],
                                      potBb,
                                      effectiveStackBb: stackBb,
                                      oopRangeByCombo: oopRange,
                                      ipRangeByCombo: ipRange,
                                      betMenu,
                                    },
                                    { params: { iterations: 120 }, targetExploitabilityPct: 0.35 },
                                  )
                                : await client.startTurnSolve(
                                    {
                                      spotId: `review-inline-${keyNow}`,
                                      turnBoard: boardCards.slice(0, 4) as [string, string, string, string],
                                      potBb,
                                      effectiveStackBb: stackBb,
                                      oopRangeByCombo: oopRange,
                                      ipRangeByCombo: ipRange,
                                      turnBetMenu: betMenu,
                                      riverBetMenu: { betPcts: [0.66], raisePcts: [], raiseCap: 0, includeAllIn: true },
                                      riverSamplingMode: 'all_rivers',
                                    },
                                    { params: { iterations: 60 }, targetExploitabilityPct: 0.8 },
                                  );

                            const rootInsp = result.rootInspection;
                            const cell = rootInsp?.matrix169.find((c) => c.handClass === heroClass);
                            const segments: MixSegment[] = cell
                              ? Object.entries(cell.actionFrequencies)
                                  .filter(([, f]) => f > 0.01)
                                  .map(([label, freq], idx): MixSegment => {
                                    const tone: MixSegmentTone =
                                      label === 'Fold'
                                        ? 'fold'
                                        : label === 'Check' || label === 'Call'
                                          ? 'call'
                                          : label.startsWith('All-in')
                                            ? 'raise3'
                                            : idx <= 1
                                              ? 'raise1'
                                              : 'raise2';
                                    return {
                                      id: `inline-gto-${label}`,
                                      pct: freq * 100,
                                      label: `${label} ${Math.round(freq * 100)}%`,
                                      tone,
                                    };
                                  })
                              : (rootInsp?.actions ?? [])
                                  .filter((a) => a.frequency > 0.01)
                                  .map((a, idx): MixSegment => ({
                                    id: `inline-gto-root-${a.actionIndex}`,
                                    pct: a.frequency * 100,
                                    label: `${a.label} ${Math.round(a.frequency * 100)}%`,
                                    tone:
                                      a.kind === 'fold'
                                        ? 'fold'
                                        : a.kind === 'check' || a.kind === 'call'
                                          ? 'call'
                                          : a.kind === 'all_in'
                                            ? 'raise3'
                                            : idx <= 1
                                              ? 'raise1'
                                              : 'raise2',
                                  }));

                            playTableSound('win');
                            setInlineGto({
                              decisionKey: keyNow,
                              status: 'done',
                              elapsedMs: Math.round(result.elapsedMs),
                              exploitabilityPct: result.exploitabilityPctPot ?? undefined,
                              heroClassLabel: cell ? heroClass : 'Range',
                              segments,
                              oopEvBb: result.oopEvBb,
                            });
                          } catch (err) {
                            setInlineGto({
                              decisionKey: keyNow,
                              status: 'error',
                              error: err instanceof Error ? err.message : 'Inline solve failed',
                            });
                          }
                        });
                      }}
                    >
                      {inlineGto?.decisionKey === decisionKey && inlineGto.status === 'solving'
                        ? loc('Solving…', 'Расчёт…', 'מחשב…')
                        : loc('Solver check', 'Проверка солвером', 'בדיקת סולבר')}
                    </Button>
                  </div>
                )}

                {inlineGto && inlineGto.decisionKey === decisionKey && inlineGto.status === 'done' && inlineGto.segments && (
                  <div className={styles.thinkingStack}>
                    <span className={styles.microLabel}>
                      {`GTO (${inlineGto.heroClassLabel}) · ${formatNumber(inlineGto.elapsedMs ?? 0)} ms${inlineGto.exploitabilityPct !== undefined ? ` · ${formatNumber(inlineGto.exploitabilityPct, { maximumFractionDigits: 2 })}% pot` : ''}`}
                    </span>
                    <MixBar wipeKey={frameIndex} segments={inlineGto.segments} />
                  </div>
                )}

                {inlineGto && inlineGto.decisionKey === decisionKey && inlineGto.status === 'error' && (
                  <p className={styles.noticeBanner}>{inlineGto.error}</p>
                )}

                {verdictGated && (
                  <div className={styles.thinkingStack}>
                    <span className={styles.microLabel}>{t('review.decision.thinkingHeading')}</span>
                    <div className={styles.chipGroup}>
                      {THINKING_REASONS.map((reasonId) => (
                        <ChipButton
                          key={reasonId}
                          selected={activeNote?.reasonChip === reasonId}
                          onToggle={() => {
                            void store.toggleThinkingReason(reasonId);
                          }}
                        >
                          {t(`recorder.thinking.${reasonId}`)}
                        </ChipButton>
                      ))}
                    </div>
                  </div>
                )}

                <TeacherCallout
                  surface="well"
                  heading={coachHeading ?? t('review.teacher.heading')}
                  text={coachText}
                  mood={coachMood}
                  typingSpeed="instant"
                />

                {currentDecision && evalData.heroEquityPct !== null && (
                  <AskTeacherMenu
                    facts={{
                      street: currentDecision.street,
                      heroHand:
                        record.payload.heroCards.length === 2
                          ? record.payload.heroCards.join(' ')
                          : 'Hero',
                      potBb: Math.max(
                        1,
                        currentDecision.callEconomics.actorContestablePotAfterCallMilliBb / 1000,
                      ),
                      chosenAction: currentDecision.actionMeta.type,
                      bestAction: currentDecision.actionMeta.type,
                      evGapBb: 0,
                      measuredErrorBb: 0.05,
                      tier: evalData.tier === 'exact' ? 'exact' : 'estimated',
                      heroEquityPct: evalData.heroEquityPct,
                      requiredEquityPct: evalData.requiredEquityPct ?? undefined,
                    }}
                  />
                )}

                {record.payload.heroCards.length === 2 && (() => {
                  const ps = record.payload.pokerState;
                  const heroPl = ps.players.find((p) => p.playerId === record.payload.heroPlayerId);
                  const posByPlayer = new Map(ps.players.map((p) => [p.playerId, p.position]));
                  const storyActions: HandStoryFacts['actions'][number][] = ps.actionHistory
                    .filter((a) => {
                      const k = a.submittedAction.type;
                      return (
                        k === 'fold' ||
                        k === 'check' ||
                        k === 'call' ||
                        k === 'bet' ||
                        k === 'raise' ||
                        k === 'all_in'
                      );
                    })
                    .map((a) => ({
                      street: a.street,
                      actor: posByPlayer.get(a.playerId) ?? a.playerId,
                      isHero: a.playerId === record.payload.heroPlayerId,
                      action: a.submittedAction.type as HandStoryFacts['actions'][number]['action'],
                      amountBb:
                        a.committedMilliBb > 0 ? a.committedMilliBb / 1000 : undefined,
                    }));
                  const story = realizeHandStory(
                    {
                      heroPosition: heroPl?.position ?? 'BTN',
                      heroCards: [record.payload.heroCards[0]!, record.payload.heroCards[1]!],
                      board: ps.board,
                      actions: storyActions,
                      potBb: Math.max(0, ps.potMilliBb / 1000),
                    },
                    langSignal.value,
                  );
                  return (
                    <TeacherCallout
                      surface="well"
                      heading={loc('Hand story', 'История раздачи', 'סיפור היד')}
                      text={story}
                      mood="curious"
                      typingSpeed="instant"
                    />
                  );
                })()}

                <div className={styles.luckBlock}>
                  <div className={styles.luckHeader}>
                    <span className={styles.microLabel}>
                      <PokerTerm term="decisions_vs_luck">{t('review.luck.heading')}</PokerTerm>
                    </span>
                    <TierBadge {...luckTier} />
                  </div>
                  {!luck.isAvailable ? (
                    <p className={styles.honestyNote}>
                      {luck.unavailableReason === 'spot_incomplete'
                        ? t('review.luck.unavailableSpot')
                        : t('review.luck.unavailableHidden')}
                    </p>
                  ) : (
                    <>
                      <FactTileRow>
                        <FactTile
                          label={t('review.luck.callVsFoldEv')}
                          value={luck.callVsFoldEvBb}
                          decimals={1}
                          unit={luck.unitLabel}
                          note={t('review.luck.callVsFoldEvNote', {
                            invested: formatAmount(priorInvestedBb, luck.unitLabel),
                          })}
                        />
                      </FactTileRow>

                      <div className={styles.decompList}>
                        {luck.handEvBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.handEv')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={
                                  luck.handEvBb >= 0
                                    ? styles.decompFillPositive
                                    : styles.decompFillNegative
                                }
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.handEvBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.handEvBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}

                        {luck.runoutLuckBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.runoutLuck')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={styles.decompFillLuck}
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.runoutLuckBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.runoutLuckBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}

                        {luck.actualNetBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.actualNet')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={
                                  luck.actualNetBb >= 0
                                    ? styles.decompFillPositive
                                    : styles.decompFillNegative
                                }
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.actualNetBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.actualNetBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {inspectorTab === 'whatif' && (
              <div className={styles.inspectorBody}>
                {currentDecision && (() => {
                  const potBb = currentDecision.potBeforeDecisionMilliBb / 1000;
                  const toCallBb = currentDecision.facingBet
                    ? currentDecision.callEconomics.callCommitmentMilliBb / 1000
                    : 0;
                  const heroPlayerAtState = pokerState.players.find(
                    (p) => p.playerId === record.payload.heroPlayerId,
                  );
                  const heroStackBb =
                    ((heroPlayerAtState?.currentStackMilliBb ?? 0) +
                      (currentDecision.actionMeta.amountMilliBb ?? 0)) /
                    1000;
                  const potAfterCall = potBb + toCallBb;
                  const callReqPct =
                    potAfterCall > 0 ? ((toCallBb / potAfterCall) * 100).toFixed(1) : '0.0';
                  const callNextSpr =
                    potAfterCall > 0
                      ? (Math.max(0, heroStackBb - toCallBb) / potAfterCall).toFixed(1)
                      : '0.0';

                  const raiseExtraBb = Math.max(1, Number((potAfterCall * whatIfFraction).toFixed(1)));
                  const totalInvestedBb = toCallBb + raiseExtraBb;
                  const breakEvenFoldPct =
                    potBb + totalInvestedBb > 0
                      ? ((totalInvestedBb / (potBb + totalInvestedBb)) * 100).toFixed(1)
                      : '0.0';
                  const finalCalledPotBb = potBb + toCallBb + raiseExtraBb * 2;
                  const villainPricePct =
                    finalCalledPotBb > 0
                      ? ((raiseExtraBb / finalCalledPotBb) * 100).toFixed(1)
                      : '0.0';
                  const raiseNextSpr =
                    finalCalledPotBb > 0
                      ? (Math.max(0, heroStackBb - totalInvestedBb) / finalCalledPotBb).toFixed(1)
                      : '0.0';

                  const decisionPosition =
                    currentDecision.actionMeta.positionLabel ?? record.payload.heroPositionLabel;
                  const minBoardLen = currentDecision.boardAtDecision.length;
                  const echoHands = store.savedHandsSignal.value.filter(
                    (h) =>
                      h.objectId !== record.objectId &&
                      !h.archived &&
                      h.payload.heroPositionLabel === decisionPosition &&
                      h.payload.pokerState.board.length >= minBoardLen,
                  );

                  return (
                    <>
                      <PanelSection label={t('review.whatIf.heading')}>
                        <div className={styles.thinkingStack}>
                          <p className={styles.honestyNote}>
                            {t('review.whatIf.ifFold', {
                              pot: formatAmount(potBb, unit),
                              unit,
                            })}
                          </p>
                          {toCallBb > 0 && (
                            <p className={styles.honestyNote}>
                              {t('review.whatIf.ifCall', {
                                call: formatAmount(toCallBb, unit),
                                pot: formatAmount(potAfterCall, unit),
                                req: callReqPct,
                                spr: callNextSpr,
                              })}
                            </p>
                          )}
                          <div className={styles.chipGroup}>
                            <ChipButton
                              selected={whatIfFraction === 0.5}
                              onToggle={() => setWhatIfFraction(0.5)}
                            >
                              {t('review.whatIf.sizeHalf')}
                            </ChipButton>
                            <ChipButton
                              selected={whatIfFraction === 0.67}
                              onToggle={() => setWhatIfFraction(0.67)}
                            >
                              {t('review.whatIf.sizeTwoThirds')}
                            </ChipButton>
                            <ChipButton
                              selected={whatIfFraction === 1}
                              onToggle={() => setWhatIfFraction(1)}
                            >
                              {t('review.whatIf.sizePot')}
                            </ChipButton>
                          </div>
                          <p className={styles.honestyNote}>
                            {t('review.whatIf.ifVillainFolds', {
                              bet: formatAmount(totalInvestedBb, unit),
                              pot: formatAmount(potBb, unit),
                              be: breakEvenFoldPct,
                            })}
                          </p>
                          <p className={styles.honestyNote}>
                            {t('review.whatIf.ifVillainCalls', {
                              bet: formatAmount(totalInvestedBb, unit),
                              pot: formatAmount(finalCalledPotBb, unit),
                              vPrice: villainPricePct,
                              spr: raiseNextSpr,
                            })}
                          </p>
                        </div>
                      </PanelSection>

                      <PanelSection label={t('review.echo.heading')}>
                        <div className={styles.thinkingStack}>
                          <p className={styles.honestyNote}>
                            {t('review.echo.summary', {
                              count: echoHands.length,
                              street: formatStreetName(currentDecision.street),
                              position: decisionPosition,
                            })}
                          </p>
                          {echoHands.length === 0 ? (
                            <p className={styles.honestyNote}>{t('review.echo.empty')}</p>
                          ) : (
                            <div className={styles.chipGroup}>
                              {echoHands.slice(0, 3).map((echo) => (
                                <ChipButton
                                  key={echo.objectId}
                                  selected={false}
                                  onToggle={() => store.openSavedHand(echo)}
                                >
                                  {echo.factTitle}
                                </ChipButton>
                              ))}
                            </div>
                          )}
                        </div>
                      </PanelSection>
                    </>
                  );
                })()}

                {(() => {
                  const boardText =
                    record.payload.pokerState.board.length > 0
                      ? record.payload.pokerState.board.join(' ')
                      : t('recorder.street.preflop');
                  const lastPotSummary = [...snap.streetSummaries]
                    .reverse()
                    .find((s) => s.available && s.potMilliBb > 0);
                  const potPart =
                    shareAmounts && lastPotSummary
                      ? ` · ${formatAmount(lastPotSummary.potMilliBb / 1000, unit)}`
                      : '';
                  const sanitizeLine = (line: string) =>
                    line
                      .split(/\s+/)
                      .filter(Boolean)
                      .map((tok) => {
                        let next = tok;
                        if (!sharePositions) {
                          next = next.replace(/^(?:utg\+1|utg|lj|hj|co|btn|sb|bb):/i, '');
                        }
                        if (!shareAmounts) {
                          next = next.replace(/^([br])\d+(?:\.\d+)?$/i, '$1');
                        }
                        return next;
                      })
                      .filter(Boolean)
                      .join(' ');
                  const shareLines: string[] = [
                    `Riverline · ${sharePositions ? record.payload.heroPositionLabel : t('recorder.table.heroLabel')} (${record.payload.heroCards.join(' ')})`,
                    `${boardText}${potPart}`,
                    ...(sharePositions || shareAmounts
                      ? [sanitizeLine(record.payload.shorthandLine)]
                      : []),
                  ];
                  if (currentDecision && evalData.heroEquityPct !== null) {
                    shareLines.push(
                      `${formatStreetName(currentDecision.street)}: ${evalData.heroEquityPct.toFixed(1)}%`,
                    );
                  }
                  const trimmedHandNote = (record.payload.handNote ?? '').trim();
                  if (shareNotes && trimmedHandNote) {
                    shareLines.push(trimmedHandNote);
                  }
                  const shareCardText = shareLines.join('\n');

                  return (
                    <PanelSection label={t('review.share.heading')}>
                      <div className={styles.thinkingStack}>
                        <div className={styles.chipGroup}>
                          <ChipButton
                            selected={sharePositions}
                            onToggle={() => setSharePositions((v) => !v)}
                          >
                            {t('review.share.showPositions')}
                          </ChipButton>
                          <ChipButton
                            selected={shareAmounts}
                            onToggle={() => setShareAmounts((v) => !v)}
                          >
                            {t('review.share.showAmounts')}
                          </ChipButton>
                          <ChipButton
                            selected={shareNotes}
                            onToggle={() => setShareNotes((v) => !v)}
                          >
                            {t('review.share.showNotes')}
                          </ChipButton>
                        </div>
                        <pre className={styles.honestyNote}>{shareCardText}</pre>
                        <div className={styles.decisionActions}>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              void navigator.clipboard?.writeText?.(shareCardText);
                              setShareCopied(true);
                            }}
                          >
                            {shareCopied ? t('review.share.copied') : t('review.share.copy')}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              try {
                                const compact = {
                                  line: record.payload.shorthandLine,
                                  hc: record.payload.heroCards,
                                  pos: record.payload.heroPositionLabel,
                                  st: record.payload.startingStackBb,
                                  n: record.payload.handNote ?? '',
                                };
                                const code = `RLH1:${btoa(unescape(encodeURIComponent(JSON.stringify(compact))))}`;
                                void navigator.clipboard?.writeText?.(code);
                                setHandCodeMsg(
                                  loc('Hand code copied', 'Код раздачи скопирован', 'קוד היד הועתק'),
                                );
                                window.setTimeout(() => setHandCodeMsg(null), 2600);
                              } catch {
                                setHandCodeMsg(
                                  loc(
                                    'Could not copy code',
                                    'Не удалось скопировать код',
                                    'לא ניתן להעתיק קוד',
                                  ),
                                );
                              }
                            }}
                          >
                            {handCodeMsg ??
                              loc('Copy hand code', 'Копировать код', 'העתק קוד יד')}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setImportHandOpen((prev) => !prev);
                              setImportHandDraft('');
                            }}
                          >
                            {importHandOpen
                              ? loc('Cancel', 'Отмена', 'ביטול')
                              : loc('Import code', 'Импорт кода', 'ייבא קוד')}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              const blob = new Blob([shareCardText], {
                                type: 'text/plain;charset=utf-8',
                              });
                              const url = URL.createObjectURL(blob);
                              const link = document.createElement('a');
                              link.href = url;
                              link.download = 'riverline-hand.txt';
                              document.body.appendChild(link);
                              link.click();
                              link.remove();
                              URL.revokeObjectURL(url);
                            }}
                          >
                            {t('review.share.download')}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              const ps = record.payload.pokerState;
                              void exportSpotSnapshotPng({
                                title: loc('Hand Review Snapshot', 'Снимок разбора раздачи', 'צילום סקירת יד'),
                                subtitle: sharePositions
                                  ? `${ps.board.length > 0 ? ps.board.join(' ') : 'Preflop'} · Pot ${(ps.potMilliBb / 1000).toFixed(1)} bb`
                                  : `Pot ${(ps.potMilliBb / 1000).toFixed(1)} bb`,
                                tierLabel:
                                  evalData.tier === 'exact'
                                    ? 'Exact'
                                    : evalData.tier === 'estimated'
                                      ? 'Estimated'
                                      : 'Verified',
                                board: ps.board,
                                heroHand:
                                  record.payload.heroCards.length === 2
                                    ? record.payload.heroCards.join(' ')
                                    : undefined,
                                potLabel: `Pot ${(ps.potMilliBb / 1000).toFixed(1)} bb`,
                                caption:
                                  evalData.heroEquityPct !== null
                                    ? `Hero equity ${evalData.heroEquityPct.toFixed(1)}%${evalData.requiredEquityPct !== null ? ` vs ${evalData.requiredEquityPct.toFixed(1)}% required` : ''}.`
                                    : loc('Saved hand review snapshot', 'Снимок разбора раздачи', 'צילום סקירת יד'),
                                hideAmounts: !shareAmounts,
                                fileName: `riverline-hand-${record.objectId.slice(0, 8)}.png`,
                              });
                            }}
                          >
                            {loc('Export PNG', 'Скачать PNG', 'ייצא PNG')}
                          </Button>
                        </div>
                        {importHandOpen && (
                          <div className={styles.decisionActions}>
                            <TextField
                              ariaLabel={loc(
                                'Paste RLH1 hand code',
                                'Вставьте код раздачи RLH1',
                                'הדבק קוד יד RLH1',
                              )}
                              value={importHandDraft}
                              placeholder={loc(
                                'Paste RLH1:... hand code from a friend',
                                'Вставьте код RLH1:... от друга',
                                'הדבק קוד RLH1:... מחבר',
                              )}
                              ltrInput
                              onValueChange={setImportHandDraft}
                            />
                            <Button
                              variant="primary"
                              onClick={() => {
                                const raw = importHandDraft.trim();
                                if (!raw.startsWith('RLH1:')) {
                                  setHandCodeMsg(
                                    loc('Invalid hand code', 'Неверный код раздачи', 'קוד יד לא תקין'),
                                  );
                                  return;
                                }
                                try {
                                  const parsed = JSON.parse(
                                    decodeURIComponent(escape(atob(raw.slice(5)))),
                                  ) as {
                                    line?: string;
                                    hc?: [string, string];
                                    pos?: string;
                                    st?: number;
                                    n?: string;
                                  };
                                  if (parsed.line) {
                                    const handStore = getSharedHandRecorderStore();
                                    handStore.resetHand();
                                    if (parsed.hc && parsed.hc.length === 2) {
                                      handStore.setHeroCard(0, parsed.hc[0]);
                                      handStore.setHeroCard(1, parsed.hc[1]);
                                    }
                                    if (parsed.n) {
                                      handStore.setHandNote(parsed.n);
                                    }
                                    handStore.setShorthandDraft(parsed.line);
                                    handStore.applyShorthandLine();
                                    void handStore.saveCurrentHand().then((saved) => {
                                      if (saved) {
                                        void store.openSavedHand(saved);
                                      }
                                    });
                                    setImportHandOpen(false);
                                    setImportHandDraft('');
                                    setHandCodeMsg(
                                      loc('Hand imported', 'Раздача импортирована', 'היד יובאה'),
                                    );
                                    window.setTimeout(() => setHandCodeMsg(null), 2600);
                                  }
                                } catch {
                                  setHandCodeMsg(
                                    loc('Invalid hand code', 'Неверный код раздачи', 'קוד יד לא תקין'),
                                  );
                                }
                              }}
                            >
                              {loc('Import', 'Импорт', 'ייבוא')}
                            </Button>
                          </div>
                        )}
                      </div>
                    </PanelSection>
                  );
                })()}
              </div>
            )}

            {inspectorTab === 'notes' && (
              <div className={styles.inspectorBody}>
                <PanelSection label={t('review.decision.thinkingHeading')}>
                  <div className={styles.thinkingStack}>
                    <div className={styles.chipGroup}>
                      {THINKING_REASONS.map((reasonId) => (
                        <ChipButton
                          key={reasonId}
                          selected={activeNote?.reasonChip === reasonId}
                          onToggle={() => {
                            void store.toggleThinkingReason(reasonId);
                          }}
                        >
                          {t(`recorder.thinking.${reasonId}`)}
                        </ChipButton>
                      ))}
                    </div>
                    <TextField
                      multiline
                      rows={2}
                      value={activeNote?.customText ?? ''}
                      onValueChange={(next) => {
                        void store.setThinkingCustomText(next);
                      }}
                      placeholder={t('recorder.thinking.notePlaceholder')}
                      ariaLabel={t('recorder.thinking.noteAria')}
                      ltrInput={false}
                    />
                  </div>
                </PanelSection>

                <PanelSection label={t('review.notes.handSummaryHeading')}>
                  <TextField
                    multiline
                    rows={2}
                    ltrInput={false}
                    value={record.payload.handNote ?? ''}
                    onValueChange={(next) => {
                      void store.setHandSummaryNote(next);
                    }}
                    placeholder={t('review.notes.handSummaryPlaceholder')}
                    ariaLabel={t('review.notes.handSummaryAria')}
                  />
                </PanelSection>

                <PanelSection label={loc('Hand tags', 'Теги раздачи', 'תגיות יד')}>
                  <div className={styles.chipGroup}>
                    {HAND_TAGS.map((tagId) => (
                      <ChipButton
                        key={tagId}
                        selected={record.tags.includes(tagId)}
                        onToggle={() => {
                          void store.toggleActiveHandTag(tagId);
                        }}
                      >
                        {t(`review.tags.${tagId}`)}
                      </ChipButton>
                    ))}
                  </div>
                </PanelSection>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <InlineEquityDrawer
        open={equityOverlayOpen}
        onToggle={() => setEquityOverlayOpen((prev) => !prev)}
        onClose={() => setEquityOverlayOpen(false)}
        heroCards={
          record.payload.heroCards.length === 2
            ? ([record.payload.heroCards[0]!, record.payload.heroCards[1]!] as const)
            : null
        }
        baseBoard={currentDecision?.boardAtDecision ?? []}
        revealedVillainCards={
          evalData.villainRevealedCards && evalData.villainRevealedCards.length === 2
            ? ([evalData.villainRevealedCards[0]!, evalData.villainRevealedCards[1]!] as const)
            : null
        }
        villainLabel={
          evalData.villainPositionLabel
            ? t('review.decision.villainRow', { position: evalData.villainPositionLabel })
            : undefined
        }
        defaultSource={evalData.villainRevealedCards ? 'showed' : 'standard'}
        priceFacts={
          currentDecision && currentDecision.facingBet && currentDecision.requiredEquityPct !== null
            ? {
                requiredPct: currentDecision.requiredEquityPct,
                callLabel: formatAmount(
                  currentDecision.callEconomics.callCommitmentMilliBb / 1000,
                  unit,
                ),
                potLabel: formatAmount(
                  currentDecision.callEconomics.actorContestablePotAfterCallMilliBb / 1000,
                  unit,
                ),
              }
            : null
        }
        onPinNote={(summaryLine) => {
          const existing = (activeNote?.customText ?? '').trim();
          const nextText = existing ? `${existing} | ${summaryLine}` : summaryLine;
          void store.setThinkingCustomText(nextText);
        }}
      />
    </section>
  );
}
