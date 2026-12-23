import {
  judgementLine,
  REPLAY_FRAME_OPERATIONS,
  type HandCategory,
} from '../../../engine-api';
import {
  appearanceSignal,
  langSignal,
} from '../../../domain/appearance';
import { allVillainProfilesSignal } from '../../../domain/profiles/villainProfiles';
import type {
  CounterfactualRangeId,
  ReplayFrameMeta,
} from '../../../domain/review';
import {
  preflopJudgementForDecision,
  preflopVerdictForDecision,
} from '../../../domain/review/preflopBaseline';
import { mixFromPreflop, mixFromStreet } from '../../../domain/review/explanationFacts';
import { cancelStreetBaseline, computeStreetBaseline, knownStreetBaseline, type StreetBaselineState } from '../../../domain/review/streetBaseline';
import { unwrap } from '../../../domain/review/reviewHelpers';
import { assumedRangeFromPlay, assumedRangeText, solverSpotForStreet, type AssumedRangeId } from '../../../domain/review/assumedRange';
import { buildMultiwaySpot, isMultiwayDecision } from '../../../domain/review/multiwayBaseline';
import { formatLocaleFixed, formatNumber, formatPercent, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { type TierBadgeProps } from '../../kit/chip/Chip';
import { type SegmentOption } from '../../kit/choice/Choice';
import {
  type TableCardSpec,
  type TableSeat,
} from '../../kit/felt-table/FeltTable';
import {
  type HistoryStreetGroup,
} from '../../kit/history-rail/HistoryRail';
import { type LampMood } from '../../kit/lamp/Lamp';
import { formatCardGlyph, formatCategoryLabel } from '../equity/equityFormatters';
import { formatAmount, formatStreetName, formatActionWord } from './reviewFormatters';
import { ReviewMotionSnapshot, SEAT_EMBLEMS, STREET_ORDER, formatCounterfactualLabel } from './reviewRoomFormat';

import { type ReviewRoomState } from './useReviewRoom';

/** Everything on screen for the open hand, worked out from the replay. Calls no hooks. */
/** Longer range texts are described instead of printed. */
const LONGEST_RANGE_LABEL = 44;

export function deriveReviewedHand(model: ReviewRoomState) {
  const { store, onSolveSpot, record, snap, frameIndex, frameMeta, pokerState, currentDecision, counterfactualMode, evalData, luck, flopBaselineRun, activeNote, motionRef, allowCardMotion, isGentleVoice, askBeforeVerdict, unit, selectedPresetProfileId, revealHindsightCards, flopBaseline, setFlopBaseline, typesByHand, retryEnabled, retryChoiceByKey, opponentEye } = model;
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
      onPhase: (phase) => {
        if (flopBaselineRun.current === run) setFlopBaseline({ key, state: { status: 'loading', phase } });
      },
    }).then((state) => {
      if (flopBaselineRun.current === run) setFlopBaseline({ key, state });
    });
  };
  // Several players: the two-player solvers do not apply, so the options are priced against player types.
  const decisionState = currentDecision
    ? unwrap(store.engine.sync.projectReplayState(snap.replaySource, currentDecision.preActionFrameIndex), 'projectReplayState')
    : null;
  const multiwaySpot =
    currentDecision &&
    decisionState &&
    isMultiwayDecision(decisionState, record.payload.recordedActions, record.payload.heroPlayerId)
      ? buildMultiwaySpot(record.payload, currentDecision.actionMeta.seq, decisionState, typesByHand[record.objectId])
      : null;
  // A limped pot the sampler does not price keeps only the preflop baseline.
  const showMultiway = Boolean(multiwaySpot && (currentDecision?.street !== 'preflop' || multiwaySpot.status === 'ready'));
  // One set of assumptions on screen: the player types replace the assumed-range panel. Shown cards keep
  // that panel, because it also carries the hindsight view.
  const typesReplaceRange =
    showMultiway && multiwaySpot?.status === 'ready' && currentDecision?.street !== 'preflop' && !evalData.villainRevealedCards;
  const cancelStreetBaselineRun = () => {
    flopBaselineRun.current += 1;
    cancelStreetBaseline();
    setFlopBaseline(null);
  };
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
  // Already judged, for example by "Find hands worth a look": you have been told the answer,
  // so it shows at once. Trying the spot again still hides it.
  const judgedEarlier =
    currentDecision && !retryMasked
      ? knownStreetBaseline(record.payload, currentDecision.actionMeta.seq)
      : null;
  const flopBaselineState: StreetBaselineState =
    flopBaseline && flopBaseline.key === decisionKey ? flopBaseline.state : (judgedEarlier ?? { status: 'idle' });
  // "Why this action?" reads the baseline already on screen; it computes nothing of its own.
  const preflopMix = preflopVerdict ? mixFromPreflop(preflopVerdict) : null;
  const judgement =
    currentDecision && currentDecision.street === 'preflop'
      ? preflopJudgementForDecision(record.payload, currentDecision.actionMeta.seq)
      : null;
  // An easy decision has no line or seat to add.
  const insight =
    judgement && !judgement.kind.startsWith('obvious')
      ? {
          handClass: judgement.handClass,
          line: judgement.line,
          opensFrom: judgement.opensFrom,
        }
      : undefined;
  const explained = preflopMix
    ? { mix: { ...preflopMix, insight } }
    : mixFromStreet(flopBaselineState);

  // An easy decision, played the baseline's way, needs no teacher at all.
  const teacherQuiet = judgement?.kind === 'obvious_followed' && !retryMasked && !verdictGated;
  const easyMissed =
    judgement?.kind === 'obvious_not_followed' && !retryMasked && !verdictGated
      ? judgementLine(judgement, langSignal.value)
      : null;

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
        });
    coachMood = isGentleVoice ? 'curious' : 'stern';
  } else if (evalData.tier === 'estimated' && evalData.detailKey === 'showdown_sampled') {
    coachText = t('review.decision.sampledKnownBody', {
      had: heroHadPctText,
      cards: maskedVillainCardsText,
      trials: formatNumber(evalData.trials ?? 0),
    });
    coachMood = 'speaking';
  } else if (evalData.tier === 'estimated') {
    coachText = t(
      evalData.requiredEquityPct === null
        ? 'review.decision.counterfactualBody'
        : 'review.decision.counterfactualPrice',
      { range: rangeLabelText, had: heroHadPctText, needed: neededPctText },
    );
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
    } else if (evalData.heroEquityPct >= evalData.requiredEquityPct) {
      coachText = t('review.decision.goodCallBody', {
        needed: neededPctText,
        had: heroHadPctText,
      });
      coachMood =
        evalData.heroEquityPct >= evalData.requiredEquityPct + 15 ? 'celebrating' : 'approving';
    } else {
      // Below the price but no chips called (a fold, or a raise): state the price, praise nothing.
      coachText = t('review.decision.belowPriceBody', {
        needed: neededPctText,
        had: heroHadPctText,
      });
      coachMood = 'speaking';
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

  const solverSpot = onSolveSpot
    ? solverSpotForStreet(
        record.payload,
        snap.frames,
        (i) => unwrap(store.engine.sync.projectReplayState(snap.replaySource, i), 'projectReplayState'),
        frameMeta.street,
        allVillainProfilesSignal.value.find((p) => p.id === selectedPresetProfileId)?.rangeText,
      )
    : null;
  const canSolveCurrentStreet = solverSpot !== null;

  const handleSolveCurrentStreet = () => {
    if (!onSolveSpot || !solverSpot) return;
    const { board, potBb, effectiveStackBb } = solverSpot.facts;
    onSolveSpot({
      sourceRoomLabel: t('rooms.review.nav'),
      board,
      oopRangeText: solverSpot.oopRangeText,
      ipRangeText: solverSpot.ipRangeText,
      potBb,
      effectiveStackBb,
      summaryLine: `${formatStreetName(frameMeta.street)} ${board.join(' ')} · ${formatAmount(potBb, unit)} · ${formatAmount(effectiveStackBb, unit)} · ${record.payload.heroCards.join('')}`,
    });
  };

  // Who the bars are about, and the range they are given.
  const primaryVillain = record.payload.pokerState.players.find(
    (p) => p.position === evalData.villainPositionLabel && p.playerId !== record.payload.heroPlayerId,
  );
  const decisionSeq = currentDecision?.actionMeta.seq ?? Infinity;
  const rangeTextFor = (id: AssumedRangeId) =>
    primaryVillain
      ? assumedRangeFromPlay(
          id,
          record.payload,
          { playerId: primaryVillain.playerId, positionLabel: primaryVillain.position },
          decisionSeq,
        )
      : assumedRangeText(id);
  const canonicalRange = evalData.villainRangeSpec?.canonical;
  // A mixed range runs to a hundred terms: the thumbnail shows it, the words say where it comes from.
  const villainRangeLabel =
    canonicalRange && canonicalRange.length > LONGEST_RANGE_LABEL
      ? loc('From their preflop play', 'По их игре до флопа', 'לפי המשחק שלהם לפני הפלופ')
      : canonicalRange;
  const villainBetSince =
    Boolean(canonicalRange) &&
    record.payload.recordedActions.some(
      (a) =>
        a.street !== 'preflop' &&
        a.seq < decisionSeq &&
        a.playerId === primaryVillain?.playerId &&
        (a.type === 'bet' || a.type === 'raise' || a.type === 'all_in'),
    );

  return {
    ...model,
    historyGroups,
    winningCardSet,
    lastActionFrameByPlayer,
    curFoldedIds,
    curRevealedIds,
    curContributingSeats,
    curActiveSeats,
    isSettledNow,
    curMotionSnapshot,
    curMotionSig,
    activeMotion,
    feltSeats,
    feltBoard,
    showdownResultText,
    currentStreetSummary,
    currentPotText,
    decisionTier,
    counterfactualOptions,
    rangeLabelText,
    heroHadPctText,
    neededPctText,
    heroHadPlainText,
    neededPlainText,
    decisionKey,
    preflopVerdict,
    runStreetBaseline,
    decisionState,
    multiwaySpot,
    showMultiway,
    typesReplaceRange,
    cancelStreetBaselineRun,
    flopBaselineState,
    retryChoice,
    retryMasked,
    preflopMix,
    judgement,
    insight,
    explained,
    hasThinkingNote,
    verdictGated,
    teacherQuiet,
    easyMissed,
    canShowVillainExactCards,
    visibleVillainCards,
    maskedVillainCardsText,
    coachHeading,
    coachText,
    coachMood,
    teacherDepth,
    luckTier,
    decisiveDecision,
    priorInvestedBb,
    decompScaleMax,
    notesCount,
    streetTimelineNodes,
    maxTimelinePotMilliBb,
    availableTimelineNodes,
    inflectionNode,
    inflectionStreet,
    canSolveCurrentStreet,
    rangeTextFor,
    villainRangeLabel,
    villainBetSince,
    handleSolveCurrentStreet,
  };
}

export type ReviewedHand = ReturnType<typeof deriveReviewedHand>;
