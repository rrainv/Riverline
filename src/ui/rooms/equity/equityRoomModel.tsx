import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  computeHeroOutsAnalysis,
  computeRangeAdvantage,
  type EquityPlayerEntry,
  type EquityStore,
} from '../../../domain/equity';
import { classifyBoardTexture } from '../../../domain/equity/boardTexture';
import {
  computePostflopRangeBreakdown,
  RANGE_BREAKDOWN_BUCKET_ORDER,
  type RangeBreakdownBucketId,
} from '../../../domain/equity/rangeBreakdown';
import { computeEquityHistogramVsRange } from '../../../domain/equity/rangeHistogram';
import {
  allVillainProfilesSignal,
} from '../../../domain/profiles/villainProfiles';
import {
  parsePlayerHandInput,
} from '../../../domain/shorthand';
import type { ExternalSolverSpotInput } from '../../../domain/solver';
import { CATEGORY_BY_RANK, getSharedEngineClient, type HandCategory } from '../../../engine-api';
import { formatNumber, formatPercent, t } from '../../../i18n';
import { type Tier } from '../../kit/chip/Chip';
import { readDurationMs } from '../../kit/state';
import {
  formatShorthandError,
} from './equityFormatters';

export const ALL_CATEGORIES: readonly HandCategory[] = [...CATEGORY_BY_RANK].reverse();
export const MATRIX_RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

export function matrixCellClass(r: number, c: number): string {
  const r1 = MATRIX_RANKS[r]!;
  const r2 = MATRIX_RANKS[c]!;
  if (r === c) return `${r1}${r2}`;
  if (r < c) return `${r1}${r2}s`;
  return `${r2}${r1}o`;
}

export function kindBadgeLabel(entry: EquityPlayerEntry): string {
  if (entry.inputKind === 'exact') return t('equity.row.kindCards');
  if (entry.inputKind === 'range') return t('equity.row.kindRange');
  return t('equity.row.kindAny');
}

export interface EquityRoomProps {
  store: EquityStore;
  readonly onDrillMatchup?: () => void;
  readonly onSolveSpot?: (input: ExternalSolverSpotInput) => void;
  readonly returnLabel?: string;
  readonly onReturnToOrigin?: () => void;
}

