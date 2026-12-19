import { signal } from '@preact/signals';
import { classifyComboAgainstBoard } from '../equity/rangeBreakdown';
import { activeGameSettingsSignal } from '../gameSettings';
import type {
  PreflopPoolStyle,
  RiverBetMenu,
  SolvedNodeInspection,
  SolvedRootActionSummary,
  SolverClient,
  SolverHandBucketId,
  SolverNodeLock,
  TurnRiverRunoutImpact,
} from '../../engine-api';
import {
  getSharedEngineClient,
  getSharedSolverClient,
  HOLDEM_COMBOS,
  HOLDEM_DECK,
} from '../../engine-api';
import { parsePlayerHandInput } from '../shorthand';
import { loc } from '../../i18n';
import { isValidBoard } from './spotCode';

export type SolverBetMenuPresetId = 'lean' | 'standard' | 'rich';
export type SolverMatrixFilterId = 'all' | 'bet_raise' | 'check_call' | 'fold' | 'close_calls';
export type SolverMatrixViewModeId = 'mix' | 'diff_vs_gto';
export type SolverLockBucketScopeId = 'all' | SolverHandBucketId;
export type SolverExploitPresetId = 'gto' | 'realistic_rec' | 'calling_station' | 'nit' | 'maniac';

export interface ExternalSolverSpotInput {
  readonly sourceRoomLabel: string;
  readonly board: readonly string[];
  readonly deadCards?: readonly string[];
  readonly oopRangeText: string;
  readonly ipRangeText: string;
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly summaryLine: string;
}

export interface SolverPendingConfirmation {
  readonly sourceRoomLabel: string;
  readonly summaryLine: string;
}

export interface SolverProgressReadout {
  readonly iteration: number;
  readonly maxIterations: number;
  readonly elapsedMs: number;
  readonly exploitabilityPctPot: number | null;
}

export interface SolverEvSummary {
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly exploitabilityPctPot: number | null;
  readonly abstractionLabel: string;
  readonly riverCardsEvaluated?: number;
  readonly rawRiverCount?: number;
  readonly compressedRiverCount?: number;
  readonly turnRootActions?: readonly SolvedRootActionSummary[];
  readonly riverRunouts?: readonly TurnRiverRunoutImpact[];
}

export interface SolverNodePathStep {
  readonly nodeId: number;
  readonly label: string;
}

const BET_MENUS: Readonly<Record<SolverBetMenuPresetId, { readonly menu: RiverBetMenu; readonly label: string }>> = {
  lean: {
    menu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
    label: '50% / 100% / All-in · Cap 1',
  },
  standard: {
    menu: { betPcts: [0.33, 0.75, 1.25], raisePcts: [0.75], raiseCap: 2, includeAllIn: true },
    label: '33% / 75% / 125% · Cap 2',
  },
  rich: {
    menu: { betPcts: [0.33, 0.5, 0.75, 1.0, 1.5], raisePcts: [0.5, 1.0], raiseCap: 2, includeAllIn: true },
    label: '33% / 50% / 75% / 100% / 150% · Cap 2',
  },
};

function parseRangeToComboWeights(rawInput: string, blockedCards: ReadonlySet<string>): Record<string, number> {
  const parsed = parsePlayerHandInput(rawInput, {
    engine: getSharedEngineClient(),
    deadCards: [...blockedCards],
  });
  if (!parsed.ok) return {};
  const out: Record<string, number> = {};
  if (parsed.kind === 'exact') {
    if (parsed.cards) {
      const sorted = [...parsed.cards].sort((a, b) => HOLDEM_DECK.indexOf(a) - HOLDEM_DECK.indexOf(b));
      out[`holdem-combo/v1:${sorted[0]}:${sorted[1]}`] = 1;
    }
    return out;
  }
  if (parsed.kind === 'any') {
    for (const c of HOLDEM_COMBOS) {
      if (blockedCards.has(c.cards[0]) || blockedCards.has(c.cards[1])) continue;
      out[c.id] = 1;
    }
    return out;
  }
  for (const entry of parsed.weightedRange.entries) {
    if ('weight' in entry && entry.weight > 0) out[entry.comboId] = entry.weight;
  }
  return out;
}

