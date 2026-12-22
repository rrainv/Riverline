import { useEffect, useRef, useState } from 'preact/hooks';
import type { HandCategory } from '../../../engine-api';
import {
  minimalCardsSignal,
  motionSignal,
  shortcutsSignal,
} from '../../../domain/appearance';
import {
  parseHandHistoryText,
} from '../../../domain/hand';
import { getSharedReviewStore } from '../../../domain/review';
import { navigateTo } from '../../../domain/shellState';
import { formatCompiledShorthandError } from '../../../domain/hand/shorthandCompiler';
import { validateActionShorthandToken } from '../../../domain/shorthand';
import type { SavedHandRecord } from '../../../domain/storage';
import { t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { type SegmentOption } from '../../kit/choice/Choice';
import { type TableCardSpec, type TableSeat } from '../../kit/felt-table/FeltTable';
import { type HeatGridRow } from '../../kit/heat-grid/HeatGrid';
import {
  type LadderSizeOption,
  type OptionTicketItem,
} from '../../kit/option-tickets/OptionTickets';
import { readDurationMs } from '../../kit/state';
import { formatCategoryLabel } from '../equity/equityFormatters';

import { buildLoggerCoach } from './handCoach';
import { useHandMotion } from './useHandMotion';

import { copyTextToClipboard, CardPickerTarget, HandRoomProps, RANKS_HIGH_TO_LOW, SCRIPT_STREETS, SEAT_EMBLEMS, STREET_BADGE_CODES, SUITS_LIST, ScriptStreet, formatActionWord, formatAmountWithUnit, formatCardGlyph, formatCompactActionCode, formatCostDetail, getStreetBoardSlice } from './handRoomFormat';
export function useHandRoom({ store, onReturnToNight, onOpenInEquity, onSolveSpot }: HandRoomProps) {
  const tablePreset = store.tablePresetSignal.value;
  const seatCount = store.seatCountSignal.value;
  const startingStackBb = store.startingStackBbSignal.value;
  const seatStackOverrides = store.seatStackOverridesBbSignal.value;
  const anteMode = store.anteModeSignal.value;
  const heroSeatIndex = store.heroSeatIndexSignal.value;
  const heroCards = store.heroCardsSignal.value;
  const unit = store.unitLabelSignal.value;
  const snap = store.handSnapshotSignal.value;
  const state = snap.pokerState;

  const inputMode = store.inputModeSignal.value;
  const selectedTicket = store.selectedTicketSignal.value;
  const selectedSizeId = store.selectedSizeIdSignal.value;
  const approximateSize = store.approximateSizeSignal.value;
  const pendingBoardCards = store.pendingBoardCardsSignal.value;
  const ladderOptions = store.ladderOptionsSignal.value;
  const canFoldRemaining = store.canFoldRemainingToHeroSignal.value;

  const shorthandTokens = store.shorthandTokensSignal.value;
  const shorthandDraft = store.shorthandDraftSignal.value;
  const shorthandError = store.shorthandErrorSignal.value;
  const activeNote = store.activeHeroNoteSignal.value;
  const linkedNightId = store.linkedNightSessionIdSignal.value;

  const [rulesOpen, setRulesOpen] = useState(false);
  const [rightDeckTab, setRightDeckTab] = useState<'record' | 'notes'>('record');
  const [pickerTarget, setPickerTarget] = useState<CardPickerTarget | null>(null);
  const heroCardRefs = useRef<Array<HTMLButtonElement | null>>([null, null]);
  const [revealStagedFirst, setRevealStagedFirst] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [quickShorthand, setQuickShorthand] = useState('');
  const [lastSavedRecord, setLastSavedRecord] = useState<SavedHandRecord | null>(null);
  const [equityOverlayOpen, setEquityOverlayOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [randomMenuOpen, setRandomMenuOpen] = useState(false);
  const randomBtnRef = useRef<HTMLButtonElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);


  const allowCardMotion = motionSignal.value !== 'reduced' && !minimalCardsSignal.value;
  const shortcuts = shortcutsSignal.value;

  const activeMotion = useHandMotion(state, heroCards, snap.recordedActions.length, allowCardMotion);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleSave = async () => {
    const saved = await store.saveCurrentHand();
    setLastSavedRecord(saved);
    setSavedNotice(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    const noticeMs = readDurationMs('--dur-notice');
    if (noticeMs > 0) {
      saveTimerRef.current = window.setTimeout(() => {
        setSavedNotice(false);
      }, noticeMs);
    }
  };

  // Header controls options
  const tablePresetOptions: SegmentOption<'six_max_100bb' | 'home_game_50bb'>[] = [
    { value: 'six_max_100bb', label: <PokerNotation>{t('recorder.preset.sixMax')}</PokerNotation> },
    { value: 'home_game_50bb', label: <span>{t('recorder.preset.homeGame')}</span> },
  ];

  const seatCountOptions: SegmentOption<'6' | '8'>[] = [
    { value: '6', label: t('recorder.seats.six') },
    { value: '8', label: t('recorder.seats.eight') },
  ];

  const positionOptions: SegmentOption<string>[] = snap.availablePositions.map((pos) => ({
    value: String(pos.seatIndex),
    label: <PokerNotation>{pos.position}</PokerNotation>,
  }));

  const modeOptions: SegmentOption<'tap' | 'shorthand'>[] = [
    { value: 'tap', label: t('recorder.mode.tap') },
    { value: 'shorthand', label: t('recorder.mode.shorthand') },
  ];

  // Latest action per player for table bubbles
  const lastActionByPlayer = new Map<string, (typeof snap.recordedActions)[number]>();
  for (const act of snap.recordedActions) {
    if (act.street === state.street) {
      lastActionByPlayer.set(act.playerId, act);
    }
  }

  const winningCardSet = new Set<string>();
  if (state.showdown.handRanksByPlayer) {
    for (const wId of state.terminal.winnerPlayerIds) {
      const rank = state.showdown.handRanksByPlayer[wId];
      if (rank) {
        for (const c of rank.bestFiveCards) winningCardSet.add(c);
      }
    }
  }

  const tableSeats: TableSeat[] = state.players.map((p, idx) => {
    const isHero = p.playerId === 'hero';
    const isWinner = state.terminal.isTerminal && state.terminal.winnerPlayerIds.includes(p.playerId);
    const lastAct = lastActionByPlayer.get(p.playerId);
    let actionBubble: string | undefined;
    if (p.folded) {
      actionBubble = t('recorder.turn.folded');
    } else if (lastAct) {
      const verb = formatActionWord(lastAct.type);
      if (lastAct.amountMilliBb !== undefined && lastAct.type !== 'fold' && lastAct.type !== 'check') {
        const prefix = lastAct.approximate ? '~' : '';
        actionBubble = `${verb} ${prefix}${formatAmountWithUnit(lastAct.amountMilliBb, unit)}`;
      } else {
        actionBubble = verb;
      }
    }

    let cards: TableCardSpec[] | undefined;
    if (!p.folded) {
      if (Array.isArray(p.holeCards)) {
        cards = p.holeCards.map((c, cIdx) => ({
          card: c,
          state: 'face' as const,
          winning: isWinner && winningCardSet.has(c),
          motion: !allowCardMotion
            ? 'none'
            : isHero && activeMotion.dealHeroIndices.has(cIdx)
              ? 'deal'
              : !isHero && activeMotion.revealedSeatIds.has(p.playerId)
                ? 'flip'
                : 'none',
        }));
      } else if (p.holeCards && typeof p.holeCards === 'object' && 'status' in p.holeCards && p.holeCards.status === 'hidden') {
        cards = [
          { state: 'back' as const },
          { state: 'back' as const },
        ];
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
      stack: formatAmountWithUnit(p.currentStackMilliBb, unit),
      emblem: isHero ? 'hero' : SEAT_EMBLEMS[idx % SEAT_EMBLEMS.length],
      isHero,
      isDealer: p.seat === state.buttonSeat,
      folded: p.folded,
      thinking: false,
      actionBubble,
      bet:
        state.phase === 'betting' && !state.terminal.isTerminal && p.streetContributionMilliBb > 0
          ? formatAmountWithUnit(p.streetContributionMilliBb, unit)
          : undefined,
      cards,
    };
  });

  const boardSpecs: TableCardSpec[] = state.board.map((c, idx) => ({
    card: c,
    state: 'face' as const,
    winning: state.terminal.isTerminal && winningCardSet.has(c),
    motion: allowCardMotion && idx >= activeMotion.dealBoardFrom ? 'deal' : 'none',
  }));

  const payoutTotalMilliBb = state.terminal.isTerminal
    ? Object.values(state.terminal.payoutsMilliBbByPlayer).reduce((sum, v) => sum + v, 0)
    : 0;
  const contribTotalMilliBb = state.players.reduce(
    (sum, p) => sum + p.totalPotContributionMilliBb,
    0,
  );
  const displayPotMilliBb =
    state.potMilliBb > 0
      ? state.potMilliBb
      : payoutTotalMilliBb > 0
        ? payoutTotalMilliBb
        : contribTotalMilliBb;

  const heroPlayer = state.players.find((p) => p.playerId === 'hero');
  const heroPositionLabel = heroPlayer?.position ?? 'BTN';
  const activeOpponents = state.players.filter((p) => p.playerId !== 'hero' && !p.folded);
  const heroStackMilliBb = heroPlayer?.currentStackMilliBb ?? startingStackBb * 1000;
  const maxOppStackMilliBb =
    activeOpponents.length > 0
      ? Math.max(...activeOpponents.map((p) => p.currentStackMilliBb))
      : heroStackMilliBb;
  const effectiveStackMilliBb = Math.min(heroStackMilliBb, maxOppStackMilliBb);
  const effectiveSpr =
    displayPotMilliBb > 0 && !state.terminal.isTerminal && state.street !== 'preflop'
      ? effectiveStackMilliBb / displayPotMilliBb
      : null;

  const currentStreetIndex = Math.max(
    0,
    SCRIPT_STREETS.indexOf(state.street as ScriptStreet),
  );
  const scriptByStreet = SCRIPT_STREETS.map((st, idx) => {
    const actions = snap.recordedActions.filter((a) => a.street === st);
    const boardCards = getStreetBoardSlice(st, state.board);
    const isCurrent = st === state.street && !state.terminal.isTerminal;
    const isReached =
      st === 'preflop' ||
      actions.length > 0 ||
      boardCards.length > 0 ||
      idx <= currentStreetIndex;
    const isCompleted =
      state.terminal.isTerminal
        ? isReached && (actions.length > 0 || boardCards.length > 0 || st === 'preflop')
        : idx < currentStreetIndex;
    return {
      street: st,
      badge: STREET_BADGE_CODES[st],
      actions,
      boardCards,
      isCurrent,
      isReached,
      isCompleted,
    };
  });
  const reachedScriptStreets = scriptByStreet.filter((s) => s.isReached);
  const upcomingScriptStreets = scriptByStreet.filter((s) => !s.isReached);

  const selectedNoteSeq = store.selectedNoteActionSeqSignal.value;
  const latestActionSeq =
    snap.recordedActions.length > 0
      ? snap.recordedActions[snap.recordedActions.length - 1]!.seq
      : null;

  // Build OptionTickets list
  const legal = snap.legalActions;
  const tickets: OptionTicketItem[] = [];
  if (legal && state.phase === 'betting') {
    if (legal.fold.available) {
      tickets.push({
        id: 'fold',
        shortcut: shortcuts.fold,
        label: t('recorder.tickets.fold'),
      });
    }
    if (legal.check.available) {
      tickets.push({
        id: 'check',
        shortcut: 'X',
        label: t('recorder.tickets.check'),
      });
    }
    if (legal.call.available) {
      tickets.push({
        id: 'call',
        shortcut: shortcuts.call,
        label: t('recorder.tickets.call'),
        amount: formatAmountWithUnit(legal.call.commitMilliBb, unit),
      });
    }
    if (legal.bet.available) {
      tickets.push({
        id: 'bet',
        shortcut: 'B',
        label: t('recorder.tickets.bet'),
      });
    }
    if (legal.raise.available) {
      tickets.push({
        id: 'raise',
        shortcut: shortcuts.raise,
        label: t('recorder.tickets.raise'),
      });
    }
    if (legal.allIn.available && legal.allIn.amountToMilliBb !== null) {
      tickets.push({
        id: 'all_in',
        shortcut: shortcuts.allIn,
        label: t('recorder.tickets.allIn'),
        amount: formatAmountWithUnit(legal.allIn.amountToMilliBb, unit),
      });
    }
  }

  const showLadder = selectedTicket === 'bet' || selectedTicket === 'raise';
  const kitSizes: LadderSizeOption[] | undefined = showLadder
    ? ladderOptions.map((opt) => ({
        id: opt.id,
        value: opt.value,
        unit,
        costDetail: formatCostDetail(opt),
        min: opt.min,
        max: opt.max,
        step: opt.step,
      }))
    : undefined;

  // Build HeatGrid for board picking when state.phase === 'chance'
  const deadSet = new Set(snap.deadCards);
  const boardHeatRows: HeatGridRow[] = SUITS_LIST.map((suit) => ({
    id: suit,
    cells: RANKS_HIGH_TO_LOW.map((rank) => {
      const code = `${rank}${suit}`;
      const struck = deadSet.has(code);
      const isPicked = pendingBoardCards.includes(code);
      const label = formatCardGlyph(code);
      return {
        id: code,
        label,
        ariaLabel: label,
        tone: isPicked ? ('okHigh' as const) : struck ? ('struck' as const) : ('neutral' as const),
        struck,
        disabled: struck,
      };
    }),
  }));

  const currentActor = state.actingPlayerId
    ? state.players.find((p) => p.playerId === state.actingPlayerId)
    : undefined;

  const neededBoardCount = state.pendingChance?.cardCount ?? 0;
  const chancePrompt =
    state.pendingChance?.type === 'deal_flop'
      ? t('recorder.board.dealFlop')
      : state.pendingChance?.type === 'deal_turn'
        ? t('recorder.board.dealTurn')
        : t('recorder.board.dealRiver');

  const isShowdownSolved = state.terminal.isTerminal && state.terminal.reason === 'showdown';
  const tierConfig = isShowdownSolved
    ? { tier: 'exact' as const, detail: t('recorder.tier.knownCards') }
    : { tier: 'exact' as const, detail: t('recorder.tier.priceOnly') };

  const semanticShorthandError =
    (shorthandError || store.shorthandErrorDetailSignal.value) &&
    shorthandTokens.every((tok) => validateActionShorthandToken(tok).valid)
      ? store.shorthandErrorDetailSignal.value
        ? formatCompiledShorthandError(store.shorthandErrorDetailSignal.value, t)
        : shorthandError
      : null;

  const winnerLabels = state.terminal.winnerPlayerIds
    .map((id) => {
      const pos = state.players.find((p) => p.playerId === id)?.position ?? id;
      const cat =
        state.terminal.reason === 'showdown'
          ? state.showdown.handRanksByPlayer?.[id]?.category
          : undefined;
      return cat ? `${pos} (${formatCategoryLabel(cat as HandCategory)})` : pos;
    })
    .join(', ');

  const canOpenInEquity =
    Boolean(onOpenInEquity) &&
    heroCards.length === 2 &&
    Boolean(heroCards[0] && heroCards[1]) &&
    [0, 3, 4, 5].includes(state.board.length);

  const canDirectSolve =
    Boolean(onSolveSpot) &&
    (state.board.length === 4 || state.board.length === 5) &&
    heroCards.length === 2;

  const blindLabel = store.blindPresetSignal.value;
  const anteShortLabel =
    anteMode === 'bb_ante_1'
      ? ' · BB Ante'
      : anteMode === 'per_player_0_2'
        ? ' · Ante 0.2'
        : '';
  const formatSummaryText = `${seatCount}-max · ${startingStackBb} ${unit} · ${blindLabel}${anteShortLabel}`;

  const buildHandScriptText = (): string => {
    const lines: string[] = [];
    lines.push(`Riverline Hand · ${formatSummaryText}`);
    const heroCardsText =
      heroCards[0] && heroCards[1] ? `${heroCards[0]} ${heroCards[1]}` : '--';
    lines.push(`Hero (${heroPositionLabel}): ${heroCardsText}`);
    for (const seg of reachedScriptStreets) {
      const boardSuffix = seg.boardCards.length > 0 ? ` [${seg.boardCards.join(' ')}]` : '';
      const actionsText =
        seg.actions.length > 0
          ? seg.actions
              .map((act) => `${act.positionLabel} ${formatCompactActionCode(act)}`)
              .join(', ')
          : '—';
      lines.push(`${seg.badge}${boardSuffix}: ${actionsText}`);
    }
    const potSummary = formatAmountWithUnit(displayPotMilliBb, unit);
    lines.push(
      state.terminal.isTerminal && winnerLabels
        ? `Pot: ${potSummary} · Winner: ${winnerLabels}`
        : `Pot: ${potSummary}`,
    );
    const trimmedHandNote = store.handNoteSignal.value.trim();
    if (trimmedHandNote) {
      lines.push(`Note: ${trimmedHandNote}`);
    }
    return lines.join('\n');
  };

  const handleCopyScript = async () => {
    await copyTextToClipboard(buildHandScriptText());
    setCopiedNotice(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    const noticeMs = readDurationMs('--dur-notice');
    if (noticeMs > 0) {
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedNotice(false);
      }, noticeMs);
    }
  };

  const handleSaveAndReview = async () => {
    const saved = await store.saveCurrentHand();
    setLastSavedRecord(saved);
    const reviewStore = getSharedReviewStore();
    reviewStore.openSavedHand(saved);
    reviewStore.setActiveSideTab('review');
    navigateTo('review');
  };

  const handleCheckGto = () => {
    if (canDirectSolve && onSolveSpot) {
      const potBb = Math.max(1, displayPotMilliBb / 1000);
      const stackBb = Math.max(1, effectiveStackMilliBb / 1000);
      const oopText = heroCards.join('');
      const ipText = 'QQ+, AKs, AQs, KQs, JTs';
      onSolveSpot({
        sourceRoomLabel: t('rooms.hand.nav'),
        board: [...state.board],
        oopRangeText: oopText,
        ipRangeText: ipText,
        potBb,
        effectiveStackBb: stackBb,
        summaryLine: `Board ${state.board.join(' ')} · Pot ${potBb} bb · Stack ${stackBb} bb · ${oopText} vs ${ipText}`,
      });
      return;
    }
    void handleSaveAndReview();
  };

  const handleQuickShorthandSubmit = () => {
    const raw = quickShorthand.trim();
    if (!raw) return;
    if (raw.includes('|')) {
      const parsed = parseHandHistoryText(raw);
      if (parsed.ok) {
        if (parsed.seatCount !== undefined) {
          store.setSeatCount(parsed.seatCount);
        }
        const latestState = store.handSnapshotSignal.value.pokerState;
        if (parsed.heroPositionLabel) {
          const targetPos = parsed.heroPositionLabel.toUpperCase();
          const matchSeat = latestState.players.find((p) => p.position.toUpperCase() === targetPos);
          if (matchSeat) store.setHeroSeatIndex(matchSeat.seat);
        }
        if (parsed.heroCards) {
          store.setHeroCard(0, parsed.heroCards[0]);
          store.setHeroCard(1, parsed.heroCards[1]);
        }
        store.setShorthandTokens([...parsed.tokens]);
        store.setShorthandDraft('');
        if (store.applyShorthandLine()) {
          setQuickShorthand('');
          return;
        }
      }
      store.setInputMode('shorthand');
      return;
    }
    store.setShorthandTokens(snap.recordedActions.length > 0 ? [...snap.shorthandTokens] : []);
    store.setShorthandDraft(raw);
    if (store.applyShorthandLine()) {
      setQuickShorthand('');
    } else {
      store.setInputMode('shorthand');
    }
  };

  const { loggerCoach, potText, sprText, actionCount } = buildLoggerCoach({ currentActor, displayPotMilliBb, effectiveSpr, effectiveStackMilliBb, heroPositionLabel, neededBoardCount, snap, state, unit, winnerLabels });

  const handleOpenInEquity = () => {
    if (!onOpenInEquity || !canOpenInEquity) return;
    const heroPos = heroPositionLabel;
    const revealedOpponents = state.players
      .filter(
        (p) =>
          p.playerId !== 'hero' &&
          !p.folded &&
          Array.isArray(p.holeCards) &&
          p.holeCards.length === 2,
      )
      .map((p) => ({
        label: p.position,
        rawInput: (p.holeCards as readonly string[]).join(''),
        isHero: false,
      }));

    onOpenInEquity({
      board: [...state.board],
      players: [
        { label: heroPos, rawInput: heroCards.join(''), isHero: true },
        ...(revealedOpponents.length > 0
          ? revealedOpponents
          : [{ label: 'Villain', rawInput: 'any', isHero: false }]),
      ],
    });
  };

  return {
    tablePreset,
    seatCount,
    startingStackBb,
    seatStackOverrides,
    anteMode,
    heroSeatIndex,
    heroCards,
    unit,
    snap,
    state,
    inputMode,
    selectedTicket,
    selectedSizeId,
    approximateSize,
    pendingBoardCards,
    ladderOptions,
    canFoldRemaining,
    shorthandTokens,
    shorthandDraft,
    shorthandError,
    activeNote,
    linkedNightId,
    heroCardRefs,
    randomBtnRef,
    saveTimerRef,
    copyTimerRef,
    allowCardMotion,
    shortcuts,
    activeMotion,
    handleSave,
    tablePresetOptions,
    seatCountOptions,
    positionOptions,
    modeOptions,
    lastActionByPlayer,
    winningCardSet,
    tableSeats,
    boardSpecs,
    payoutTotalMilliBb,
    contribTotalMilliBb,
    displayPotMilliBb,
    heroPlayer,
    heroPositionLabel,
    activeOpponents,
    heroStackMilliBb,
    maxOppStackMilliBb,
    effectiveStackMilliBb,
    effectiveSpr,
    currentStreetIndex,
    scriptByStreet,
    reachedScriptStreets,
    upcomingScriptStreets,
    selectedNoteSeq,
    latestActionSeq,
    legal,
    tickets,
    showLadder,
    kitSizes,
    deadSet,
    boardHeatRows,
    currentActor,
    neededBoardCount,
    chancePrompt,
    isShowdownSolved,
    tierConfig,
    semanticShorthandError,
    winnerLabels,
    canOpenInEquity,
    canDirectSolve,
    blindLabel,
    anteShortLabel,
    formatSummaryText,
    buildHandScriptText,
    handleCopyScript,
    handleSaveAndReview,
    handleCheckGto,
    handleQuickShorthandSubmit,
    loggerCoach,
    potText,
    sprText,
    actionCount,
    handleOpenInEquity,
    rulesOpen,
    setRulesOpen,
    rightDeckTab,
    setRightDeckTab,
    pickerTarget,
    setPickerTarget,
    revealStagedFirst,
    setRevealStagedFirst,
    savedNotice,
    setSavedNotice,
    copiedNotice,
    setCopiedNotice,
    quickShorthand,
    setQuickShorthand,
    lastSavedRecord,
    setLastSavedRecord,
    equityOverlayOpen,
    setEquityOverlayOpen,
    pasteOpen,
    setPasteOpen,
    pasteText,
    setPasteText,
    pasteError,
    setPasteError,
    batchStatus,
    setBatchStatus,
    keypadOpen,
    setKeypadOpen,
    randomMenuOpen,
    setRandomMenuOpen,
    store,
    onReturnToNight,
    onOpenInEquity,
    onSolveSpot,
  };
}

export type HandRoomModel = ReturnType<typeof useHandRoom>;