export function useEquityRoom({
  store,
  onDrillMatchup,
  onSolveSpot,
  returnLabel,
  onReturnToOrigin,
}: EquityRoomProps) {
  const activeTab = store.activeSideTabSignal.value;
  const board = store.boardSignal.value;
  const effBoard = store.effectiveBoardSignal.value;
  const players = store.playersSignal.value;
  const equitySnap = store.equitySnapshotSignal.value;
  const density = store.densitySignal.value;
  const draftInput = store.draftInputSignal.value;
  const draftPreview = store.draftPreviewSignal.value;
  const submitError = store.submitAttemptedErrorSignal.value;
  const refined = store.refinedSamplesSignal.value;
  const deadCards = new Set(store.deadCardsSignal.value);

  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'runouts' | 'price_ev' | 'outs' | 'odds'>('runouts');
  const [playerCardPicker, setPlayerCardPicker] = useState<{
    playerId: string;
    slotIndex: 0 | 1;
    anchor: HTMLButtonElement | null;
  } | null>(null);
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editPlayerText, setEditPlayerText] = useState<string>('');
  const [newProfileName, setNewProfileName] = useState<string>('');
  const villainProfiles = allVillainProfilesSignal.value;
  const slotButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [expandedRows, setExpandedRows] = useState<ReadonlySet<string>>(() => new Set());
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [randomMenuOpen, setRandomMenuOpen] = useState(false);
  const randomBtnRef = useRef<HTMLButtonElement | null>(null);
  const [impliedExtraBb, setImpliedExtraBb] = useState(0);
  const [foldEquityPct, setFoldEquityPct] = useState(0);
  const [deadCardPickerOpen, setDeadCardPickerOpen] = useState(false);
  const deadCardBtnRef = useRef<HTMLButtonElement | null>(null);
  const customDeadCards = store.customDeadCardsSignal.value;
  const handProjection = store.handProjectionSignal.value;
  const runoutSnap = store.runoutSnapshotSignal.value;
  const [matrixWeightBrush, setMatrixWeightBrush] = useState<1 | 0.75 | 0.5 | 0.25>(1);
  const saveTimerRef = useRef<number | null>(null);
  const potBeforeBetBb = store.potBeforeBetBbSignal.value;
  const betToCallBb = store.betToCallBbSignal.value;
  const remainingStackBb = store.remainingStackBbSignal.value;
  const keepHero = store.randomKeepHeroSignal.value;
  const keepVillains = store.randomKeepVillainsSignal.value;
  const keepBoard = store.randomKeepBoardSignal.value;
  const setPotBeforeBetBb = (next: number) => {
    store.potBeforeBetBbSignal.value = next;
  };
  const setBetToCallBb = (next: number) => {
    store.betToCallBbSignal.value = next;
  };
  const setRemainingStackBb = (next: number) => {
    store.remainingStackBbSignal.value = next;
  };

  useEffect(() => {
    void store.refreshSavedMatchups();
  }, [store]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (equitySnap.status === 'ready' && Object.keys(equitySnap.players).length > 0) return;
    if ([0, 3, 4, 5].includes(effBoard.length) && players.length >= 2 && equitySnap.status === 'idle') {
      void store.recompute();
    }
  }, [store, effBoard.length, players.length, equitySnap.status, equitySnap.players]);

  const toggleExpandedRow = (id: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Determine the single header method badge
  const canEvaluate = [0, 3, 4, 5].includes(effBoard.length);
  let methodTier: Tier = 'unavailable';
  let methodDetail = t('equity.method.incompleteBoard');
  if (canEvaluate && equitySnap.status === 'calculating') {
    methodTier = 'estimated';
    methodDetail = t('equity.method.estimating');
  } else if (canEvaluate && equitySnap.status === 'ready') {
    if (equitySnap.method === 'exact') {
      methodTier = 'exact';
      methodDetail = t('equity.method.exact', { count: formatNumber(equitySnap.trials) });
    } else {
      methodTier = 'estimated';
      methodDetail = t('equity.method.estimated', {
        margin: `${formatPercent(equitySnap.maxMargin95Pct / 100, 1)}`,
        count: formatNumber(equitySnap.trials),
      });
    }
  }

  const heroPlayer = players[0];
  const heroComputed = heroPlayer ? equitySnap.players[heroPlayer.id] : undefined;
  const heroEquityPct = heroComputed?.equityPct ?? 0;

  const engineClient = getSharedEngineClient();
  const effectiveCallBb = Math.min(betToCallBb, remainingStackBb);
  const callFactsRes = engineClient.sync.duelCallFacts(
    potBeforeBetBb,
    effectiveCallBb,
    remainingStackBb,
  );
  const callFacts = callFactsRes.ok ? callFactsRes.data : null;
  const mdfRes = callFacts
    ? engineClient.sync.minimumDefenseFrequency({
        opponentCount: 1,
        callAmountBb: effectiveCallBb,
        actorContestablePotAfterCallBb: potBeforeBetBb + effectiveCallBb,
        effectiveStackBb: remainingStackBb,
      })
    : null;
  const mdfPct = mdfRes && mdfRes.ok && mdfRes.data !== null ? mdfRes.data * 100 : null;
  const priceComparisonRes =
    equitySnap.status === 'ready' && heroComputed && callFacts
      ? engineClient.sync.compareCallEquityToRequired({
          heroEquityFraction: heroEquityPct / 100,
          requiredEquityFraction: callFacts.callerPotOddsPercent / 100,
          isExact: equitySnap.method === 'exact',
          isCallAction: true,
        })
      : null;
  const priceComparison = priceComparisonRes && priceComparisonRes.ok ? priceComparisonRes.data : null;

  const rangeVillain = players.find((p, idx) => idx > 0 && p.inputKind === 'range' && p.weightedRange);
  const unconditionedVillainParsed = rangeVillain
    ? parsePlayerHandInput(rangeVillain.rawInput, {
        deadCards: [...effBoard],
        engine: engineClient,
      })
    : null;
  const unconditionedVillainRange =
    unconditionedVillainParsed && unconditionedVillainParsed.ok && unconditionedVillainParsed.kind === 'range'
      ? unconditionedVillainParsed.weightedRange
      : rangeVillain?.weightedRange;

  const blockerAnalysisRes =
    heroPlayer &&
    heroPlayer.inputKind === 'exact' &&
    heroPlayer.cards &&
    rangeVillain &&
    unconditionedVillainRange
      ? engineClient.sync.analyzeRange({
          heroCards: [...heroPlayer.cards],
          board: [...effBoard],
          deadCards: [...customDeadCards],
          ranges: {
            villain: {
              role: 'opponent',
              subjectId: rangeVillain.id,
              label: rangeVillain.label,
              range: unconditionedVillainRange,
            },
          },
        })
      : null;
  const blockerFacts =
    blockerAnalysisRes && blockerAnalysisRes.ok
      ? blockerAnalysisRes.data.ranges['villain']?.blockers ?? null
      : null;

  const boardTextureTags = useMemo(() => classifyBoardTexture(effBoard), [effBoard]);

  const outsAnalysis = useMemo(() => {
    if (!heroPlayer || heroPlayer.inputKind !== 'exact' || !heroPlayer.cards) return null;
    return computeHeroOutsAnalysis({
      projection: handProjection,
      heroId: heroPlayer.id,
      heroCards: heroPlayer.cards,
      board: effBoard,
      customDeadCards,
      villainRange: unconditionedVillainRange ?? null,
    });
  }, [handProjection, heroPlayer, effBoard, customDeadCards, unconditionedVillainRange]);

  const topBottomRunouts = useMemo(() => {
    if (runoutSnap.status !== 'ready' || !runoutSnap.result || runoutSnap.result.rows.length < 4) {
      return null;
    }
    const sorted = [...runoutSnap.result.rows]
      .filter((r) => r.equity !== null)
      .sort((a, b) => (b.equity ?? 0) - (a.equity ?? 0));
    if (sorted.length < 4) return null;
    return {
      best: sorted.slice(0, 3),
      worst: sorted.slice(-3).reverse(),
    };
  }, [runoutSnap]);

  const rangeAdvantage = useMemo(() => {
    if (
      effBoard.length < 3 ||
      heroPlayer?.inputKind !== 'range' ||
      !heroPlayer.weightedRange ||
      !rangeVillain?.weightedRange
    ) {
      return null;
    }
    const heroBd = computePostflopRangeBreakdown(heroPlayer.weightedRange, effBoard);
    const villainBd = computePostflopRangeBreakdown(rangeVillain.weightedRange, effBoard);
    if (!heroBd || !villainBd) return null;
    const villainComputed =
      equitySnap.status === 'ready'
        ? equitySnap.players[rangeVillain.id] ?? null
        : null;
    const hEq = equitySnap.status === 'ready' && heroComputed ? heroEquityPct : null;
    const vEq = villainComputed ? villainComputed.equityPct : null;
    return computeRangeAdvantage(heroBd, villainBd, hEq, vEq);
  }, [
    effBoard,
    heroPlayer,
    rangeVillain,
    equitySnap,
    heroComputed,
    heroEquityPct,
  ]);

  const breakdownTarget = rangeVillain ?? players.find((p) => p.inputKind === 'range' && p.weightedRange);
  const rangeFilterBucketsMap = store.rangeFilterBucketsSignal.value;
  const rangeBucketWeightsMap = store.rangeBucketWeightsSignal.value;
  const activeBucketWeights = useMemo<Readonly<Partial<Record<RangeBreakdownBucketId, number>>>>(() => {
    if (!breakdownTarget) return {};
    const weights = rangeBucketWeightsMap[breakdownTarget.id];
    if (weights && Object.keys(weights).length > 0) return weights;
    const saved = rangeFilterBucketsMap[breakdownTarget.id];
    if (!saved || saved.length === 0) return {};
    const out: Partial<Record<RangeBreakdownBucketId, number>> = {};
    for (const id of RANGE_BREAKDOWN_BUCKET_ORDER) {
      if (!saved.includes(id)) out[id] = 0;
    }
    return out;
  }, [breakdownTarget, rangeBucketWeightsMap, rangeFilterBucketsMap]);

  const rangeBreakdown = useMemo(() => {
    if (effBoard.length < 3 || !breakdownTarget?.weightedRange) return null;
    return computePostflopRangeBreakdown(
      breakdownTarget.weightedRange,
      effBoard,
      store.deadCardsSignal.value,
    );
  }, [breakdownTarget, effBoard, store.deadCardsSignal.value]);

  const equityHistogram = useMemo(() => {
    if (
      !heroPlayer ||
      heroPlayer.inputKind !== 'exact' ||
      !heroPlayer.cards ||
      !rangeVillain ||
      !unconditionedVillainRange ||
      effBoard.length < 3
    ) {
      return null;
    }
    const villainCombos = unconditionedVillainRange.entries
      .filter((e) => e.state === 'known' && e.weight > 0)
      .map((e) => {
        if (e.comboId.startsWith('holdem-combo/v1:')) {
          const parts = e.comboId.slice('holdem-combo/v1:'.length).split(':');
          if (parts.length === 2 && parts[0] && parts[1]) {
            return [parts[0], parts[1]] as const;
          }
        }
        if (e.comboId.length === 4) {
          return [e.comboId.slice(0, 2), e.comboId.slice(2, 4)] as const;
        }
        return null;
      })
      .filter((c): c is readonly [string, string] => c !== null);
    return computeEquityHistogramVsRange({
      heroCards: heroPlayer.cards,
      villainCombos,
      board: effBoard,
    });
  }, [heroPlayer, rangeVillain, unconditionedVillainRange, effBoard]);

  const nonZeroRiverCategories = heroComputed
    ? ALL_CATEGORIES.map((category) => ({
        category,
        share: heroComputed.riverCategoryShares[category] ?? 0,
      }))
        .filter((item) => item.share > 0.0005)
        .sort((a, b) => b.share - a.share)
    : [];

  let addErrorNode = undefined;
  if (submitError) {
    addErrorNode = formatShorthandError(
      submitError as Parameters<typeof formatShorthandError>[0],
      !draftPreview.ok ? draftPreview.detail : undefined,
    );
  } else if (draftInput.trim().length > 0 && !draftPreview.ok && draftPreview.errorCode !== 'incomplete_hand') {
    addErrorNode = formatShorthandError(draftPreview.errorCode, draftPreview.detail);
  }

  const handleSave = async () => {
    const saved = await store.saveCurrentMatchup();
    if (saved) {
      setSavedConfirmed(true);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      const noticeMs = readDurationMs('--dur-notice');
      if (noticeMs > 0) {
        saveTimerRef.current = window.setTimeout(() => setSavedConfirmed(false), noticeMs);
      }
    }
  };


  return {
    activeTab,
    board,
    effBoard,
    players,
    equitySnap,
    density,
    draftInput,
    draftPreview,
    submitError,
    refined,
    deadCards,
    villainProfiles,
    slotButtonRefs,
    randomBtnRef,
    deadCardBtnRef,
    customDeadCards,
    handProjection,
    runoutSnap,
    saveTimerRef,
    potBeforeBetBb,
    betToCallBb,
    remainingStackBb,
    keepHero,
    keepVillains,
    keepBoard,
    setPotBeforeBetBb,
    setBetToCallBb,
    setRemainingStackBb,
    toggleExpandedRow,
    canEvaluate,
    methodTier,
    methodDetail,
    heroPlayer,
    heroComputed,
    heroEquityPct,
    engineClient,
    effectiveCallBb,
    callFactsRes,
    callFacts,
    mdfRes,
    mdfPct,
    priceComparisonRes,
    priceComparison,
    rangeVillain,
    unconditionedVillainParsed,
    unconditionedVillainRange,
    blockerAnalysisRes,
    blockerFacts,
    boardTextureTags,
    outsAnalysis,
    topBottomRunouts,
    rangeAdvantage,
    breakdownTarget,
    rangeFilterBucketsMap,
    rangeBucketWeightsMap,
    activeBucketWeights,
    rangeBreakdown,
    equityHistogram,
    nonZeroRiverCategories,
    addErrorNode,
    handleSave,
    pickerSlot,
    setPickerSlot,
    presetsOpen,
    setPresetsOpen,
    inspectorTab,
    setInspectorTab,
    playerCardPicker,
    setPlayerCardPicker,
    editingPlayerId,
    setEditingPlayerId,
    editPlayerText,
    setEditPlayerText,
    newProfileName,
    setNewProfileName,
    expandedRows,
    setExpandedRows,
    savedConfirmed,
    setSavedConfirmed,
    randomMenuOpen,
    setRandomMenuOpen,
    impliedExtraBb,
    setImpliedExtraBb,
    foldEquityPct,
    setFoldEquityPct,
    deadCardPickerOpen,
    setDeadCardPickerOpen,
    matrixWeightBrush,
    setMatrixWeightBrush,
    store,
    onDrillMatchup,
    onSolveSpot,
    returnLabel,
    onReturnToOrigin,
  };
}

export type EquityRoomModel = ReturnType<typeof useEquityRoom>;
