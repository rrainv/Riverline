import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { emitTourEvent } from '../onboarding/onboardingPrefs';
import {
  getSharedEngineClient,
  HOLDEM_DECK,
  HOME_GAME_CURRENCY_PRESETS,
  minorToMajorNumber,
  type EngineClient,
  type HomeGameAccounting,
  type HomeGameLedgerHistoryItem,
  type HomeGameMorningSummary,
  type HomeGameParticipant,
  type HomeGameSettlement,
  type HomeGameSettleReadiness,
  type HomeGameTransaction,
} from '../../engine-api';
import {
  buildSavedHandPayloadFromCompiled,
  compileShorthandTokensToState,
  createInitialDealtHandState,
} from '../hand';
import {
  tokenizeActionShorthandLine,
  validateActionShorthandToken,
} from '../shorthand';
import {
  getDefaultStudyRepository,
  type NightSessionRecord,
  type SavedHandRecord,
  type StudyRepository,
} from '../storage';
import { loc, t } from '../../i18n';
import { buildNightPackJson, parseNightPackJson } from './nightPack';
import type {
  CreateNightInput,
  NightsHandSeatPosition,
  NightsHandStackBb,
  NightsPresetId,
  NightsSheetFocus,
  NightsShorthandPreview,
  NightsStore,
  NightsTabId,
} from './types';

import {
  buildPresetFixture,
  clampHeroSeat,
  defaultSeatCountForNight,
  defaultStackBbForNight,
} from './nightsHelpers';
import { nextId } from '../nextId';
export interface CreateNightsStoreOptions {
  readonly engine?: EngineClient;
  readonly repository?: StudyRepository;
  readonly initialPreset?: NightsPresetId;
}

