import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { emitTourEvent } from '../../../domain/onboarding/onboardingPrefs';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  getNativeCapabilities,
  isTauriDesktop,
  loadDesktopTurnModel,
  type TurnModelMetadata,
} from '../../../domain/desktop/desktopBridge';
import { classifyBoardTexture } from '../../../domain/equity/boardTexture';
import {
  loadSavedModelPrefs,
} from '../../../domain/solver/solverModelPrefs';
import {
  createSolverQuizStore,
  getSharedSolverStore,
} from '../../../domain/solver';
import {
  postflopPlaybookSignal,
  type PostflopRuleTextureId,
  type PostflopSizePreset,
  type StrategyStore,
  type StrategyTestOpponentId,
  type StrategyTestReport,
} from '../../../domain/strategy';
import {
  SOLVED_PILOT_SPOTS,
  type RiverIcmSolveResult,
} from '../../../engine-api';
import { formatNumber, loc, seatRoleLabel, t } from '../../../i18n';
import { type HeatGridMixSegment, type HeatGridRow, type HeatTone } from '../../kit/heat-grid/HeatGrid';
import { type TeacherBullet } from '../../kit/teacher-strip/TeacherStrip';
import { formatCardGlyph } from '../equity/equityFormatters';

export interface PostflopSolverViewProps {
  readonly store: StrategyStore;
  readonly onDrillTexture?: (texture: PostflopRuleTextureId) => void;
}

export const SIZE_PRESETS: readonly PostflopSizePreset[] = ['33%', '50%', '75%', '125%'];
export const RANKS_DESC = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

export function localizeSolverLabel(raw: string): string {
  const s = raw.trim();
  if (s === 'Root (OOP)') return t('strategy.solver.rootLabel');
  if (s === 'Check') return t('strategy.solver.action.check');
  if (s === 'Fold') return t('strategy.solver.action.fold');
  if (s === 'Call') return t('strategy.solver.action.call');
  if (s === 'All-in') return t('training.duel.allIn');
  if (s.startsWith('Bet ')) return `${t('strategy.solver.action.bet')} ${s.slice(4)}`;
  if (s.startsWith('Raise ')) return `${t('strategy.solver.action.raise')} ${s.slice(6)}`;
  return s;
}

