import { useEffect, useRef, useState } from 'preact/hooks';
import {
  askBeforeVerdictSignal,
  minimalCardsSignal,
  motionSignal,
  shortcutsSignal,
  teacherVoiceSignal,
} from '../../../domain/appearance';
import {
  type BatchAuditReport,
} from '../../../domain/review/batchAudit';
import { precomputeStreetBaseline, type StreetBaselineState } from '../../../domain/review/streetBaseline';
import { unwrap } from '../../../domain/review/reviewHelpers';
import { type OpponentType } from '../../../domain/review/multiwayBaseline';
import { ReviewMotionTracker, ReviewRoomProps } from './reviewRoomFormat';

export function useReviewRoom({ store, onOpenInEquity, onDrillDecision, onPlayAgain, onSolveSpot }: ReviewRoomProps) {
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
  const [batchAuditReport, setBatchAuditReport] = useState<BatchAuditReport | null>(null);
  const [selectedPresetProfileId, setSelectedPresetProfileId] = useState<string | null>(null);
  const [revealHindsightCards, setRevealHindsightCards] = useState(false);
  const [flopBaseline, setFlopBaseline] = useState<{ key: string; state: StreetBaselineState } | null>(null);
  // Player types chosen for the multiway estimate, per hand. Not saved.
  const [typesByHand, setTypesByHand] = useState<Record<string, Record<string, OpponentType>>>({});
  const flopBaselineRun = useRef(0);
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

  // Solve the open hand in the background, so checking a decision waits less or not at all.
  const solveAheadId = activeTab === 'review' && !snap.isStarterSample ? snap.record.objectId : null;
  useEffect(() => {
    if (!solveAheadId) return;
    const live = store.replaySnapshotSignal.value;
    return precomputeStreetBaseline({
      payload: live.record.payload,
      frames: live.frames,
      stateAtFrame: (i) => unwrap(store.engine.sync.projectReplayState(live.replaySource, i), 'projectReplayState'),
    }).stop;
  }, [solveAheadId, store]);

  const unit = record.payload.unitLabel;

  return {
    store,
    onOpenInEquity,
    onDrillDecision,
    onPlayAgain,
    onSolveSpot,
    activeTab,
    record,
    snap,
    frameIndex,
    frameMeta,
    pokerState,
    currentDecision,
    selectedDecisionIdx,
    counterfactualMode,
    evalData,
    luck,
    flopBaselineRun,
    activeNote,
    motionRef,
    allowCardMotion,
    shortcuts,
    isGentleVoice,
    askBeforeVerdict,
    unit,
    inspectorTab,
    setInspectorTab,
    batchAuditReport,
    setBatchAuditReport,
    selectedPresetProfileId,
    setSelectedPresetProfileId,
    revealHindsightCards,
    setRevealHindsightCards,
    flopBaseline,
    setFlopBaseline,
    typesByHand,
    setTypesByHand,
    historyExpanded,
    setHistoryExpanded,
    equityOverlayOpen,
    setEquityOverlayOpen,
    retryEnabled,
    setRetryEnabled,
    retryChoiceByKey,
    setRetryChoiceByKey,
    opponentEye,
    setOpponentEye,
  };
}

export type ReviewRoomState = ReturnType<typeof useReviewRoom>;