export function createNightsStore(options: CreateNightsStoreOptions = {}): NightsStore {
  const engine = options.engine ?? getSharedEngineClient();
  const repository = options.repository ?? getDefaultStudyRepository();

  const sessionsSignal: Signal<readonly NightSessionRecord[]> = signal([]);
  const savedHandsByIdSignal: Signal<Readonly<Record<string, SavedHandRecord>>> = signal({});
  const activeNightIdSignal: Signal<string | null> = signal(null);
  const activeTabSignal: Signal<NightsTabId> = signal('ledger');
  const selectedPlayerIdSignal: Signal<string | null> = signal(null);
  const sheetFocusSignal: Signal<NightsSheetFocus> = signal(null);
  const rebuyDraftMajorSignal: Signal<number> = signal(100);
  const cashOutDraftTextSignal: Signal<string> = signal('0');
  const handShorthandInputSignal: Signal<string> = signal('');
  const handHeroCardsSignal: Signal<readonly [string, string]> = signal(['As', 'Kd']);
  const handSeatCountSignal: Signal<6 | 8> = signal(6);
  const handHeroSeatIndexSignal: Signal<number> = signal(0);
  const handStartingStackBbSignal: Signal<NightsHandStackBb> = signal(100);
  const handNoteDraftSignal: Signal<string> = signal('');
  const errorMessageSignal: Signal<string | null> = signal(null);
  const toastMessageSignal: Signal<string | null> = signal(null);
  const showArchivedSignal: Signal<boolean> = signal(false);
  const createModalOpenSignal: Signal<boolean> = signal(false);
  const isEphemeralPresetSignal: Signal<boolean> = signal(false);

  let handSeatCountTouched = false;
  let handStackBbTouched = false;
  let noteWriteChain: Promise<void> = Promise.resolve();
  let noteWriteSeq = 0;

  const activeNightSignal: ReadonlySignal<NightSessionRecord | null> = computed(() => {
    const list = sessionsSignal.value;
    const id = activeNightIdSignal.value;
    if (list.length === 0) return null;
    if (id) {
      const found = list.find((s) => s.session.sessionId === id);
      if (found) return found;
    }
    return list.find((s) => !s.session.archived) ?? list[0] ?? null;
  });

  const activeAccountingSignal: ReadonlySignal<HomeGameAccounting | null> = computed(() => {
    const night = activeNightSignal.value;
    if (!night) return null;
    const res = engine.sync.calculateHomeGameAccounting(night.session, night.transactions);
    return res.ok ? res.data : null;
  });

  const settleReadinessSignal: ReadonlySignal<HomeGameSettleReadiness | null> = computed(() => {
    const night = activeNightSignal.value;
    if (!night) return null;
    const res = engine.sync.validateHomeGameSessionReadyToSettle(
      night.session,
      night.transactions,
    );
    return res.ok ? res.data : null;
  });

  const settlementSignal: ReadonlySignal<HomeGameSettlement | null> = computed(() => {
    const night = activeNightSignal.value;
    const readiness = settleReadinessSignal.value;
    if (!night || !readiness) return null;
    if (!readiness.accounting.readyToSettle) return null;
    const res = engine.sync.calculateFewestTransfersSettlement(night.session, night.transactions);
    return res.ok ? res.data : null;
  });

  const ledgerHistorySignal: ReadonlySignal<readonly HomeGameLedgerHistoryItem[]> = computed(() => {
    const night = activeNightSignal.value;
    if (!night) return [];
    const res = engine.sync.createHomeGameLedgerHistory(night.session, night.transactions);
    return res.ok ? res.data : [];
  });

  const morningSummarySignal: ReadonlySignal<HomeGameMorningSummary | null> = computed(() => {
    const night = activeNightSignal.value;
    if (!night) return null;
    const res = engine.sync.buildHomeGameMorningSummary(night.session, night.transactions);
    return res.ok ? res.data : null;
  });

  const remainingOnTableMinorSignal: ReadonlySignal<number | null> = computed(() => {
    const acc = activeAccountingSignal.value;
    if (!acc) return null;
    return acc.totalInMinor - acc.totalOutMinor;
  });

  const shorthandPreviewSignal: ReadonlySignal<NightsShorthandPreview> = computed(() => {
    const raw = handShorthandInputSignal.value;
    const tokens = tokenizeActionShorthandLine(raw);
    if (tokens.length === 0) {
      return {
        tokens: [],
        valid: false,
        actionCount: 0,
        boardCardCount: 0,
        errorToken: null,
      };
    }

    const chipStates = tokens.map((tok) => ({
      text: tok,
      valid: validateActionShorthandToken(tok).valid,
    }));
    const firstBad = chipStates.find((c) => !c.valid);
    if (firstBad) {
      return {
        tokens: chipStates,
        valid: false,
        actionCount: 0,
        boardCardCount: 0,
        errorToken: firstBad.text,
      };
    }

    const seatCount = handSeatCountSignal.value;
    const startingStackBb = handStartingStackBbSignal.value;
    const heroSeatIndex = clampHeroSeat(handHeroSeatIndexSignal.value, seatCount);

    const baseState = createInitialDealtHandState(engine, {
      handId: 'preview-night-hand',
      seatCount,
      startingStackBb,
      heroSeatIndex,
      heroCards: handHeroCardsSignal.value,
    });
    const compiled = compileShorthandTokensToState(engine, baseState, tokens);
    if (!compiled.ok) {
      return {
        tokens: chipStates.map((c) =>
          c.text === compiled.failedToken ? { text: c.text, valid: false } : c,
        ),
        valid: false,
        actionCount: 0,
        boardCardCount: 0,
        errorToken: compiled.failedToken || compiled.message,
        errorMessage:
          compiled.message !== compiled.failedToken ? compiled.message : null,
        errorDetail: compiled,
      };
    }

    return {
      tokens: chipStates,
      valid: compiled.actionCount > 0,
      actionCount: compiled.actionCount,
      boardCardCount: compiled.boardCardCount,
      errorToken: null,
    };
  });

  const handSeatPositionsSignal: ReadonlySignal<readonly NightsHandSeatPosition[]> = computed(() => {
    const seatCount = handSeatCountSignal.value;
    const baseState = createInitialDealtHandState(engine, {
      handId: 'nights-seat-lookup',
      seatCount,
      startingStackBb: 100,
      heroSeatIndex: 0,
      heroCards: ['As', 'Kd'],
    });
    return baseState.players.map((p) => ({
      seatIndex: p.seat,
      position: p.position,
    }));
  });

  const recentPlayerNamesSignal: ReadonlySignal<readonly string[]> = computed(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const s of sessionsSignal.value) {
      for (const p of s.session.participants) {
        const key = p.displayName.trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          names.push(key);
        }
      }
    }
    return names;
  });

  function syncHandDefaults(resetTouched: boolean): void {
    if (resetTouched) {
      handSeatCountTouched = false;
      handStackBbTouched = false;
    }
    const night = activeNightSignal.value;
    if (!handSeatCountTouched) {
      const nextSeatCount = defaultSeatCountForNight(night);
      handSeatCountSignal.value = nextSeatCount;
      handHeroSeatIndexSignal.value = clampHeroSeat(handHeroSeatIndexSignal.value, nextSeatCount);
    }
    if (!handStackBbTouched) {
      handStartingStackBbSignal.value = defaultStackBbForNight(night);
    }
  }

  async function refreshFromRepository(preferredNightId?: string): Promise<void> {
    const prevActiveId = activeNightIdSignal.value;
    const [nights, hands] = await Promise.all([
      repository.listNightSessions({ includeArchived: true }),
      repository.listSavedHands({ includeArchived: true }),
    ]);
    const handMap: Record<string, SavedHandRecord> = {};
    for (const h of hands) {
      handMap[h.objectId] = h;
    }
    savedHandsByIdSignal.value = handMap;
    sessionsSignal.value = nights;
    isEphemeralPresetSignal.value = false;
    if (preferredNightId) {
      activeNightIdSignal.value = preferredNightId;
    } else if (
      !activeNightIdSignal.value ||
      !nights.some((n) => n.session.sessionId === activeNightIdSignal.value)
    ) {
      activeNightIdSignal.value =
        nights.find((n) => !n.session.archived)?.session.sessionId ??
        nights[0]?.session.sessionId ??
        null;
    }
    const switchedToDifferentNight =
      prevActiveId !== null && prevActiveId !== activeNightIdSignal.value;
    syncHandDefaults(switchedToDifferentNight);
  }

  let inFlightHydrate: Promise<void> | null = null;

  async function hydrate(): Promise<void> {
    if (isEphemeralPresetSignal.value) return;
    if (inFlightHydrate) return inFlightHydrate;
    inFlightHydrate = refreshFromRepository().finally(() => {
      inFlightHydrate = null;
    });
    return inFlightHydrate;
  }

  function selectNight(sessionId: string): void {
    const changed = activeNightIdSignal.value !== sessionId;
    activeNightIdSignal.value = sessionId;
    selectedPlayerIdSignal.value = null;
    errorMessageSignal.value = null;
    if (changed) {
      handHeroSeatIndexSignal.value = 0;
      handNoteDraftSignal.value = '';
      syncHandDefaults(true);
    }
  }

  function setActiveTab(tab: NightsTabId): void {
    activeTabSignal.value = tab;
    errorMessageSignal.value = null;
  }

  function setCreateModalOpen(open: boolean): void {
    createModalOpenSignal.value = open;
    if (open) emitTourEvent('nights.createOpened');
    errorMessageSignal.value = null;
  }

  function openPlayerSheet(playerId: string, focus: NightsSheetFocus = null): void {
    const night = activeNightSignal.value;
    const acc = activeAccountingSignal.value;
    if (!night || !acc) return;
    const currency = night.session.currency;
    const result = acc.participantResults.find((r) => r.playerId === playerId);
    if (!result) return;

    selectedPlayerIdSignal.value = playerId;
    sheetFocusSignal.value = focus;
    errorMessageSignal.value = null;

    const firstBuyIn = night.transactions.find(
      (tx) => tx.playerId === playerId && tx.type === 'buy_in',
    );
    const defaultRebuyMinor = firstBuyIn?.amountMinor ?? currency.defaultBuyInMinor;
    rebuyDraftMajorSignal.value = minorToMajorNumber(defaultRebuyMinor, currency.minorUnit);

    if (result.status === 'cashed_out') {
      const cashMajor = minorToMajorNumber(result.totalOutMinor, currency.minorUnit);
      cashOutDraftTextSignal.value = String(cashMajor);
    } else if (
      acc.pendingPlayerIds.length === 1 &&
      acc.pendingPlayerIds[0] === playerId &&
      acc.totalInMinor >= acc.totalOutMinor
    ) {
      const remMajor = minorToMajorNumber(
        acc.totalInMinor - acc.totalOutMinor,
        currency.minorUnit,
      );
      cashOutDraftTextSignal.value = String(remMajor);
    } else {
      cashOutDraftTextSignal.value = '0';
    }
  }

  function closePlayerSheet(): void {
    selectedPlayerIdSignal.value = null;
    sheetFocusSignal.value = null;
    errorMessageSignal.value = null;
  }

  function setRebuyDraftMajor(amountMajor: number): void {
    rebuyDraftMajorSignal.value = amountMajor;
  }

  function setCashOutDraftText(text: string): void {
    cashOutDraftTextSignal.value = text;
    errorMessageSignal.value = null;
  }

  function stepCashOutDraft(deltaMajor: number): void {
    const night = activeNightSignal.value;
    if (!night) return;
    const currency = night.session.currency;
    const parsed = engine.sync.parseHomeGameAmount(
      cashOutDraftTextSignal.value.trim() || '0',
      currency.minorUnit,
    );
    const currentMajor = parsed.ok ? minorToMajorNumber(parsed.data, currency.minorUnit) : 0;
    const nextMajor = Math.max(0, Math.round((currentMajor + deltaMajor) * 100) / 100);
    cashOutDraftTextSignal.value = String(nextMajor);
    errorMessageSignal.value = null;
  }

  function fillRemainingCashOut(): void {
    const night = activeNightSignal.value;
    const remMinor = remainingOnTableMinorSignal.value;
    if (!night || remMinor === null) return;
    const remMajor = minorToMajorNumber(Math.max(0, remMinor), night.session.currency.minorUnit);
    cashOutDraftTextSignal.value = String(remMajor);
    errorMessageSignal.value = null;
  }

  const MAX_NIGHT_MAJOR_AMOUNT = 1_000_000;

  function maxMinorForCurrency(minorUnit: 0 | 2): number {
    return MAX_NIGHT_MAJOR_AMOUNT * (minorUnit === 2 ? 100 : 1);
  }

  async function createNight(input: CreateNightInput): Promise<NightSessionRecord | null> {
    errorMessageSignal.value = null;
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle) {
      errorMessageSignal.value = t('nights.err.titleRequired');
      return null;
    }

    const currency = HOME_GAME_CURRENCY_PRESETS[input.unitPreset];
    const validPlayers = input.players
      .map((p) => ({
        displayName: p.displayName.trim(),
        initialBuyInInput: p.initialBuyInInput.trim(),
      }))
      .filter((p) => p.displayName.length > 0);

    if (validPlayers.length < 2) {
      errorMessageSignal.value = t('nights.err.twoPlayersRequired');
      return null;
    }

    const seenNames = new Set<string>();
    for (const p of validPlayers) {
      const key = p.displayName.toLowerCase();
      if (seenNames.has(key)) {
        errorMessageSignal.value = t('nights.err.duplicatePlayer', { name: p.displayName });
        return null;
      }
      seenNames.add(key);
    }

    const maxMinor = maxMinorForCurrency(currency.minorUnit);
    const parsedBuyIns: number[] = [];
    for (const p of validPlayers) {
      const rawAmt = p.initialBuyInInput || String(minorToMajorNumber(currency.defaultBuyInMinor, currency.minorUnit));
      const parsed = engine.sync.parseHomeGameAmount(rawAmt, currency.minorUnit);
      if (!parsed.ok || parsed.data < 0 || parsed.data > maxMinor) {
        errorMessageSignal.value = t('nights.err.amountInvalid');
        return null;
      }
      parsedBuyIns.push(parsed.data);
    }

    const participants: HomeGameParticipant[] = validPlayers.map((p, idx) => ({
      playerId: nextId('player'),
      displayName: p.displayName,
      seatNumber: idx + 1,
      status: 'active',
    }));

    const created = await repository.createNightSession({
      title: trimmedTitle,
      currency,
      participants,
    });

    for (let i = 0; i < participants.length; i += 1) {
      const amountMinor = parsedBuyIns[i]!;
      if (amountMinor > 0) {
        await repository.appendNightTransaction({
          sessionId: created.session.sessionId,
          playerId: participants[i]!.playerId,
          type: 'buy_in',
          amountMinor,
        });
      }
    }

    createModalOpenSignal.value = false;
    activeTabSignal.value = 'ledger';
    selectedPlayerIdSignal.value = null;
    handSeatCountTouched = false;
    handStackBbTouched = false;
    handHeroSeatIndexSignal.value = 0;
    handNoteDraftSignal.value = '';
    await refreshFromRepository(created.session.sessionId);
    return activeNightSignal.value;
  }

  async function addPlayer(displayName: string, initialBuyInInput?: string): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night) return false;
    if (night.session.status === 'completed') {
      errorMessageSignal.value = loc(
        'Reopen the night before adding players',
        'Откройте вечер заново, чтобы добавить игроков',
        'פתחו מחדש את הערב כדי להוסיף שחקנים',
      );
      return false;
    }
    const cleanName = displayName.trim();
    if (!cleanName) return false;
    if (
      night.session.participants.some(
        (p) => p.displayName.trim().toLowerCase() === cleanName.toLowerCase(),
      )
    ) {
      errorMessageSignal.value = t('nights.err.duplicatePlayer', { name: cleanName });
      return false;
    }
    const currency = night.session.currency;
    const maxMinor = maxMinorForCurrency(currency.minorUnit);

    let buyInMinor = 0;
    if (initialBuyInInput && initialBuyInInput.trim()) {
      const parsed = engine.sync.parseHomeGameAmount(initialBuyInInput.trim(), currency.minorUnit);
      if (!parsed.ok || parsed.data < 0 || parsed.data > maxMinor) {
        errorMessageSignal.value = t('nights.err.amountInvalid');
        return false;
      }
      buyInMinor = parsed.data;
    }

    const newPlayer: HomeGameParticipant = {
      playerId: nextId('player'),
      displayName: cleanName,
      seatNumber: night.session.participants.length + 1,
      status: 'active',
    };
    await repository.updateNightSession(night.session.sessionId, {
      participants: [...night.session.participants, newPlayer],
    });
    if (buyInMinor > 0) {
      await repository.appendNightTransaction({
        sessionId: night.session.sessionId,
        playerId: newPlayer.playerId,
        type: 'buy_in',
        amountMinor: buyInMinor,
      });
    }
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function addRebuy(
    playerId: string,
    amountMajor: number,
    txType: 'rebuy' | 'add_on' = 'rebuy',
  ): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night) return false;
    if (night.session.status === 'completed') {
      errorMessageSignal.value = loc(
        'Reopen the night before adding a rebuy',
        'Откройте вечер заново, чтобы добавить ребай',
        'פתחו מחדש את הערב כדי להוסיף ריבאי',
      );
      return false;
    }
    const maxMinor = maxMinorForCurrency(night.session.currency.minorUnit);
    const parsed = engine.sync.parseHomeGameAmount(
      String(amountMajor),
      night.session.currency.minorUnit,
    );
    if (!parsed.ok || parsed.data <= 0 || parsed.data > maxMinor) {
      errorMessageSignal.value = t('nights.err.amountInvalid');
      return false;
    }
    await repository.appendNightTransaction({
      sessionId: night.session.sessionId,
      playerId,
      type: txType,
      amountMinor: parsed.data,
    });
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function cashOutPlayer(playerId: string, amountText: string): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night) return false;
    if (night.session.status === 'completed') {
      errorMessageSignal.value = loc(
        'Reopen the night before editing cash-outs',
        'Откройте вечер заново, чтобы изменить выплаты',
        'פתחו מחדש את הערב כדי לערוך יציאות',
      );
      return false;
    }
    const maxMinor = maxMinorForCurrency(night.session.currency.minorUnit);
    const parsed = engine.sync.parseHomeGameAmount(
      amountText.trim() || '0',
      night.session.currency.minorUnit,
    );
    if (!parsed.ok || parsed.data < 0 || parsed.data > maxMinor) {
      errorMessageSignal.value = t('nights.err.amountInvalid');
      return false;
    }
    const amountMinor = parsed.data;

    // Reverse any uncorrected cash_out transactions for this player append-only.
    const historyRes = engine.sync.createHomeGameLedgerHistory(night.session, night.transactions);
    if (historyRes.ok) {
      for (const item of historyRes.data) {
        const activeEntry =
          item.corrected && item.replacement
            ? item.replacement
            : item.corrected
              ? null
              : item.original;
        if (
          activeEntry &&
          activeEntry.playerId === playerId &&
          activeEntry.type === 'cash_out'
        ) {
          const corrRes = engine.sync.createHomeGameCorrection(
            activeEntry,
            nextId('ntx'),
            new Date().toISOString(),
            'Cash-out updated',
          );
          if (corrRes.ok) {
            await repository.appendNightTransaction(corrRes.data);
          }
        }
      }
    }

    if (amountMinor > 0) {
      await repository.appendNightTransaction({
        sessionId: night.session.sessionId,
        playerId,
        type: 'cash_out',
        amountMinor,
      });
    }

    const updatedParticipants = night.session.participants.map((p) =>
      p.playerId === playerId ? { ...p, status: 'cashed_out' as const } : p,
    );
    await repository.updateNightSession(night.session.sessionId, {
      participants: updatedParticipants,
    });

    selectedPlayerIdSignal.value = null;
    sheetFocusSignal.value = null;
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function reconcileDiscrepancy(
    mode: 'assign_player' | 'split_even',
    targetPlayerId?: string,
  ): Promise<boolean> {
    const night = activeNightSignal.value;
    const acc = activeAccountingSignal.value;
    const readiness = settleReadinessSignal.value;
    if (!night || !acc || !readiness || night.session.status === 'completed') return false;
    if (readiness.ok || readiness.reason === 'pending_cashout') return false;

    const neededOutDeltaMinor = acc.totalInMinor - acc.totalOutMinor;
    if (neededOutDeltaMinor === 0) return true;

    const cashedOut = acc.participantResults.filter((p) => p.status === 'cashed_out');
    if (cashedOut.length === 0) return false;

    const updates = new Map<string, number>();
    if (mode === 'assign_player') {
      const target =
        cashedOut.find((p) => p.playerId === targetPlayerId) ?? cashedOut[0]!;
      const nextOut = target.totalOutMinor + neededOutDeltaMinor;
      if (nextOut < 0) return false;
      updates.set(target.playerId, nextOut);
    } else {
      const count = cashedOut.length;
      const base = Math.trunc(neededOutDeltaMinor / count);
      const rem = neededOutDeltaMinor - base * count;
      const step = rem >= 0 ? 1 : -1;
      const absRem = Math.abs(rem);
      for (let i = 0; i < count; i += 1) {
        const p = cashedOut[i]!;
        const delta = base + (i < absRem ? step : 0);
        const nextOut = p.totalOutMinor + delta;
        if (nextOut < 0) return false;
        updates.set(p.playerId, nextOut);
      }
    }

    const historyRes = engine.sync.createHomeGameLedgerHistory(night.session, night.transactions);
    if (historyRes.ok) {
      for (const item of historyRes.data) {
        const activeEntry =
          item.corrected && item.replacement
            ? item.replacement
            : item.corrected
              ? null
              : item.original;
        if (
          activeEntry &&
          activeEntry.type === 'cash_out' &&
          updates.has(activeEntry.playerId)
        ) {
          const corrRes = engine.sync.createHomeGameCorrection(
            activeEntry,
            nextId('ntx'),
            new Date().toISOString(),
            'Reconciliation adjustment',
          );
          if (corrRes.ok) {
            await repository.appendNightTransaction(corrRes.data);
          }
        }
      }
    }

    for (const [playerId, amountMinor] of updates) {
      if (amountMinor > 0) {
        await repository.appendNightTransaction({
          sessionId: night.session.sessionId,
          playerId,
          type: 'cash_out',
          amountMinor,
        });
      }
    }

    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function returnPlayerToTable(playerId: string): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night || night.session.status === 'completed') return false;

    const historyRes = engine.sync.createHomeGameLedgerHistory(night.session, night.transactions);
    if (historyRes.ok) {
      for (const item of historyRes.data) {
        const activeEntry =
          item.corrected && item.replacement
            ? item.replacement
            : item.corrected
              ? null
              : item.original;
        if (
          activeEntry &&
          activeEntry.playerId === playerId &&
          activeEntry.type === 'cash_out'
        ) {
          const corrRes = engine.sync.createHomeGameCorrection(
            activeEntry,
            nextId('ntx'),
            new Date().toISOString(),
            'Returned to table',
          );
          if (corrRes.ok) {
            await repository.appendNightTransaction(corrRes.data);
          }
        }
      }
    }

    const updatedParticipants = night.session.participants.map((p) =>
      p.playerId === playerId ? { ...p, status: 'active' as const } : p,
    );
    await repository.updateNightSession(night.session.sessionId, {
      participants: updatedParticipants,
    });
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function correctLedgerEntry(transactionId: string): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night || night.session.status === 'completed') return false;
    const original = night.transactions.find((t) => t.transactionId === transactionId);
    if (!original) return false;

    const corrRes = engine.sync.createHomeGameCorrection(
      original,
      nextId('ntx'),
      new Date().toISOString(),
    );
    if (!corrRes.ok) {
      errorMessageSignal.value = corrRes.error.message;
      return false;
    }

    const checkAcc = engine.sync.calculateHomeGameAccounting(night.session, [
      ...night.transactions,
      corrRes.data,
    ]);
    if (!checkAcc.ok) {
      errorMessageSignal.value = checkAcc.error.message;
      return false;
    }

    await repository.appendNightTransaction(corrRes.data);
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function restoreLedgerEntry(originalTransactionId: string): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night || night.session.status === 'completed') return false;
    const original = night.transactions.find((t) => t.transactionId === originalTransactionId);
    if (!original || original.type === 'correction') return false;
    const alreadyBack = ledgerHistorySignal.value.some(
      (item) => item.original.transactionId === originalTransactionId && item.replacement !== null,
    );
    if (alreadyBack) return false;

    const replacement: HomeGameTransaction = {
      transactionId: nextId('ntx'),
      sessionId: night.session.sessionId,
      playerId: original.playerId,
      type: original.type,
      amountMinor: original.amountMinor,
      createdAt: new Date().toISOString(),
      note: 'Restored entry',
      correctionOfTransactionId: null,
      replacementOfTransactionId: original.transactionId,
    };
    const checkAcc = engine.sync.calculateHomeGameAccounting(night.session, [
      ...night.transactions,
      replacement,
    ]);
    if (!checkAcc.ok) {
      errorMessageSignal.value = checkAcc.error.message;
      return false;
    }

    await repository.appendNightTransaction(replacement);
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function settleActiveNight(): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night) return false;
    const readiness = engine.sync.validateHomeGameSessionReadyToSettle(
      night.session,
      night.transactions,
    );
    if (!readiness.ok || !readiness.data.ok) {
      errorMessageSignal.value = loc(
        'The ledger does not balance yet, or some players are still active',
        'Учёт ещё не сходится или кто-то из игроков ещё в игре',
        'הספר עדיין לא מאוזן, או שחלק מהשחקנים עדיין פעילים',
      );
      return false;
    }
    await repository.settleNightSession(night.session.sessionId);
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function reopenActiveNight(): Promise<boolean> {
    const night = activeNightSignal.value;
    if (!night || night.session.status !== 'completed') return false;
    await repository.reopenNightSession(night.session.sessionId);
    await refreshFromRepository(night.session.sessionId);
    return true;
  }

  async function archiveNight(sessionId: string, archived: boolean): Promise<boolean> {
    await repository.archiveNightSession(sessionId, archived);
    await refreshFromRepository();
    return true;
  }

  function setHandShorthandInput(text: string): void {
    handShorthandInputSignal.value = text;
    errorMessageSignal.value = null;
  }

  function setHandHeroCard(slotIndex: 0 | 1, card: string): void {
    const cur = handHeroCardsSignal.value;
    const otherSlot = slotIndex === 0 ? 1 : 0;
    if (cur[otherSlot] === card) return;
    if (!HOLDEM_DECK.includes(card)) return;
    handHeroCardsSignal.value = slotIndex === 0 ? [card, cur[1]] : [cur[0], card];
    errorMessageSignal.value = null;
  }

  function randomizeHandHeroCards(): void {
    const copy = [...HOLDEM_DECK];
    const i0 = Math.floor(Math.random() * copy.length);
    const c0 = copy.splice(i0, 1)[0]!;
    const i1 = Math.floor(Math.random() * copy.length);
    const c1 = copy.splice(i1, 1)[0]!;
    handHeroCardsSignal.value = [c0, c1];
    errorMessageSignal.value = null;
  }

  function setHandSeatCount(count: 6 | 8): void {
    handSeatCountTouched = true;
    handSeatCountSignal.value = count;
    handHeroSeatIndexSignal.value = clampHeroSeat(handHeroSeatIndexSignal.value, count);
    errorMessageSignal.value = null;
  }

  function setHandHeroSeatIndex(seatIndex: number): void {
    handHeroSeatIndexSignal.value = clampHeroSeat(seatIndex, handSeatCountSignal.value);
    errorMessageSignal.value = null;
  }

  function setHandStartingStackBb(bb: NightsHandStackBb): void {
    handStackBbTouched = true;
    handStartingStackBbSignal.value = bb;
    errorMessageSignal.value = null;
  }

  function setHandNoteDraft(text: string): void {
    handNoteDraftSignal.value = text;
  }

  async function updateActiveNightNote(text: string): Promise<void> {
    const night = activeNightSignal.value;
    if (!night || night.session.status === 'completed') return;
    const sessionId = night.session.sessionId;
    noteWriteSeq += 1;
    const mySeq = noteWriteSeq;

    sessionsSignal.value = sessionsSignal.value.map((r) => {
      if (r.session.sessionId !== sessionId) return r;
      const { sessionNote: _prev, ...rest } = r;
      return text ? { ...rest, sessionNote: text } : rest;
    });

    if (isEphemeralPresetSignal.value) return;

    const task = noteWriteChain.then(async () => {
      const updated = await repository.updateNightSession(sessionId, { sessionNote: text });
      if (updated && mySeq === noteWriteSeq) {
        sessionsSignal.value = sessionsSignal.value.map((r) =>
          r.session.sessionId === sessionId ? updated : r,
        );
      }
    });
    noteWriteChain = task.catch(() => {});
    return task;
  }

  async function saveQuickShorthandHand(): Promise<SavedHandRecord | null> {
    const night = activeNightSignal.value;
    if (!night) return null;
    const rawLine = handShorthandInputSignal.value.trim();
    const tokens = tokenizeActionShorthandLine(rawLine);
    if (tokens.length === 0) return null;

    const seatCount = handSeatCountSignal.value;
    const startingStackBb = handStartingStackBbSignal.value;
    const heroSeatIndex = clampHeroSeat(handHeroSeatIndexSignal.value, seatCount);
    const heroCards = handHeroCardsSignal.value;
    const handNote = handNoteDraftSignal.value;

    const isIls = night.session.currency.unitPreset === 'ils';
    const tablePreset = isIls ? 'home_game_50bb' : 'six_max_100bb';
    const handId = nextId('night-hand');
    const baseState = createInitialDealtHandState(engine, {
      handId,
      seatCount,
      startingStackBb,
      heroSeatIndex,
      heroCards,
    });
    const compiled = compileShorthandTokensToState(engine, baseState, tokens);
    if (!compiled.ok) {
      errorMessageSignal.value = compiled.message;
      return null;
    }

    const payload = buildSavedHandPayloadFromCompiled({
      handId,
      tablePreset,
      unitLabel: 'bb',
      seatCount,
      startingStackBb,
      heroSeatIndex,
      heroCards,
      shorthandLine: rawLine,
      compiled,
      handNote,
    });

    const saved = await repository.saveHand(payload);
    await repository.linkHandToNight({
      nightSessionId: night.session.sessionId,
      handObjectId: saved.objectId,
      shorthandSummary: rawLine,
    });
    handShorthandInputSignal.value = '';
    handNoteDraftSignal.value = '';
    await refreshFromRepository(night.session.sessionId);
    return saved;
  }

  function dismissToast(): void {
    toastMessageSignal.value = null;
  }

  function clearError(): void {
    errorMessageSignal.value = null;
  }

  function applyPreset(preset: NightsPresetId): void {
    const fixture = buildPresetFixture(preset);
    isEphemeralPresetSignal.value = true;
    sessionsSignal.value = fixture.sessions;
    savedHandsByIdSignal.value = fixture.handsById;
    activeNightIdSignal.value = fixture.sessions[0]?.session.sessionId ?? null;
    activeTabSignal.value = fixture.tab;
    selectedPlayerIdSignal.value = fixture.selectedPlayerId;
    sheetFocusSignal.value = fixture.sheetFocus;
    rebuyDraftMajorSignal.value = 100;
    cashOutDraftTextSignal.value = '0';
    handShorthandInputSignal.value = fixture.handInput;
    handHeroCardsSignal.value = ['As', 'Kd'];
    handHeroSeatIndexSignal.value = 0;
    handNoteDraftSignal.value = '';
    syncHandDefaults(true);
    errorMessageSignal.value = null;
    toastMessageSignal.value = null;
    createModalOpenSignal.value = false;
  }

  const unsubscribeRepo = repository.subscribe(() => {
    if (!isEphemeralPresetSignal.value) {
      void refreshFromRepository().catch(() => {});
    }
  });

  if (options.initialPreset) {
    applyPreset(options.initialPreset);
  }

  function exportActiveNightPack(): { readonly filename: string; readonly json: string } | null {
    const night = activeNightSignal.value;
    if (!night) return null;
    return buildNightPackJson(night, savedHandsByIdSignal.value);
  }

  async function importNightPackJson(raw: string): Promise<boolean> {
    const parsed = parseNightPackJson(raw);
    if (!parsed.ok) {
      errorMessageSignal.value = t('nights.pack.importError');
      return false;
    }
    const { pack } = parsed;
    const existingIds = new Set(sessionsSignal.value.map((s) => s.session.sessionId));
    const sessionId = existingIds.has(pack.session.sessionId)
      ? `${pack.session.sessionId}-imp-${nextId('np')}`
      : pack.session.sessionId;

    // Remap every transaction id, then let the engine check the whole ledger
    // (amounts, ownership, correction rules) before anything is written, so a
    // bad pack never leaves a half-imported night behind.
    const txIdMap = new Map<string, string>();
    for (const tx of pack.transactions) {
      txIdMap.set(tx.transactionId, nextId('tx'));
    }
    const mappedTransactions: HomeGameTransaction[] = pack.transactions.map((tx) => ({
      ...tx,
      sessionId,
      transactionId: txIdMap.get(tx.transactionId)!,
      note: tx.note ?? null,
      correctionOfTransactionId: tx.correctionOfTransactionId
        ? txIdMap.get(tx.correctionOfTransactionId) ?? null
        : null,
      replacementOfTransactionId: tx.replacementOfTransactionId
        ? txIdMap.get(tx.replacementOfTransactionId) ?? null
        : null,
    }));
    const currency =
      HOME_GAME_CURRENCY_PRESETS[pack.session.currency.unitPreset] ?? HOME_GAME_CURRENCY_PRESETS.chips;
    const participants = pack.session.participants.map((p) => ({
      playerId: p.playerId,
      displayName: p.displayName.trim(),
      seatNumber: p.seatNumber,
      status: p.status,
    }));
    const ledgerCheck = engine.sync.validateHomeGameLedger(
      { ...pack.session, sessionId, currency, participants },
      mappedTransactions,
    );
    if (!ledgerCheck.ok) {
      errorMessageSignal.value = t('nights.pack.importError');
      return false;
    }

    const created = await repository.createNightSession({
      sessionId,
      title: pack.session.title.trim() || pack.session.sessionId,
      currency,
      participants,
    });

    if (pack.sessionNote) {
      await repository.updateNightSession(created.session.sessionId, {
        sessionNote: pack.sessionNote,
      });
    }

    for (const tx of mappedTransactions) {
      await repository.appendNightTransaction({ ...tx, sessionId: created.session.sessionId });
    }

    let importedHands = 0;
    for (const hand of pack.hands) {
      const saved = await repository.saveHand(hand.payload);
      importedHands += 1;
      await repository.linkHandToNight({
        nightSessionId: created.session.sessionId,
        handObjectId: saved.objectId,
        shorthandSummary: saved.factTitle,
      });
    }

    if (pack.session.status === 'completed') {
      await repository.settleNightSession(created.session.sessionId);
    }

    await hydrate();
    activeNightIdSignal.value = created.session.sessionId;
    activeTabSignal.value = 'ledger';
    toastMessageSignal.value = t('nights.pack.importedToast', {
      title: pack.session.title,
      hands: importedHands,
    });
    return true;
  }

  return {
    engine,
    repository,
    sessionsSignal,
    savedHandsByIdSignal,
    activeNightIdSignal,
    activeTabSignal,
    selectedPlayerIdSignal,
    sheetFocusSignal,
    rebuyDraftMajorSignal,
    cashOutDraftTextSignal,
    handShorthandInputSignal,
    handHeroCardsSignal,
    handSeatCountSignal,
    handHeroSeatIndexSignal,
    handStartingStackBbSignal,
    handNoteDraftSignal,
    errorMessageSignal,
    toastMessageSignal,
    showArchivedSignal,
    createModalOpenSignal,
    isEphemeralPresetSignal,
    activeNightSignal,
    activeAccountingSignal,
    settleReadinessSignal,
    settlementSignal,
    ledgerHistorySignal,
    morningSummarySignal,
    remainingOnTableMinorSignal,
    shorthandPreviewSignal,
    handSeatPositionsSignal,
    recentPlayerNamesSignal,
    hydrate,
    selectNight,
    setActiveTab,
    setCreateModalOpen,
    createNight,
    addPlayer,
    openPlayerSheet,
    closePlayerSheet,
    setRebuyDraftMajor,
    setCashOutDraftText,
    stepCashOutDraft,
    fillRemainingCashOut,
    addRebuy,
    cashOutPlayer,
    returnPlayerToTable,
    correctLedgerEntry,
    restoreLedgerEntry,
    settleActiveNight,
    reconcileDiscrepancy,
    reopenActiveNight,
    archiveNight,
    exportActiveNightPack,
    importNightPackJson,
    setHandShorthandInput,
    setHandHeroCard,
    randomizeHandHeroCards,
    setHandSeatCount,
    setHandHeroSeatIndex,
    setHandStartingStackBb,
    setHandNoteDraft,
    updateActiveNightNote,
    saveQuickShorthandHand,
    dismissToast,
    clearError,
    applyPreset,
    dispose() {
      unsubscribeRepo();
    },
  };
}

let sharedNightsStore: NightsStore | null = null;

export function getSharedNightsStore(): NightsStore {
  if (!sharedNightsStore) {
    sharedNightsStore = createNightsStore();
  }
  return sharedNightsStore;
}

export function resetSharedNightsStore(): void {
  if (sharedNightsStore) {
    sharedNightsStore.dispose();
    sharedNightsStore = null;
  }
}