export function usePostflopSolver({ store, onDrillTexture }: PostflopSolverViewProps) {
  const solver = getSharedSolverStore();
  const subTab = store.postflopLabTabSignal.value;
  const [icmStackOop, setIcmStackOop] = useState(20);
  const [icmStackIp, setIcmStackIp] = useState(45);
  const [icmPotBb, setIcmPotBb] = useState(10);
  const [icmResult, setIcmResult] = useState<RiverIcmSolveResult | null>(null);
  const [mwPlayers, setMwPlayers] = useState(3);
  const [mwPotBb, setMwPotBb] = useState(10);
  const [mwBetBb, setMwBetBb] = useState(5);
  const [mwEqAll, setMwEqAll] = useState(65);
  const [mwEqOne, setMwEqOne] = useState(58);
  const [selectedTexture, setSelectedTexture] = useState<PostflopRuleTextureId>('dry');
  const [selectedSpotId, setSelectedSpotId] = useState<string>(SOLVED_PILOT_SPOTS[0]?.spotId ?? '');
  const [boardPickerSlot, setBoardPickerSlot] = useState<number | null>(null);
  const [deadPickerOpen, setDeadPickerOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [nodeLockOpen, setNodeLockOpen] = useState(false);
  const [spotShareMsg, setSpotShareMsg] = useState<string | null>(null);
  const [importCodeOpen, setImportCodeOpen] = useState(false);
  const [importCodeDraft, setImportCodeDraft] = useState('');
  const [rangePresetTarget, setRangePresetTarget] = useState<'oop' | 'ip'>('ip');
  const [saveRangeOpen, setSaveRangeOpen] = useState(false);
  const [saveRangeName, setSaveRangeName] = useState('');
  const [nativeThreads, setNativeThreads] = useState<number | null>(null);
  const [loadedOnnxPath, setLoadedOnnxPath] = useState<string | null>(null);
  const [loadedOnnxMeta, setLoadedOnnxMeta] = useState<TurnModelMetadata | null>(null);
  const [rlmPanelOpen, setRlmPanelOpen] = useState(false);
  const [rlmPathDraft, setRlmPathDraft] = useState(
    () => loadSavedModelPrefs()?.path ?? 'models/riverline_turn_v1.rlm',
  );
  const [hasSavedModelPref, setHasSavedModelPref] = useState(
    () => Boolean(loadSavedModelPrefs()),
  );
  const [rlmKeyDraft, setRlmKeyDraft] = useState('');
  const [rlmStatusMsg, setRlmStatusMsg] = useState<string | null>(null);
  const [rlmLoading, setRlmLoading] = useState(false);
  const [explHistory, setExplHistory] = useState<Array<{ iter: number; pct: number }>>([]);
  const prevBetMapRef = useRef<Map<string, number>>(new Map());
  const prevStatusRef = useRef<string>('idle');
  const [customLockPcts, setCustomLockPcts] = useState<number[]>([]);
  const [testOpponent, setTestOpponent] = useState<StrategyTestOpponentId>('realistic_rec');
  const [testReport, setTestReport] = useState<StrategyTestReport | null>(null);
  const [matrixMenu, setMatrixMenu] = useState<{
    handClass: string;
    x: number;
    y: number;
  } | null>(null);
  const [matrixMenuFeedback, setMatrixMenuFeedback] = useState<string | null>(null);
  const [inRangeOnly, setInRangeOnly] = useState(false);
  const [modelBrowserOpen, setModelBrowserOpen] = useState(false);
  const [hoveredHandClass, setHoveredHandClass] = useState<string | null>(null);
  const matrixMenuRef = useRef<HTMLDivElement | null>(null);
  const quizStore = useMemo(() => createSolverQuizStore(), []);

  void postflopPlaybookSignal.value;

  const street = solver.streetSignal.value;
  const board = solver.boardSignal.value;
  const deadCards = solver.deadCardsSignal.value;
  const pendingConf = solver.pendingConfirmationSignal.value;
  const status = solver.statusSignal.value;
  const progress = solver.progressSignal.value;
  const evSummary = solver.evSummarySignal.value;
  const inspection = solver.activeInspectionSignal.value;
  const nodePath = solver.nodePathSignal.value;
  const selectedHandClass = solver.selectedHandClassSignal.value;
  const matrixFilter = solver.matrixFilterSignal.value;
  const matrixViewMode = solver.matrixViewModeSignal.value;
  const lockBucketScope = solver.lockBucketScopeSignal.value;
  const exploitPreset = solver.exploitPresetSignal.value;
  const nodeLocks = solver.nodeLocksSignal.value;
  const baselineGtoEv = solver.baselineGtoEvSignal.value;
  const baselineGtoInspections = solver.baselineGtoInspectionsSignal.value;

  const baselineInspection = inspection ? (baselineGtoInspections[inspection.nodeId] ?? null) : null;
  const canShowDiff = nodeLocks.length > 0 && baselineInspection !== null;

  useEffect(() => {
    setCustomLockPcts([]);
  }, [inspection?.nodeId, status]);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    void getNativeCapabilities().then((caps) => {
      if (caps?.cpuThreads) setNativeThreads(caps.cpuThreads);
      if (caps?.loadedOnnxModel) {
        setLoadedOnnxPath(caps.loadedOnnxModel);
        return;
      }
      const saved = loadSavedModelPrefs();
      if (saved && saved.autoLoad) {
        void loadDesktopTurnModel(saved.path)
          .then((res) => {
            if (res?.loadedModelPath) {
              setLoadedOnnxPath(res.loadedModelPath);
              setLoadedOnnxMeta(res.metadata ?? null);
            }
          })
          .catch(() => {
            // Silent auto-load fallback; user can open Model Manager to re-link
          });
      }
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'button, a, input, textarea, select, [role="button"], [role="gridcell"], [contenteditable]',
        )
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (subTab !== 'workbench') return;
      e.preventDefault();
      if (solver.statusSignal.value === 'running') {
        solver.cancelSolve();
      } else {
        playTableSound('card');
        void solver.confirmAndSolve();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [solver, subTab]);

  useEffect(() => {
    if (prevStatusRef.current === 'running' && status === 'solved') {
      playTableSound('win');
      emitTourEvent('solver.solved');
    }
    if (prevStatusRef.current !== 'running' && status === 'running') {
      setExplHistory([]);
    }
    prevStatusRef.current = status;
  }, [status]);

  useEffect(() => {
    if (!progress || progress.exploitabilityPctPot === null || progress.exploitabilityPctPot === undefined) {
      return;
    }
    const iter = progress.iteration;
    const pct = progress.exploitabilityPctPot;
    setExplHistory((prev) => {
      if (prev.length > 0 && prev[prev.length - 1]!.iter === iter) return prev;
      const next = [...prev, { iter, pct }];
      return next.length > 32 ? next.slice(next.length - 32) : next;
    });
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the progress fields it records
  }, [progress?.iteration, progress?.exploitabilityPctPot]);

  useEffect(() => {
    if (!inspection) {
      setCustomLockPcts([]);
      return;
    }
    setCustomLockPcts(inspection.actions.map((a) => Math.round(a.frequency * 100)));
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- seed lock sliders once per node; frequencies keep moving while solving
  }, [inspection?.nodeId, inspection?.actions.length]);

  useEffect(() => {
    if (!matrixMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (matrixMenuRef.current && matrixMenuRef.current.contains(e.target as Node)) return;
      setMatrixMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMatrixMenu(null);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [matrixMenu]);

  const activePilotSpot =
    SOLVED_PILOT_SPOTS.find((s) => s.spotId === selectedSpotId) ?? SOLVED_PILOT_SPOTS[0];

  // Build 13x13 HeatGrid rows from active SolvedNodeInspection
  const cellMap = new Map((inspection?.matrix169 ?? []).map((c) => [c.handClass, c]));
  const baselineCellMap = new Map((baselineInspection?.matrix169 ?? []).map((c) => [c.handClass, c]));
  const isDiffMode = matrixViewMode === 'diff_vs_gto' && canShowDiff;
  const gridRows: HeatGridRow[] = inspection
    ? RANKS_DESC.map((r1, rIdx) => ({
        id: r1,
        label: r1,
        cells: RANKS_DESC.map((r2, cIdx) => {
          const hc =
            rIdx === cIdx ? `${r1}${r2}` : rIdx < cIdx ? `${r1}${r2}s` : `${r2}${r1}o`;
          const cell = cellMap.get(hc);
          if (!cell) {
            return {
              id: hc,
              label: inRangeOnly ? '' : hc,
              tone: (inRangeOnly ? 'struck' : 'neutral') as HeatTone,
              ariaLabel: `${hc}: not in range`,
            };
          }
          const betFreq = Object.entries(cell.actionFrequencies)
            .filter(([lbl]) => lbl.startsWith('Bet') || lbl.startsWith('Raise') || lbl.startsWith('All-in'))
            .reduce((s, [, f]) => s + f, 0);
          const checkCallFreq = Object.entries(cell.actionFrequencies)
            .filter(([lbl]) => lbl === 'Check' || lbl === 'Call')
            .reduce((s, [, f]) => s + f, 0);
          const foldFreq = cell.actionFrequencies['Fold'] ?? 0;

          const passesFilter =
            matrixFilter === 'all' ||
            (matrixFilter === 'bet_raise' && betFreq >= 0.25) ||
            (matrixFilter === 'check_call' && checkCallFreq >= 0.25) ||
            (matrixFilter === 'fold' && foldFreq >= 0.25) ||
            (matrixFilter === 'close_calls' && cell.isCloseCall);

          if (isDiffMode) {
            const baseCell = baselineCellMap.get(hc);
            const gtoBetFreq = baseCell
              ? Object.entries(baseCell.actionFrequencies)
                  .filter(([lbl]) => lbl.startsWith('Bet') || lbl.startsWith('Raise') || lbl.startsWith('All-in'))
                  .reduce((s, [, f]) => s + f, 0)
              : 0;
            const deltaPct = Math.round((betFreq - gtoBetFreq) * 100);
            const diffTone: HeatTone = !passesFilter
              ? 'neutral'
              : deltaPct >= 15
                ? 'overHigh'
                : deltaPct >= 5
                  ? 'overLow'
                  : deltaPct <= -15
                    ? 'underHigh'
                    : deltaPct <= -5
                      ? 'underLow'
                      : 'neutral';
            const signed = `${deltaPct > 0 ? '+' : ''}${deltaPct}%`;
            return {
              id: hc,
              label: hc,
              subLabel: signed,
              tone: diffTone,
              ariaLabel: `${hc}: ${signed} vs GTO, EV ${cell.evBb} bb`,
            };
          }

          const tone: HeatTone = !passesFilter
            ? 'neutral'
            : cell.isCloseCall
              ? 'okLow'
              : betFreq >= 0.55
                ? 'overHigh'
                : checkCallFreq >= 0.55
                  ? 'okHigh'
                  : 'underLow';

          const raiseAllInFreq = Object.entries(cell.actionFrequencies)
            .filter(([lbl]) => lbl.startsWith('Raise') || lbl.startsWith('All-in'))
            .reduce((s, [, f]) => s + f, 0);
          const betOnlyFreq = Math.max(0, betFreq - raiseAllInFreq);
          const mixSegments: HeatGridMixSegment[] = passesFilter
            ? [
                { pct: raiseAllInFreq * 100, tone: 'raise' as const },
                { pct: betOnlyFreq * 100, tone: 'bet' as const },
                { pct: checkCallFreq * 100, tone: 'check' as const },
                { pct: foldFreq * 100, tone: 'fold' as const },
              ].filter((seg) => seg.pct >= 0.5)
            : [];

          const prevBet = prevBetMapRef.current.get(hc);
          const shifted = prevBet !== undefined && Math.abs(betFreq - prevBet) >= 0.15;

          const dominantFreq =
            cell.actionFrequencies[cell.dominantActionLabel] ??
            Math.max(betFreq, checkCallFreq, foldFreq);

          return {
            id: hc,
            label: hc,
            subLabel: `${Math.round(dominantFreq * 100)}%${cell.isCloseCall ? ' ~' : ''}`,
            tone,
            mixSegments,
            shimmer: shifted,
            ariaLabel: `${hc}: ${cell.dominantActionLabel}, EV ${cell.evBb} bb${cell.isCloseCall ? ' (close call)' : ''}`,
          };
        }),
      }))
    : [];

  useEffect(() => {
    if (!inspection) return;
    const next = new Map<string, number>();
    for (const c of inspection.matrix169) {
      const bf = Object.entries(c.actionFrequencies)
        .filter(([lbl]) => lbl.startsWith('Bet') || lbl.startsWith('Raise') || lbl.startsWith('All-in'))
        .reduce((s, [, f]) => s + f, 0);
      next.set(c.handClass, bf);
    }
    prevBetMapRef.current = next;
  }, [inspection]);

  const selectedCellCombos =
    inspection && selectedHandClass ? (inspection.combosByHandClass[selectedHandClass] ?? []) : [];
  const selectedCellSummary =
    inspection && selectedHandClass ? (cellMap.get(selectedHandClass) ?? null) : null;

  const solverTeacher = (() => {
    const boardGlyphs = board.map((c) => formatCardGlyph(c)).join(' ');
    const tags = classifyBoardTexture(board);
    const textureSummary =
      tags.length > 0
        ? tags.slice(0, 2).join(' · ')
        : loc('custom texture', 'пользовательская доска', 'טקסטורה מותאמת');

    if (status === 'running') {
      const iter = progress?.iteration ?? 0;
      return {
        mood: 'thinking' as const,
        accent: 'brass' as const,
        message: loc(
          `Solving ${boardGlyphs} with DCFR (iteration ${iter}). Watch the range frequencies settle as exploitability drops.`,
          `Считаю ${boardGlyphs} через DCFR (итерация ${iter}). Частоты стабилизируются по мере снижения эксплойтабельности.`,
          `פותר ${boardGlyphs} עם DCFR (איטרציה ${iter}). התדירויות מתייצבות ככל שהניצול יורד.`,
        ),
        bullets: undefined as readonly TeacherBullet[] | undefined,
      };
    }

    if (status === 'solved' && inspection && inspection.actions.length > 0) {
      const sorted = [...inspection.actions].sort((a, b) => b.frequency - a.frequency);
      const top = sorted[0]!;
      const topPct = Math.round(top.frequency * 100);
      const actor = seatRoleLabel(inspection.player === 0 ? 'oop' : 'ip');
      const expl = evSummary?.exploitabilityPctPot;
      const lockedNote =
        nodeLocks.length > 0
          ? loc(
              ` (${nodeLocks.length} node-lock active, showing exploit counter-strategy)`,
              ` (активен нод-локинг: ${nodeLocks.length}, показан эксплойт)`,
              ` (${nodeLocks.length} נעילות פעילות, מוצגת אסטרטגיית אקספלויט)`,
            )
          : '';

      const domFreqPct = selectedCellSummary
        ? Math.round((selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0) * 100)
        : 0;
      const handLine = selectedCellSummary
        ? loc(
            ` With ${selectedCellSummary.handClass} the baseline most often takes ${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
            ` С ${selectedCellSummary.handClass} базовая стратегия чаще всего выбирает ${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
            ` עם ${selectedCellSummary.handClass} קו הבסיס בוחר לרוב ב-${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
          )
        : '';

      const message = loc(
        `${actor} leans ${localizeSolverLabel(top.label)} (${topPct}%) on ${boardGlyphs}.${handLine}${lockedNote}`,
        `${actor} чаще выбирает ${localizeSolverLabel(top.label)} (${topPct}%) на ${boardGlyphs}.${handLine}${lockedNote}`,
        `${actor} נוטה ל-${localizeSolverLabel(top.label)} (${topPct}%) על ${boardGlyphs}.${handLine}${lockedNote}`,
      );

      const bullets: TeacherBullet[] = [
        {
          label: loc('Board texture', 'Текстура доски', 'טקסטורת בורד'),
          detail: `${boardGlyphs} (${textureSummary})`,
        },
        {
          label: loc('Range EV split', 'Раздел EV диапазонов', 'חלוקת EV'),
          detail: evSummary
            ? `${seatRoleLabel('oop')} ${formatNumber(evSummary.oopEvBb, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} bb · ${seatRoleLabel('ip')} ${formatNumber(evSummary.ipEvBb, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} bb`
            : '-',
        },
        {
          label: loc('Solution precision', 'Точность решения', 'דיוק הפתרון'),
          detail:
            expl !== null && expl !== undefined
              ? loc(
                  `Exploitability ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% pot${expl <= 0.5 ? ' (close to equilibrium within the bet menu)' : ''}`,
                  `Эксплойтабельность ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% банка${expl <= 0.5 ? ' (близко к равновесию в рамках меню ставок)' : ''}`,
                  `ניצול ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% מהקופה${expl <= 0.5 ? ' (קרוב לשיווי משקל בתוך תפריט ההימורים)' : ''}`,
                )
              : loc('Converged', 'Сошлось', 'התכנס'),
        },
      ];

      return {
        mood: nodeLocks.length > 0 ? ('curious' as const) : ('approving' as const),
        accent: nodeLocks.length > 0 ? ('coral' as const) : ('emerald' as const),
        message,
        bullets,
      };
    }

    return {
      mood: 'idle' as const,
      accent: 'brass' as const,
      message: loc(
        `Pick a quick template or edit ${boardGlyphs || 'the board'} and press Solve (Space). Click any hand in the 13×13 grid to ask why it bets or checks.`,
        `Выберите шаблон или измените доску ${boardGlyphs || ''} и нажмите «Рассчитать» (Space). Клик по любой руке в матрице 13×13 объяснит решение.`,
        `בחר תבנית או ערוך את הלוח ${boardGlyphs || ''} ולחץ פתור (Space). לחיצה על כל יד במטריצה תסביר למה היא מהמרת או עושה צ׳ק.`,
      ),
      bullets: [
        {
          label: loc('1. Pick a spot', '1. Выберите спот', '1. בחר ספוט'),
          detail: loc(
            'Use a template or customize OOP/IP ranges and pot depth.',
            'Возьмите шаблон или задайте диапазоны OOP/IP и глубину банка.',
            'השתמש בתבנית או התאם טווחי OOP/IP ועומק קופה.',
          ),
        },
        {
          label: loc('2. Inspect the mix', '2. Изучите микс', '2. בדוק את המיקס'),
          detail: loc(
            'Click any cell in the 13×13 matrix to see pure vs mixed frequencies.',
            'Кликните на ячейку 13×13, чтобы увидеть чистые и смешанные частоты.',
            'לחץ על תא במטריצה 13×13 כדי לראות תדירויות מדויקות.',
          ),
        },
        {
          label: loc('3. Node-lock leaks', '3. Нод-локинг ликов', '3. נעל דליפות'),
          detail: loc(
            'Freeze an opponent tendency to see the highest-EV exploit counter.',
            'Зафиксируйте лик оппонента, чтобы увидеть максимальный эксплойт.',
            'קבע נטייה של היריב כדי לראות את האקספלויט הרווחי ביותר.',
          ),
        },
      ],
    };
  })();

  return {
    solver,
    subTab,
    prevBetMapRef,
    prevStatusRef,
    matrixMenuRef,
    quizStore,
    street,
    board,
    deadCards,
    pendingConf,
    status,
    progress,
    evSummary,
    inspection,
    nodePath,
    selectedHandClass,
    matrixFilter,
    matrixViewMode,
    lockBucketScope,
    exploitPreset,
    nodeLocks,
    baselineGtoEv,
    baselineGtoInspections,
    baselineInspection,
    canShowDiff,
    activePilotSpot,
    cellMap,
    baselineCellMap,
    isDiffMode,
    gridRows,
    selectedCellCombos,
    selectedCellSummary,
    solverTeacher,
    icmStackOop,
    setIcmStackOop,
    icmStackIp,
    setIcmStackIp,
    icmPotBb,
    setIcmPotBb,
    icmResult,
    setIcmResult,
    mwPlayers,
    setMwPlayers,
    mwPotBb,
    setMwPotBb,
    mwBetBb,
    setMwBetBb,
    mwEqAll,
    setMwEqAll,
    mwEqOne,
    setMwEqOne,
    selectedTexture,
    setSelectedTexture,
    selectedSpotId,
    setSelectedSpotId,
    boardPickerSlot,
    setBoardPickerSlot,
    deadPickerOpen,
    setDeadPickerOpen,
    advancedOpen,
    setAdvancedOpen,
    nodeLockOpen,
    setNodeLockOpen,
    spotShareMsg,
    setSpotShareMsg,
    importCodeOpen,
    setImportCodeOpen,
    importCodeDraft,
    setImportCodeDraft,
    rangePresetTarget,
    setRangePresetTarget,
    saveRangeOpen,
    setSaveRangeOpen,
    saveRangeName,
    setSaveRangeName,
    nativeThreads,
    setNativeThreads,
    loadedOnnxPath,
    setLoadedOnnxPath,
    loadedOnnxMeta,
    setLoadedOnnxMeta,
    rlmPanelOpen,
    setRlmPanelOpen,
    rlmPathDraft,
    setRlmPathDraft,
    hasSavedModelPref,
    setHasSavedModelPref,
    rlmKeyDraft,
    setRlmKeyDraft,
    rlmStatusMsg,
    setRlmStatusMsg,
    rlmLoading,
    setRlmLoading,
    explHistory,
    setExplHistory,
    customLockPcts,
    setCustomLockPcts,
    testOpponent,
    setTestOpponent,
    testReport,
    setTestReport,
    matrixMenu,
    setMatrixMenu,
    matrixMenuFeedback,
    setMatrixMenuFeedback,
    inRangeOnly,
    setInRangeOnly,
    modelBrowserOpen,
    setModelBrowserOpen,
    hoveredHandClass,
    setHoveredHandClass,
    store,
    onDrillTexture,
  };
}

export type PostflopSolverModel = ReturnType<typeof usePostflopSolver>;