function boardErrorText(street: 'flop' | 'turn' | 'river'): string {
  if (street === 'flop') {
    return loc('The flop needs 3 different cards.', 'Для флопа нужны 3 разные карты.', 'לפלופ צריך 3 קלפים שונים.');
  }
  if (street === 'turn') {
    return loc('The turn needs 4 different cards.', 'Для тёрна нужны 4 разные карты.', 'לטרן צריך 4 קלפים שונים.');
  }
  return loc('The river needs 5 different cards.', 'Для ривера нужны 5 разных карт.', 'לריבר צריך 5 קלפים שונים.');
}

export function createSolverStore(client: SolverClient = getSharedSolverClient()) {
  const streetSignal = signal<'flop' | 'turn' | 'river'>('river');
  const boardSignal = signal<readonly string[]>(['Ks', 'Qd', '7c', '2h', '4s']);
  const deadCardsSignal = signal<readonly string[]>([]);
  const oopRangeTextSignal = signal<string>('KQo, KJs, QJs, QTs, JTs, 99, 88, 77, AQo, A7s, 76s, 65s');
  const ipRangeTextSignal = signal<string>('AA, KK, AKs, KQs, KTs, QJs, 77, 22, AQs, A5s, T9s, 98s, 65s');
  const potBbSignal = signal<number>(18);
  const effectiveStackBbSignal = signal<number>(40);
  const rakePctSignal = signal<number>(activeGameSettingsSignal.value.rakePct);
  const rakeCapBbSignal = signal<number>(activeGameSettingsSignal.value.rakeCapBb);
  const betMenuPresetSignal = signal<SolverBetMenuPresetId>('lean');
  const turnAccuracySignal = signal<'fast' | 'exact'>('fast');
  const poolStyleSignal = signal<PreflopPoolStyle>(activeGameSettingsSignal.value.poolStyle);

  const pendingConfirmationSignal = signal<SolverPendingConfirmation | null>(null);
  const statusSignal = signal<'idle' | 'running' | 'solved' | 'cancelled' | 'error'>('idle');
  const errorMessageSignal = signal<string | null>(null);
  const progressSignal = signal<SolverProgressReadout | null>(null);
  const evSummarySignal = signal<SolverEvSummary | null>(null);

  const nodePathSignal = signal<readonly SolverNodePathStep[]>([{ nodeId: 0, label: 'Root (OOP)' }]);
  const activeInspectionSignal = signal<SolvedNodeInspection | null>(null);
  const selectedHandClassSignal = signal<string | null>(null);
  const matrixFilterSignal = signal<SolverMatrixFilterId>('all');
  const matrixViewModeSignal = signal<SolverMatrixViewModeId>('mix');
  const lockBucketScopeSignal = signal<SolverLockBucketScopeId>('all');
  const nodeLocksSignal = signal<readonly SolverNodeLock[]>([]);
  const exploitPresetSignal = signal<SolverExploitPresetId>('gto');
  const baselineGtoEvSignal = signal<{ readonly oopEvBb: number; readonly ipEvBb: number } | null>(null);
  const baselineGtoInspectionsSignal = signal<Readonly<Record<number, SolvedNodeInspection>>>({});
  let conditionedRiverOverride: {
    readonly riverCard: string;
    readonly oopMap: Readonly<Record<string, number>>;
    readonly ipMap: Readonly<Record<string, number>>;
    readonly lineSummary: string;
  } | null = null;
  let activeSolveSeq = 0;

  type RangeHitSummary = {
    readonly oop: { readonly twoPairPlusPct: number; readonly onePairPct: number; readonly drawsPct: number };
    readonly ip: { readonly twoPairPlusPct: number; readonly onePairPct: number; readonly drawsPct: number };
  };
  let cachedRangeHitKey: string | null = null;
  let cachedRangeHitValue: RangeHitSummary | null = null;

  function setBoardCard(slotIndex: number, card: string | null) {
    const next = [...boardSignal.value];
    if (card === null) {
      next.splice(slotIndex, 1);
    } else {
      while (next.length <= slotIndex) next.push('2c');
      next[slotIndex] = card;
    }
    const maxLen = streetSignal.value === 'flop' ? 3 : streetSignal.value === 'turn' ? 4 : 5;
    boardSignal.value = next.slice(0, maxLen);
  }

  function addDeadCard(card: string) {
    if (boardSignal.value.includes(card) || deadCardsSignal.value.includes(card)) return;
    deadCardsSignal.value = [...deadCardsSignal.value, card];
  }

  function syncFromGameSettings() {
    const gs = activeGameSettingsSignal.value;
    rakePctSignal.value = gs.rakePct;
    rakeCapBbSignal.value = gs.rakeCapBb;
    poolStyleSignal.value = gs.poolStyle;
  }

  function removeDeadCard(card: string) {
    deadCardsSignal.value = deadCardsSignal.value.filter((c) => c !== card);
  }

  function loadExternalSpot(input: ExternalSolverSpotInput) {
    const cleanBoard = input.board.slice(0, 5);
    streetSignal.value =
      cleanBoard.length === 3 ? 'flop' : cleanBoard.length === 4 ? 'turn' : 'river';
    boardSignal.value = cleanBoard;
    deadCardsSignal.value = (input.deadCards ?? []).filter((c) => !cleanBoard.includes(c));
    oopRangeTextSignal.value = input.oopRangeText;
    ipRangeTextSignal.value = input.ipRangeText;
    potBbSignal.value = Math.max(1, Math.round(input.potBb * 2) / 2);
    effectiveStackBbSignal.value = Math.max(1, Math.round(input.effectiveStackBb * 2) / 2);
    pendingConfirmationSignal.value = {
      sourceRoomLabel: input.sourceRoomLabel,
      summaryLine: input.summaryLine,
    };
    statusSignal.value = 'idle';
    errorMessageSignal.value = null;
  }

  function dismissConfirmation() {
    pendingConfirmationSignal.value = null;
  }

  async function confirmAndSolve() {
    pendingConfirmationSignal.value = null;
    const board = boardSignal.value;
    const dead = deadCardsSignal.value;
    if (!isValidBoard(board, streetSignal.value)) {
      statusSignal.value = 'error';
      errorMessageSignal.value = boardErrorText(streetSignal.value);
      return;
    }
    const blocked = new Set([...board, ...dead]);
    const useConditionedOverride =
      streetSignal.value === 'river' &&
      conditionedRiverOverride !== null &&
      board.length === 5 &&
      board[4] === conditionedRiverOverride.riverCard;
    const activeConditionedLine = useConditionedOverride
      ? conditionedRiverOverride!.lineSummary
      : null;
    const oopMap = useConditionedOverride
      ? conditionedRiverOverride!.oopMap
      : parseRangeToComboWeights(oopRangeTextSignal.value, blocked);
    const ipMap = useConditionedOverride
      ? conditionedRiverOverride!.ipMap
      : parseRangeToComboWeights(ipRangeTextSignal.value, blocked);
    conditionedRiverOverride = null;

    if (Object.keys(oopMap).length === 0 || Object.keys(ipMap).length === 0) {
      statusSignal.value = 'error';
      errorMessageSignal.value = loc(
        'Enter a valid range for both players.',
        'Введите корректный диапазон для обоих игроков.',
        'הזינו טווח תקין לשני השחקנים.',
      );
      return;
    }

    const menuCfg = BET_MENUS[betMenuPresetSignal.value];
    const mySeq = ++activeSolveSeq;
    statusSignal.value = 'running';
    errorMessageSignal.value = null;
    progressSignal.value = { iteration: 0, maxIterations: streetSignal.value === 'river' ? 280 : 60, elapsedMs: 0, exploitabilityPctPot: null };
    nodePathSignal.value = [{ nodeId: 0, label: 'Root (OOP)' }];
    selectedHandClassSignal.value = null;

    try {
      if (streetSignal.value === 'flop') {
        if (board.length !== 3) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('flop');
          return;
        }
        const flopIters = 120;
        progressSignal.value = { iteration: 0, maxIterations: flopIters, elapsedMs: 0, exploitabilityPctPot: null };
        const res = await client.startFlopSolve(
          {
            spotId: `custom-flop-${Date.now()}`,
            flopBoard: [board[0]!, board[1]!, board[2]!],
            deadCards: dead,
            potBb: potBbSignal.value,
            effectiveStackBb: effectiveStackBbSignal.value,
            rakePct: rakePctSignal.value / 100,
            rakeCapBb: rakeCapBbSignal.value,
            oopRangeByCombo: oopMap,
            ipRangeByCombo: ipMap,
            flopBetMenu: menuCfg.menu,
            nodeLocks: nodeLocksSignal.value,
          },
          {
            params: { iterations: flopIters },
            targetExploitabilityPct: 0.5,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
              };
              if (p.rootInspection) activeInspectionSignal.value = p.rootInspection;
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: flopIters,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        const leafTag = res.usedNeuralLeaf
          ? 'Neural CFV leaf (3.06% pot MAE)'
          : 'Stratified equity leaf';
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          abstractionLabel: `Flop · ${leafTag} · ${menuCfg.label}`,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        }
      } else if (streetSignal.value === 'river') {
        if (board.length !== 5) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('river');
          return;
        }
        const res = await client.startRiverSolve(
          {
            spotId: `custom-river-${Date.now()}`,
            board: [board[0]!, board[1]!, board[2]!, board[3]!, board[4]!],
            deadCards: dead,
            potBb: potBbSignal.value,
            effectiveStackBb: effectiveStackBbSignal.value,
            rakePct: rakePctSignal.value / 100,
            rakeCapBb: rakeCapBbSignal.value,
            oopRangeByCombo: oopMap,
            ipRangeByCombo: ipMap,
            betMenu: menuCfg.menu,
            nodeLocks: nodeLocksSignal.value,
          },
          {
            params: { iterations: 280 },
            targetExploitabilityPct: 0.3,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
              };
              if (p.rootInspection) activeInspectionSignal.value = p.rootInspection;
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: 280,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          abstractionLabel: activeConditionedLine
            ? `River (${activeConditionedLine}) · ${menuCfg.label}`
            : `River · ${menuCfg.label}`,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        }
      } else {
        if (board.length !== 4) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('turn');
          return;
        }
        const turnIters = turnAccuracySignal.value === 'exact' ? 80 : 60;
        const samplingMode = turnAccuracySignal.value === 'exact' ? 'exact_isomorphic' : 'stratified_fast';
        progressSignal.value = { iteration: 0, maxIterations: turnIters, elapsedMs: 0, exploitabilityPctPot: null };
        const res = await client.startTurnSolve(
          {
            spotId: `custom-turn-${Date.now()}`,
            turnBoard: [board[0]!, board[1]!, board[2]!, board[3]!],
            deadCards: dead,
            potBb: potBbSignal.value,
            effectiveStackBb: effectiveStackBbSignal.value,
            rakePct: rakePctSignal.value / 100,
            rakeCapBb: rakeCapBbSignal.value,
            oopRangeByCombo: oopMap,
            ipRangeByCombo: ipMap,
            turnBetMenu: menuCfg.menu,
            riverSamplingMode: samplingMode,
            nodeLocks: nodeLocksSignal.value,
          },
          {
            params: { iterations: turnIters },
            targetExploitabilityPct: 0.6,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
              };
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: turnIters,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        const branchTag =
          res.compressedRiverCount !== undefined && res.rawRiverCount !== undefined
            ? `${res.compressedRiverCount}/${res.rawRiverCount} ${turnAccuracySignal.value === 'exact' ? 'iso' : 'strat'} rivers`
            : `${res.riverCardsEvaluated ?? 16} rivers`;
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          abstractionLabel: `Turn->River · ${menuCfg.label} · ${branchTag}`,
          riverCardsEvaluated: res.riverCardsEvaluated,
          rawRiverCount: res.rawRiverCount,
          compressedRiverCount: res.compressedRiverCount,
          turnRootActions: res.turnRootActions,
          riverRunouts: res.riverRunouts,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        } else {
          activeInspectionSignal.value = null;
        }
      }
    } catch (err) {
      if (mySeq !== activeSolveSeq) return;
      if (err instanceof Error && err.message === 'Solve cancelled') {
        statusSignal.value = 'cancelled';
        return;
      }
      statusSignal.value = 'error';
      errorMessageSignal.value = err instanceof Error ? err.message : String(err);
    }
  }

  function cancelSolve() {
    client.cancel();
  }

  async function navigateToChild(actionIndex: number) {
    const cur = activeInspectionSignal.value;
    if (!cur) return;
    const act = cur.actions[actionIndex];
    if (!act || act.isTerminal) return;
    const next = await client.inspectNode(act.nextNodeId);
    if (!next) return;
    if (nodeLocksSignal.value.length === 0) {
      baselineGtoInspectionsSignal.value = {
        ...baselineGtoInspectionsSignal.value,
        [next.nodeId]: next,
      };
    }
    nodePathSignal.value = [...nodePathSignal.value, { nodeId: act.nextNodeId, label: act.label }];
    activeInspectionSignal.value = next;
    selectedHandClassSignal.value = next.matrix169[0]?.handClass ?? null;
  }

  async function navigateToBreadcrumb(pathIndex: number) {
    const target = nodePathSignal.value[pathIndex];
    if (!target) return;
    const next = await client.inspectNode(target.nodeId);
    if (!next) return;
    nodePathSignal.value = nodePathSignal.value.slice(0, pathIndex + 1);
    activeInspectionSignal.value = next;
    selectedHandClassSignal.value = next.matrix169[0]?.handClass ?? null;
  }

  async function openRiverRunout(riverCard: string) {
    const base = boardSignal.value.slice(0, 4);
    if (base.length !== 4) return;
    const currentNodeId = nodePathSignal.value.at(-1)?.nodeId ?? 0;
    const conditioned = await client.getConditionedRiverSpot(currentNodeId, riverCard);
    if (conditioned) {
      potBbSignal.value = conditioned.potBb;
      effectiveStackBbSignal.value = conditioned.effectiveStackBb;
      conditionedRiverOverride = {
        riverCard,
        oopMap: conditioned.oopRangeByCombo,
        ipMap: conditioned.ipRangeByCombo,
        lineSummary: conditioned.lineSummary,
      };
    } else {
      conditionedRiverOverride = null;
    }
    streetSignal.value = 'river';
    boardSignal.value = [...base, riverCard];
    await confirmAndSolve();
  }

  function getRangeHitComparison(
    board: readonly string[] = boardSignal.value,
    deadCards: readonly string[] = deadCardsSignal.value,
    oopRangeText: string = oopRangeTextSignal.value,
    ipRangeText: string = ipRangeTextSignal.value,
  ): RangeHitSummary | null {
    if (board.length < 3) return null;
    const cacheKey = `${board.join(',')}|${deadCards.join(',')}|${oopRangeText}|${ipRangeText}`;
    if (cacheKey === cachedRangeHitKey && cachedRangeHitValue !== null) {
      return cachedRangeHitValue;
    }

    const blocked = new Set<string>([...board, ...deadCards]);
    const oopMap = parseRangeToComboWeights(oopRangeText, blocked);
    const ipMap = parseRangeToComboWeights(ipRangeText, blocked);

    const summarize = (map: Readonly<Record<string, number>>) => {
      let total = 0;
      let twoPairPlus = 0;
      let onePair = 0;
      let draws = 0;
      for (const combo of HOLDEM_COMBOS) {
        const w = map[combo.id] ?? 0;
        if (w <= 0) continue;
        total += w;
        const bucket = classifyComboAgainstBoard(combo.cards, board);
        if (bucket === 'sets_plus' || bucket === 'two_pair') twoPairPlus += w;
        else if (bucket === 'top_overpair' || bucket === 'mid_weak_pair') onePair += w;
        else if (bucket === 'combo_draw' || bucket === 'flush_straight_draw') draws += w;
      }
      if (total <= 0) return { twoPairPlusPct: 0, onePairPct: 0, drawsPct: 0 };
      return {
        twoPairPlusPct: Math.round((twoPairPlus / total) * 100),
        onePairPct: Math.round((onePair / total) * 100),
        drawsPct: Math.round((draws / total) * 100),
      };
    };

    const summary: RangeHitSummary = {
      oop: summarize(oopMap),
      ip: summarize(ipMap),
    };
    cachedRangeHitKey = cacheKey;
    cachedRangeHitValue = summary;
    return summary;
  }

  async function setCustomNodeLock(
    nodeId: number,
    actionFrequencies: readonly number[],
    bucketScope: SolverLockBucketScopeId = 'all',
  ) {
    const existing = nodeLocksSignal.value.find((l) => l.nodeId === nodeId);
    const rest = nodeLocksSignal.value.filter((l) => l.nodeId !== nodeId);
    if (bucketScope === 'all') {
      nodeLocksSignal.value = [...rest, { nodeId, actionFrequencies }];
    } else {
      const baseFreqs = existing?.actionFrequencies ?? actionFrequencies;
      const mergedBuckets: Partial<Record<SolverHandBucketId, readonly number[]>> = {
        ...(existing?.bucketActionFrequencies ?? {}),
        [bucketScope]: actionFrequencies,
      };
      nodeLocksSignal.value = [
        ...rest,
        {
          nodeId,
          actionFrequencies: baseFreqs,
          bucketActionFrequencies: mergedBuckets,
        },
      ];
    }
    await confirmAndSolve();
  }

  async function clearNodeLocks() {
    nodeLocksSignal.value = [];
    exploitPresetSignal.value = 'gto';
    matrixViewModeSignal.value = 'mix';
    lockBucketScopeSignal.value = 'all';
    await confirmAndSolve();
  }

  async function applyExploitPreset(preset: SolverExploitPresetId) {
    exploitPresetSignal.value = preset;
    if (preset === 'gto') {
      await clearNodeLocks();
      return;
    }
    const cur = activeInspectionSignal.value;
    if (!cur || cur.actions.length === 0) return;

    if (preset === 'realistic_rec') {
      const buildWeights = (foldW: number, passiveW: number, aggroW: number) =>
        cur.actions.map((act) => {
          if (act.kind === 'fold') return foldW;
          if (act.kind === 'call' || act.kind === 'check') return passiveW;
          return aggroW;
        });
      const strong = buildWeights(0, 0.35, 0.65);
      const medium = buildWeights(0.1, 0.85, 0.05);
      const weak = buildWeights(0.9, 0.08, 0.02);
      const rest = nodeLocksSignal.value.filter((l) => l.nodeId !== cur.nodeId);
      nodeLocksSignal.value = [
        ...rest,
        {
          nodeId: cur.nodeId,
          actionFrequencies: medium,
          bucketActionFrequencies: { strong, medium, weak },
        },
      ];
      await confirmAndSolve();
      return;
    }

    const weights = cur.actions.map((act) => {
      if (preset === 'calling_station') {
        if (act.kind === 'fold') return 0.05;
        if (act.kind === 'call' || act.kind === 'check') return 0.85;
        return 0.1;
      }
      if (preset === 'nit') {
        if (act.kind === 'fold') return 0.82;
        if (act.kind === 'call' || act.kind === 'check') return 0.16;
        return 0.02;
      }
      // maniac
      if (act.kind === 'fold') return 0.08;
      if (act.kind === 'call' || act.kind === 'check') return 0.22;
      return 0.7;
    });
    await setCustomNodeLock(cur.nodeId, weights, 'all');
  }

  return {
    streetSignal,
    boardSignal,
    deadCardsSignal,
    oopRangeTextSignal,
    ipRangeTextSignal,
    potBbSignal,
    effectiveStackBbSignal,
    rakePctSignal,
    rakeCapBbSignal,
    betMenuPresetSignal,
    turnAccuracySignal,
    poolStyleSignal,
    pendingConfirmationSignal,
    statusSignal,
    errorMessageSignal,
    progressSignal,
    evSummarySignal,
    nodePathSignal,
    activeInspectionSignal,
    selectedHandClassSignal,
    matrixFilterSignal,
    matrixViewModeSignal,
    lockBucketScopeSignal,
    nodeLocksSignal,
    exploitPresetSignal,
    baselineGtoEvSignal,
    baselineGtoInspectionsSignal,
    setBoardCard,
    addDeadCard,
    removeDeadCard,
    syncFromGameSettings,
    getRangeHitComparison,
    loadExternalSpot,
    dismissConfirmation,
    confirmAndSolve,
    openRiverRunout,
    cancelSolve,
    navigateToChild,
    navigateToBreadcrumb,
    setCustomNodeLock,
    clearNodeLocks,
    applyExploitPreset,
  };
}

export type SolverStore = ReturnType<typeof createSolverStore>;

let sharedSolverStore: SolverStore | null = null;

export function getSharedSolverStore(): SolverStore {
  if (!sharedSolverStore) {
    sharedSolverStore = createSolverStore();
  }
  return sharedSolverStore;
}
