import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  getNativeCapabilities,
  isTauriDesktop,
  loadDesktopTurnModel,
  type TurnModelMetadata,
} from '../../../domain/desktop/desktopBridge';
import { navigateTo } from '../../../domain/shellState';
import { classifyBoardTexture } from '../../../domain/equity/boardTexture';
import {
  clearSavedModelPrefs,
  loadSavedModelPrefs,
  saveLastModelPrefs,
} from '../../../domain/solver/solverModelPrefs';
import {
  createSolverQuizStore,
  getSharedSolverStore,
  type SolverBetMenuPresetId,
  type SolverExploitPresetId,
  type SolverLockBucketScopeId,
  type SolverMatrixFilterId,
  type SolverMatrixViewModeId,
} from '../../../domain/solver';
import {
  getPostflopRule,
  POSTFLOP_RULE_LINES,
  POSTFLOP_RULE_TEXTURES,
  postflopPlaybookSignal,
  resetPostflopPlaybook,
  runStrategyPlaybookTest,
  updatePostflopRule,
  type PostflopRuleTextureId,
  type PostflopSizePreset,
  type StrategyStore,
  type StrategyTestOpponentId,
  type StrategyTestReport,
} from '../../../domain/strategy';
import {
  computeMultiwayFixedResponseBetEv,
  expandHandClassesToComboMap,
  explainHandClassDecision,
  lookupPreflopEqrSpot,
  PUSHFOLD_REFERENCE_TABLE,
  SOLVED_PILOT_SPOTS,
  solveRiverSubgameExactIcm,
  type RiverIcmSolveResult,
} from '../../../engine-api';
import { exportSpotSnapshotPng } from '../../kit/snapshot-card/exportSpotPng';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import {
  allVillainProfilesSignal,
  saveVillainProfile,
} from '../../../domain/profiles/villainProfiles';
import { formatNumber, loc, seatRoleLabel, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { AskTeacherMenu } from '../../kit/explanation-card/AskTeacherMenu';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { HeatGrid, type HeatGridMixSegment, type HeatGridRow, type HeatTone } from '../../kit/heat-grid/HeatGrid';
import { TextField } from '../../kit/input/TextField';
import { Lamp } from '../../kit/lamp/Lamp';
import { TeacherStrip, type TeacherBullet } from '../../kit/teacher-strip/TeacherStrip';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { ModelBrowserModal } from './ModelBrowserModal';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { Stepper } from '../../kit/stepper/Stepper';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';

export interface PostflopSolverViewProps {
  readonly store: StrategyStore;
  readonly onDrillTexture?: (texture: PostflopRuleTextureId) => void;
}

const SIZE_PRESETS: readonly PostflopSizePreset[] = ['33%', '50%', '75%', '125%'];
const RANKS_DESC = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

function localizeSolverLabel(raw: string): string {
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

export function PostflopSolverView({ store, onDrillTexture }: PostflopSolverViewProps) {
  void store;
  const solver = getSharedSolverStore();
  const [subTab, setSubTab] = useState<'workbench' | 'playbook' | 'icm_mw'>('workbench');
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
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') return;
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
  }, [progress?.iteration, progress?.exploitabilityPctPot]);

  useEffect(() => {
    if (!inspection) {
      setCustomLockPcts([]);
      return;
    }
    setCustomLockPcts(inspection.actions.map((a) => Math.round(a.frequency * 100)));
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
            ` For ${selectedCellSummary.handClass}, prefer ${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
            ` Для ${selectedCellSummary.handClass} лучше ${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
            ` עבור ${selectedCellSummary.handClass}, העדיף ${localizeSolverLabel(selectedCellSummary.dominantActionLabel)} (${domFreqPct}%).`,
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
                  `Exploitability ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% pot${expl <= 0.5 ? ' (near-GTO)' : ''}`,
                  `Эксплойтабельность ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% банка${expl <= 0.5 ? ' (близко к GTO)' : ''}`,
                  `ניצול ${formatNumber(expl, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% מהקופה${expl <= 0.5 ? ' (קרוב ל-GTO)' : ''}`,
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

  return (
    <div className={styles.colStack}>
      <div className={styles.solverTopStrip}>
        <div className={styles.solverEngineStatus}>
          <span className={styles.engineDotLive} aria-hidden="true" />
          <span className={styles.engineStatusLabel} dir="ltr">
            {nativeThreads
              ? `Rust Native · ${nativeThreads}T`
              : loc('Web DCFR Core', 'Веб-ядро DCFR', 'ליבת DCFR ווב')}
          </span>
          <span className={styles.engineSep} aria-hidden="true">·</span>
          <span
            className={loadedOnnxPath ? styles.neuralBadgeReady : styles.neuralBadgeStandby}
            dir="ltr"
          >
            {loadedOnnxPath
              ? loadedOnnxMeta
                ? loc(
                    `Neural Flop: Estimated (${loadedOnnxMeta.abstraction})`,
                    `Нейро-флоп: Оценка (${loadedOnnxMeta.abstraction})`,
                    `פלופ נוירלי: הערכה (${loadedOnnxMeta.abstraction})`,
                  )
                : loc(
                    'Neural Flop: Uncharacterized (dev)',
                    'Нейро-флоп: Без метаданных (dev)',
                    'פלופ נוירלי: ללא מטא-דאטה (dev)',
                  )
              : loc('Neural Flop: Standby', 'Нейро-флоп: Ожидание', 'פלופ נוירלי: המתנה')}
          </span>
          <button
            type="button"
            className={styles.rlmToggleBtn}
            onClick={() => setModelBrowserOpen(true)}
          >
            {loc('Model Library', 'Библиотека моделей', 'ספריית מודלים')}
          </button>
          {isTauriDesktop() && (
            <button
              type="button"
              className={styles.rlmToggleBtn}
              onClick={() => setRlmPanelOpen((v) => !v)}
            >
              {rlmPanelOpen
                ? loc('Close .rlm', 'Скрыть .rlm', 'סגור .rlm')
                : loc('Load .rlm model', 'Загрузить .rlm', 'טען מודל .rlm')}
            </button>
          )}
        </div>

        <SegmentedControl<'workbench' | 'playbook' | 'icm_mw'>
          ariaLabel={t('strategy.side.postflopLab')}
          value={subTab}
          onChange={(v) => {
            setSubTab(v);
            setMatrixMenu(null);
          }}
          options={[
            { value: 'workbench', label: loc('Solver', 'Солвер', 'סולבר') },
            { value: 'playbook', label: loc('Playbook', 'Плейбук', 'ספר משחק') },
            { value: 'icm_mw', label: 'ICM & MW' },
          ]}
        />
      </div>

      {rlmPanelOpen && isTauriDesktop() && (
        <Panel
          label={loc('Encrypted Neural Turn Oracle (.rlm)', 'Зашифрованный нейро-оракул (.rlm)', 'אורקל נוירלי מוצפן (.rlm)')}
          title={loc('Load Private .rlm / .onnx Model', 'Загрузить приватную модель .rlm / .onnx', 'טען מודל פרטי .rlm / .onnx')}
        >
          <div className={styles.rlmGrid}>
            <TextField
              value={rlmPathDraft}
              onValueChange={setRlmPathDraft}
              placeholder="C:\Projects\Riverline\models\riverline_turn_v1.rlm"
              ariaLabel={loc('Model file path', 'Путь к файлу модели', 'נתיב קובץ המודל')}
              ltrInput
            />
            <TextField
              value={rlmKeyDraft}
              onValueChange={setRlmKeyDraft}
              placeholder={loc('Optional 64-hex AES key (for .rlm)', 'Опционально: 64-hex ключ AES (для .rlm)', 'אופציונלי: מפתח AES 64-hex (ל-.rlm)')}
              ariaLabel={loc('AES-256-GCM hex key', 'Ключ AES-256-GCM', 'מפתח AES-256-GCM')}
              ltrInput
            />
            <Button
              variant="primary"
              disabled={rlmLoading || !rlmPathDraft.trim()}
              onClick={() => {
                setRlmLoading(true);
                setRlmStatusMsg(null);
                const cleanPath = rlmPathDraft.trim().replace(/^["']|["']$/g, '');
                void loadDesktopTurnModel(cleanPath, rlmKeyDraft.trim() || undefined)
                  .then((res) => {
                    if (res?.loadedModelPath) {
                      setLoadedOnnxPath(res.loadedModelPath);
                      setLoadedOnnxMeta(res.metadata ?? null);
                      saveLastModelPrefs(cleanPath, true);
                      setHasSavedModelPref(true);
                      const m = res.metadata;
                      setRlmStatusMsg(
                        m
                          ? loc(
                              `Loaded RLM2 in memory (${m.abstraction}, ${m.trainSpots.toLocaleString()} spots, SPR ${m.trainedSprMin}..${m.trainedSprMax}${m.valWMaePct != null ? `, val ${m.valWMaePct.toFixed(2)}% pot` : ''}). Trust: Estimated.`,
                              `Загружено RLM2 в память (${m.abstraction}, ${m.trainSpots.toLocaleString()} спотов, SPR ${m.trainedSprMin}..${m.trainedSprMax}). Статус: Оценка.`,
                              `נטען RLM2 לזיכרון (${m.abstraction}, ${m.trainSpots.toLocaleString()} ספוטים, SPR ${m.trainedSprMin}..${m.trainedSprMax}). אמון: הערכה.`,
                            )
                          : loc(
                              `Loaded in memory (${res.inputDim}→${res.outputDim}). No RLM2 manifest: badged Uncharacterized (dev only).`,
                              `Загружено в память (${res.inputDim}→${res.outputDim}). Нет манифеста RLM2: статус без метаданных (только dev).`,
                              `נטען לזיכרון (${res.inputDim}→${res.outputDim}). ללא מניפסט RLM2: ללא מטא-דאטה (פיתוח בלבד).`,
                            ),
                      );
                    } else {
                      setRlmStatusMsg(
                        loc(
                          'Model file could not be loaded. Check the path and hex key.',
                          'Не удалось загрузить модель. Проверьте путь и ключ.',
                          'טעינת המודל נכשלה. בדוק את הנתיב והמפתח.',
                        ),
                      );
                    }
                  })
                  .catch((err: unknown) => {
                    setRlmStatusMsg(String(err));
                  })
                  .finally(() => {
                    setRlmLoading(false);
                  });
              }}
            >
              {rlmLoading
                ? loc('Loading...', 'Загрузка...', 'טוען...')
                : loc('Verify & Load', 'Проверить и загрузить', 'אמת וטען')}
            </Button>
          </div>
          {rlmStatusMsg && <p className={styles.panelDesc}>{rlmStatusMsg}</p>}
          {loadedOnnxMeta && (
            <PanelSection label={loc('Model health', 'Состояние модели', 'בריאות המודל')}>
              <FactTileRow columns={4}>
                <FactTile
                  label={loc('Abstraction', 'Абстракция', 'אבסטרקציה')}
                  value={loadedOnnxMeta.trainSpots}
                  decimals={0}
                  unit={loadedOnnxMeta.abstraction}
                  instant
                />
                <FactTile
                  label={loc('Trained SPR box', 'Диапазон SPR', 'טווח SPR')}
                  value={loadedOnnxMeta.trainedSprMax}
                  decimals={1}
                  unit={`(${loadedOnnxMeta.trainedSprMin}..${loadedOnnxMeta.trainedSprMax})`}
                  instant
                />
                <FactTile
                  label={loc('Val error', 'Ошибка val', 'שגיאת אימות')}
                  value={loadedOnnxMeta.valWMaePct ?? 0}
                  decimals={2}
                  unit="% pot"
                  instant
                />
                <FactTile
                  label={loc('OOD gate', 'Порог OOD', 'סף OOD')}
                  value={loadedOnnxMeta.oodThreshold ?? 0}
                  decimals={1}
                  unit={`pot ${loadedOnnxMeta.trainedPotMin}..${loadedOnnxMeta.trainedPotMax}`}
                  instant
                />
              </FactTileRow>
            </PanelSection>
          )}
          {hasSavedModelPref && (
            <div className={styles.chipGroup}>
              <Chip>{loc('Auto-load saved', 'Автозагрузка сохранена', 'טעינה אוטומטית שמורה')}</Chip>
              <Button
                variant="secondary"
                onClick={() => {
                  clearSavedModelPrefs();
                  setHasSavedModelPref(false);
                }}
              >
                {loc('Forget saved model', 'Забыть модель', 'שכח מודל שמור')}
              </Button>
            </div>
          )}
        </Panel>
      )}

      {subTab === 'workbench' ? (
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            {pendingConf && (
              <Panel
                title={t('strategy.solver.confirmHeading', { room: pendingConf.sourceRoomLabel })}
                tier={{ tier: 'estimated', detail: t('strategy.solver.confirmTier') }}
              >
                <p className={styles.panelDesc}>{pendingConf.summaryLine}</p>
                <div className={styles.rulesControls}>
                  <Button variant="primary" onClick={() => void solver.confirmAndSolve()}>
                    {t('strategy.solver.confirmSolveBtn')}
                  </Button>
                  <Button variant="secondary" onClick={() => solver.dismissConfirmation()}>
                    {t('strategy.solver.editFirstBtn')}
                  </Button>
                </div>
              </Panel>
            )}

            <Panel
              title={<PokerTerm term="dcfr">{t('strategy.solver.workbenchHeading')}</PokerTerm>}
              tier={{
                tier: 'estimated',
                detail:
                  evSummary?.exploitabilityPctPot !== null && evSummary?.exploitabilityPctPot !== undefined
                    ? t('strategy.solver.tierDetail', {
                        pct: formatNumber(evSummary.exploitabilityPctPot, { maximumFractionDigits: 2 }),
                      })
                    : t('strategy.solver.idleTier'),
              }}
            >
              <PanelSection label={t('strategy.solver.templatesLabel')}>
                <div className={styles.chipGroup}>
                  <ChipButton
                    selected={false}
                    onToggle={() => {
                      solver.streetSignal.value = 'flop';
                      solver.boardSignal.value = ['As', '7d', '2c'];
                      solver.oopRangeTextSignal.value = 'AA, AKs, AQs, KQs, 77, QJs, 98s';
                      solver.ipRangeTextSignal.value = 'AJo, ATo, KJs, QJs, JJ, TT, 87s';
                      solver.potBbSignal.value = 6;
                      solver.effectiveStackBbSignal.value = 45;
                    }}
                  >
                    {t('strategy.solver.tplFlopCbet')}
                  </ChipButton>
                  <ChipButton
                    selected={false}
                    onToggle={() => {
                      solver.streetSignal.value = 'river';
                      solver.boardSignal.value = ['Ks', 'Qd', '7c', '2h', '4s'];
                      solver.oopRangeTextSignal.value = 'QQ, JJ, TT, AQo, KJs';
                      solver.ipRangeTextSignal.value = 'KK, AA, AKs, QJs, 98s';
                      solver.potBbSignal.value = 18;
                      solver.effectiveStackBbSignal.value = 40;
                    }}
                  >
                    {t('strategy.solver.tplBtnCbet')}
                  </ChipButton>
                  <ChipButton
                    selected={false}
                    onToggle={() => {
                      solver.streetSignal.value = 'river';
                      solver.boardSignal.value = ['As', 'Kc', '8d', '3h', '6s'];
                      solver.oopRangeTextSignal.value = 'AA, KK, AKs, AQs, KQs, QJs';
                      solver.ipRangeTextSignal.value = 'QQ, JJ, TT, AQs, AJs, KJs, T9s';
                      solver.potBbSignal.value = 24;
                      solver.effectiveStackBbSignal.value = 76;
                    }}
                  >
                    {t('strategy.solver.tpl3betIp')}
                  </ChipButton>
                  <ChipButton
                    selected={false}
                    onToggle={() => {
                      solver.streetSignal.value = 'turn';
                      solver.boardSignal.value = ['Js', '9s', '5d', '2c'];
                      solver.oopRangeTextSignal.value = 'QQ, JJ, 99, AJs, KJs, QTs, AsKs, 87s';
                      solver.ipRangeTextSignal.value = 'AA, KK, TT, AJs, KQs, AsQs, Ts9s';
                      solver.potBbSignal.value = 16;
                      solver.effectiveStackBbSignal.value = 42;
                    }}
                  >
                    {t('strategy.solver.tplTurnBarrel')}
                  </ChipButton>
                  <ChipButton
                    selected={false}
                    onToggle={() => {
                      solver.streetSignal.value = 'river';
                      solver.boardSignal.value = ['Qc', '8h', '4d', '4s', '2c'];
                      solver.oopRangeTextSignal.value = 'AQo, KQo, JJ, TT, 99';
                      solver.ipRangeTextSignal.value = 'QQ, 88, AQs, KQs, JTs, 76s, 65s';
                      solver.potBbSignal.value = 20;
                      solver.effectiveStackBbSignal.value = 30;
                    }}
                  >
                    {t('strategy.solver.tplBluffCatch')}
                  </ChipButton>
                </div>
              </PanelSection>
              <div className={styles.rulesControls}>
                <SegmentedControl<'flop' | 'turn' | 'river'>
                  ariaLabel={t('strategy.solver.streetAria')}
                  value={street}
                  onChange={(s) => {
                    solver.streetSignal.value = s;
                    if (s === 'flop' && board.length > 3) {
                      solver.boardSignal.value = board.slice(0, 3);
                    } else if (s === 'turn' && board.length > 4) {
                      solver.boardSignal.value = board.slice(0, 4);
                    }
                  }}
                  options={[
                    { value: 'flop', label: t('recorder.street.flop') },
                    { value: 'turn', label: t('recorder.street.turn') },
                    { value: 'river', label: t('recorder.street.river') },
                  ]}
                />
                <SegmentedControl<SolverBetMenuPresetId>
                  ariaLabel={t('strategy.solver.menuAria')}
                  value={solver.betMenuPresetSignal.value}
                  onChange={(m) => {
                    solver.betMenuPresetSignal.value = m;
                  }}
                  options={[
                    { value: 'lean', label: t('strategy.solver.menu.lean') },
                    { value: 'standard', label: t('strategy.solver.menu.standard') },
                    { value: 'rich', label: t('strategy.solver.menu.rich') },
                  ]}
                />
                {street === 'turn' && (
                  <SegmentedControl<'fast' | 'exact'>
                    ariaLabel={t('strategy.solver.turnAccuracyAria')}
                    value={solver.turnAccuracySignal.value}
                    onChange={(acc) => {
                      solver.turnAccuracySignal.value = acc;
                    }}
                    options={[
                      { value: 'fast', label: t('strategy.solver.turnAccuracyFast') },
                      { value: 'exact', label: t('strategy.solver.turnAccuracyExact') },
                    ]}
                  />
                )}
              </div>

              {/* Live Felt Mini-Table Hero */}
              <div
                className={
                  status === 'running'
                    ? `${styles.solverHeroFelt} ${styles.solverHeroFeltRunning}`
                    : styles.solverHeroFelt
                }
              >
                <div className={styles.solverHeroSeats}>
                  <PokerTerm term="position_oop_ip">
                    <span
                      className={
                        inspection?.player === 0
                          ? `${styles.solverSeatPill} ${styles.solverSeatActive}`
                          : styles.solverSeatPill
                      }
                    >
                      {loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}
                    </span>
                  </PokerTerm>
                  <div className={styles.solverHeroCenter}>
                    <div className={styles.solverHeroPotRow} dir="ltr">
                      <span className={styles.solverPotChip}>
                        {`${t('strategy.solver.potLabel')}: ${formatNumber(inspection?.potBb || solver.potBbSignal.value)} bb`}
                      </span>
                      <span className={styles.solverStackChip}>
                        {`${t('strategy.solver.stackLabel')}: ${formatNumber(solver.effectiveStackBbSignal.value)} bb`}
                      </span>
                    </div>
                    <div className={styles.solverFeltCards} dir="ltr">
                      {Array.from({ length: street === 'flop' ? 3 : street === 'turn' ? 4 : 5 }).map((_, idx) => {
                        const card = board[idx];
                        return (
                          <button
                            key={`board-slot-${idx}`}
                            type="button"
                            className={styles.solverCardSlotBtn}
                            aria-label={t('equity.board.slotTitle', { slot: idx + 1 })}
                            onClick={() => setBoardPickerSlot(idx)}
                          >
                            {card ? (
                              <PlayingCard card={card} size="small" />
                            ) : (
                              <span className={styles.solverEmptySlot}>+</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <PokerTerm term="position_oop_ip" align="end">
                    <span
                      className={
                        inspection?.player === 1
                          ? `${styles.solverSeatPill} ${styles.solverSeatActive}`
                          : styles.solverSeatPill
                      }
                    >
                      {loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}
                    </span>
                  </PokerTerm>
                </div>
              </div>

              <div className={styles.colStack}>
                <div className={styles.rangeFieldGroup}>
                  <span className={styles.rangeFieldLabel}>
                    <PokerTerm term="position_oop_ip">
                      {t('strategy.solver.oopRangeLabel')}
                    </PokerTerm>
                  </span>
                  <TextField
                    ariaLabel={t('strategy.solver.oopRangeLabel')}
                    value={solver.oopRangeTextSignal.value}
                    placeholder="QQ, JJ, TT, AQo, KJs"
                    ltrInput
                    onValueChange={(v) => {
                      solver.oopRangeTextSignal.value = v;
                    }}
                  />
                </div>
                <div className={styles.rangeFieldGroup}>
                  <span className={styles.rangeFieldLabel}>
                    <PokerTerm term="position_oop_ip">
                      {t('strategy.solver.ipRangeLabel')}
                    </PokerTerm>
                  </span>
                  <TextField
                    ariaLabel={t('strategy.solver.ipRangeLabel')}
                    value={solver.ipRangeTextSignal.value}
                    placeholder="KK, AA, AKs, QJs, 98s"
                    ltrInput
                    onValueChange={(v) => {
                      solver.ipRangeTextSignal.value = v;
                    }}
                  />
                </div>
                <div className={styles.chipGroup}>
                  <SegmentedControl<'oop' | 'ip'>
                    ariaLabel="Target range for preset"
                    value={rangePresetTarget}
                    onChange={(v) => setRangePresetTarget(v)}
                    options={[
                      { value: 'oop', label: loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)') },
                      { value: 'ip', label: loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)') },
                    ]}
                  />
                  {allVillainProfilesSignal.value.slice(0, 8).map((prof) => (
                      <ChipButton
                        key={prof.id}
                        selected={false}
                        onToggle={() => {
                          playTableSound('confirm');
                          if (rangePresetTarget === 'oop') {
                            solver.oopRangeTextSignal.value = prof.rangeText;
                          } else {
                            solver.ipRangeTextSignal.value = prof.rangeText;
                          }
                        }}
                      >
                        <PokerNotation>{prof.name}</PokerNotation>
                      </ChipButton>
                  ))}
                  <ChipButton
                    selected={saveRangeOpen}
                    onToggle={() => {
                      setSaveRangeOpen((prev) => !prev);
                      setSaveRangeName('');
                    }}
                  >
                    {loc('+ Save range', '+ Сохранить диапазон', '+ שמור טווח')}
                  </ChipButton>
                </div>
                {saveRangeOpen && (
                  <div className={styles.solverShareRow}>
                    <TextField
                      ariaLabel="Custom range preset name"
                      value={saveRangeName}
                      placeholder={`Save ${rangePresetTarget.toUpperCase()} range as...`}
                      onValueChange={setSaveRangeName}
                    />
                    <Button
                      variant="primary"
                      onClick={() => {
                        const rangeVal =
                          rangePresetTarget === 'oop'
                            ? solver.oopRangeTextSignal.value
                            : solver.ipRangeTextSignal.value;
                        if (saveRangeName.trim() && rangeVal.trim()) {
                          saveVillainProfile(saveRangeName.trim(), rangeVal.trim());
                          setSaveRangeOpen(false);
                          setSaveRangeName('');
                        }
                      }}
                    >
                      {loc('Save preset', 'Сохранить', 'שמור')}
                    </Button>
                  </div>
                )}
                {(() => {
                  const hit = solver.getRangeHitComparison();
                  if (!hit) return null;
                  return (
                    <div className={styles.chipGroup}>
                      <PokerTerm term="nut_advantage">
                        <Chip>
                          {t('strategy.solver.rangeHitSummary', {
                            player: loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)'),
                            twoPairPct: formatNumber(hit.oop.twoPairPlusPct),
                            onePairPct: formatNumber(hit.oop.onePairPct),
                          })}
                        </Chip>
                      </PokerTerm>
                      <PokerTerm term="nut_advantage">
                        <Chip>
                          {t('strategy.solver.rangeHitSummary', {
                            player: loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)'),
                            twoPairPct: formatNumber(hit.ip.twoPairPlusPct),
                            onePairPct: formatNumber(hit.ip.onePairPct),
                          })}
                        </Chip>
                      </PokerTerm>
                    </div>
                  );
                })()}
              </div>

              <div className={styles.rulesControls}>
                <Stepper
                  label={t('strategy.solver.potLabel')}
                  ariaLabel={t('strategy.solver.potLabel')}
                  value={solver.potBbSignal.value}
                  onChange={(v) => {
                    solver.potBbSignal.value = v;
                  }}
                  min={1}
                  max={500}
                  step={0.5}
                  unit="bb"
                />
                <Stepper
                  label={t('strategy.solver.stackLabel')}
                  ariaLabel={t('strategy.solver.stackLabel')}
                  value={solver.effectiveStackBbSignal.value}
                  onChange={(v) => {
                    solver.effectiveStackBbSignal.value = v;
                  }}
                  min={1}
                  max={500}
                  step={0.5}
                  unit="bb"
                />
              </div>
              <div className={styles.solverActionRow}>
                {status === 'running' ? (
                  <Button variant="secondary" onClick={() => solver.cancelSolve()}>
                    {t('strategy.solver.cancelBtn')}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      void solver.confirmAndSolve();
                    }}
                  >
                    {t('strategy.solver.solveBtn')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setAdvancedOpen((prev) => !prev)}>
                  {advancedOpen
                    ? loc('Hide options', 'Скрыть', 'הסתר')
                    : loc('Options', 'Настройки', 'אפשרויות')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    try {
                      const payload = {
                        s: solver.streetSignal.value,
                        b: solver.boardSignal.value,
                        p: solver.potBbSignal.value,
                        k: solver.effectiveStackBbSignal.value,
                        o: solver.oopRangeTextSignal.value,
                        i: solver.ipRangeTextSignal.value,
                      };
                      const code = `RL1:${btoa(unescape(encodeURIComponent(JSON.stringify(payload))))}`;
                      void navigator.clipboard?.writeText(code);
                      setSpotShareMsg(loc('Copied', 'Скопировано', 'הועתק'));
                      window.setTimeout(() => setSpotShareMsg(null), 2600);
                    } catch {
                      setSpotShareMsg(loc('Copy failed', 'Ошибка', 'שגיאה'));
                    }
                  }}
                >
                  {spotShareMsg ?? loc('Share', 'Поделиться', 'שתף')}
                </Button>
                {inspection && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const actions = inspection.actions
                        .filter((a) => a.frequency > 0.01)
                        .map((a) => ({
                          label: localizeSolverLabel(a.label),
                          pct: a.frequency * 100,
                          tone: (a.kind === 'fold'
                            ? 'fold'
                            : a.kind === 'check' || a.kind === 'call'
                              ? 'check'
                              : a.kind === 'all_in'
                                ? 'raise'
                                : 'bet') as 'raise' | 'bet' | 'check' | 'fold',
                        }));
                      void exportSpotSnapshotPng({
                        title: `${inspection.player === 0 ? 'OOP' : 'IP'} Postflop Spot`,
                        subtitle: `Pot ${solver.potBbSignal.value} bb · Stack ${solver.effectiveStackBbSignal.value} bb`,
                        tierLabel:
                          evSummary?.exploitabilityPctPot != null
                            ? `Verified (${evSummary.exploitabilityPctPot.toFixed(2)}% pot)`
                            : 'Estimated',
                        board,
                        heroHand: selectedCellSummary?.handClass,
                        potLabel: `Pot ${solver.potBbSignal.value} bb · SPR ${(
                          solver.effectiveStackBbSignal.value / Math.max(1, solver.potBbSignal.value)
                        ).toFixed(1)}`,
                        caption: solverTeacher.message,
                        actions,
                        fileName: `riverline-spot-${board.join('') || 'board'}.png`,
                      }).then((ok) => {
                        if (ok) {
                          setSpotShareMsg(loc('PNG saved', 'PNG сохранён', 'PNG נשמר'));
                          window.setTimeout(() => setSpotShareMsg(null), 2600);
                        }
                      });
                    }}
                  >
                    {loc('PNG', 'PNG', 'PNG')}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={() => {
                    setImportCodeOpen((prev) => !prev);
                    setImportCodeDraft('');
                  }}
                >
                  {importCodeOpen
                    ? loc('Cancel', 'Отмена', 'ביטול')
                    : loc('Load', 'Загрузить', 'טען')}
                </Button>
              </div>

              {importCodeOpen && (
                <div className={styles.solverShareRow}>
                  <TextField
                    ariaLabel="Paste RL1 spot code"
                    value={importCodeDraft}
                    placeholder="Paste RL1:... spot code from a friend"
                    ltrInput
                    onValueChange={setImportCodeDraft}
                  />
                  <Button
                    variant="primary"
                    onClick={() => {
                      const raw = importCodeDraft.trim();
                      if (!raw.startsWith('RL1:')) {
                        setSpotShareMsg('Invalid spot code');
                        return;
                      }
                      try {
                        const parsed = JSON.parse(
                          decodeURIComponent(escape(atob(raw.slice(4)))),
                        ) as {
                          s?: 'flop' | 'turn' | 'river';
                          b?: string[];
                          p?: number;
                          k?: number;
                          o?: string;
                          i?: string;
                        };
                        if (parsed.s === 'flop' || parsed.s === 'turn' || parsed.s === 'river') {
                          solver.streetSignal.value = parsed.s;
                        }
                        if (Array.isArray(parsed.b) && parsed.b.length >= 3) {
                          solver.boardSignal.value = parsed.b.slice(0, 5);
                        }
                        if (typeof parsed.p === 'number' && parsed.p >= 1) {
                          solver.potBbSignal.value = parsed.p;
                        }
                        if (typeof parsed.k === 'number' && parsed.k >= 1) {
                          solver.effectiveStackBbSignal.value = parsed.k;
                        }
                        if (typeof parsed.o === 'string' && parsed.o.trim()) {
                          solver.oopRangeTextSignal.value = parsed.o;
                        }
                        if (typeof parsed.i === 'string' && parsed.i.trim()) {
                          solver.ipRangeTextSignal.value = parsed.i;
                        }
                        setImportCodeOpen(false);
                        setImportCodeDraft('');
                        setSpotShareMsg('Spot loaded');
                        window.setTimeout(() => setSpotShareMsg(null), 2600);
                      } catch {
                        setSpotShareMsg('Invalid spot code');
                      }
                    }}
                  >
                    Load
                  </Button>
                </div>
              )}

              {advancedOpen && (
                <div className={styles.solverAdvancedBox}>
                  <div className={styles.rulesControls}>
                    <Stepper
                      label={t('strategy.solver.rakePctLabel')}
                      ariaLabel={t('strategy.solver.rakePctLabel')}
                      value={solver.rakePctSignal.value}
                      onChange={(v) => {
                        solver.rakePctSignal.value = v;
                      }}
                      min={0}
                      max={15}
                      step={0.5}
                      unit="%"
                    />
                    <Stepper
                      label={t('strategy.solver.rakeCapLabel')}
                      ariaLabel={t('strategy.solver.rakeCapLabel')}
                      value={solver.rakeCapBbSignal.value}
                      onChange={(v) => {
                        solver.rakeCapBbSignal.value = v;
                      }}
                      min={0}
                      max={20}
                      step={0.5}
                      unit="bb"
                    />
                    <Button variant="secondary" onClick={() => solver.syncFromGameSettings()}>
                      {t('strategy.solver.syncGameSettingsBtn')}
                    </Button>
                    {onDrillTexture && board.length >= 3 && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const tags = classifyBoardTexture(board.slice(0, 3));
                          const tex = tags.includes('monotone')
                            ? 'monotone'
                            : tags.includes('paired')
                              ? 'paired'
                              : tags.includes('connected')
                                ? 'wet'
                                : 'dry';
                          onDrillTexture(tex);
                        }}
                      >
                        {t('training.drill.drill10Btn')}
                      </Button>
                    )}
                  </div>
                  <div className={styles.solverDeadRow}>
                    {deadCards.map((dc) => (
                      <button
                        key={`dead-${dc}`}
                        type="button"
                        className={styles.solverDeadCardBtn}
                        aria-label={t('strategy.solver.removeDeadAria', { card: dc })}
                        onClick={() => solver.removeDeadCard(dc)}
                      >
                        <PlayingCard card={dc} size="mini" />
                      </button>
                    ))}
                    <Button variant="secondary" onClick={() => setDeadPickerOpen(true)}>
                      {t('strategy.solver.addDeadCardBtn')}
                    </Button>
                  </div>
                </div>
              )}

              {progress && (
                <div className={styles.solverProgressWrap}>
                  <div className={styles.solverProgressTrack} role="progressbar" aria-valuenow={progress.iteration} aria-valuemin={0} aria-valuemax={progress.maxIterations}>
                    <div
                      className={styles.solverProgressFill}
                      style={{
                        transform: `scaleX(${Math.max(0.03, Math.min(1, progress.iteration / Math.max(1, progress.maxIterations)))})`,
                      }}
                    />
                  </div>
                  <p className={styles.eyebrow}>
                    {t('strategy.solver.statusLine', {
                      status: t(`strategy.solver.status.${status}` as never),
                      iter: formatNumber(progress.iteration),
                      maxIter: formatNumber(progress.maxIterations),
                      ms: formatNumber(progress.elapsedMs),
                    })}
                    {progress.exploitabilityPctPot !== null
                      ? ` · ${formatNumber(progress.exploitabilityPctPot, { maximumFractionDigits: 2 })}%`
                      : ''}
                  </p>
                  {explHistory.length >= 2 && (() => {
                    const maxPct = Math.max(0.5, ...explHistory.map((p) => p.pct));
                    const w = 220;
                    const h = 34;
                    const pts = explHistory.map((p, idx) => {
                      const x = (idx / Math.max(1, explHistory.length - 1)) * w;
                      const y = h - 4 - Math.min(1, p.pct / maxPct) * (h - 8);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    });
                    const last = pts[pts.length - 1]!.split(',');
                    return (
                      <svg
                        className={styles.solverSparkline}
                        viewBox={`0 0 ${w} ${h}`}
                        preserveAspectRatio="none"
                        aria-label="Solver convergence curve"
                      >
                        <polyline
                          fill="none"
                          stroke="var(--accent)"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          points={pts.join(' ')}
                        />
                        <circle
                          cx={last[0]}
                          cy={last[1]}
                          r="3"
                          fill="var(--ok)"
                        />
                      </svg>
                    );
                  })()}
                </div>
              )}

              {solver.errorMessageSignal.value && (
                <p className={styles.panelDesc}>{solver.errorMessageSignal.value}</p>
              )}

              {evSummary && (() => {
                const rootPotBb = solver.potBbSignal.value;
                const expectedRakeBb = Math.max(
                  0,
                  Math.round((rootPotBb - (evSummary.oopEvBb + evSummary.ipEvBb)) * 100) / 100,
                );
                const showRakeTile = solver.rakePctSignal.value > 0 && expectedRakeBb > 0.005;
                const tileCount =
                  2 + (showRakeTile ? 1 : 1) + (evSummary.riverCardsEvaluated ? 1 : 0);
                return (
                  <FactTileRow columns={tileCount === 4 ? 4 : 3}>
                    <FactTile label={t('strategy.solver.oopEvLabel')} value={evSummary.oopEvBb} decimals={2} unit="bb" instant />
                    <FactTile label={t('strategy.solver.ipEvLabel')} value={evSummary.ipEvBb} decimals={2} unit="bb" instant />
                    {showRakeTile ? (
                      <FactTile
                        label={loc('Expected rake', 'Ожидаемый рейк', 'רייק צפוי')}
                        value={expectedRakeBb}
                        decimals={2}
                        unit="bb"
                        note={`${formatNumber(solver.rakePctSignal.value)}% · ${formatNumber(solver.rakeCapBbSignal.value)} bb`}
                        derivation={`Pot ${rootPotBb.toFixed(2)} bb = OOP ${evSummary.oopEvBb.toFixed(2)} bb + IP ${evSummary.ipEvBb.toFixed(2)} bb + Rake ${expectedRakeBb.toFixed(2)} bb`}
                        instant
                      />
                    ) : (
                      <FactTile
                        label={t('strategy.solver.potLabel')}
                        value={rootPotBb}
                        decimals={2}
                        unit="bb"
                        derivation={`Pot ${rootPotBb.toFixed(2)} bb = OOP ${evSummary.oopEvBb.toFixed(2)} bb + IP ${evSummary.ipEvBb.toFixed(2)} bb`}
                        instant
                      />
                    )}
                    {evSummary.riverCardsEvaluated ? (
                      <FactTile label={t('strategy.solver.riversEvaluatedLabel')} value={evSummary.riverCardsEvaluated} instant />
                    ) : null}
                  </FactTileRow>
                );
              })()}
            </Panel>
          </div>

          <div className={styles.colStack}>
            <TeacherStrip
              mood={solverTeacher.mood}
              accent={solverTeacher.accent}
              eyebrow={loc('Solver Teacher', 'Наставник · Солвер', 'מורה · סולבר')}
              message={solverTeacher.message}
              bullets={solverTeacher.bullets}
              compact
            />
            {quizStore.openSignal.value && quizStore.currentHandSignal.value ? (
              (() => {
                const hand = quizStore.currentHandSignal.value!;
                const ans = quizStore.currentAnswerSignal.value;
                const totalHands = quizStore.handsSignal.value.length;
                const isDone = quizStore.isCompleteSignal.value;
                const domFreq = Math.round(
                  (hand.options.find((o) => o.label === hand.bestActionLabel)?.frequency ?? 0.5) * 100,
                );
                const why = explainHandClassDecision({
                  handClass: hand.handClass,
                  position: hand.actorLabel,
                  stackBb: hand.stackBb,
                  dominantAction: hand.bestActionLabel,
                  dominantPct: domFreq,
                  isCloseCall: hand.isCloseCall,
                  street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                });
                return (
                  <Panel
                    title={t('strategy.solver.quiz.title')}
                    tier={{
                      tier: 'estimated',
                      detail: t('strategy.solver.quiz.progress', {
                        current: formatNumber(hand.index + 1),
                        total: formatNumber(totalHands),
                      }),
                    }}
                  >
                    <div className={styles.rulesBar}>
                      <div className={styles.chipGroup}>
                        <Chip>{hand.actorLabel}</Chip>
                        <Chip>
                          <PokerNotation>{`${hand.potBb} bb · ${hand.stackBb} bb`}</PokerNotation>
                        </Chip>
                        <Chip>{hand.lineSummary}</Chip>
                      </div>
                      <Button variant="secondary" onClick={() => quizStore.closeQuiz()}>
                        {t('strategy.solver.quiz.closeBtn')}
                      </Button>
                    </div>

                    <div className={styles.solverBoardRow}>
                      <div className={styles.solverFeltStrip}>
                        {hand.board.map((c, idx) => (
                          <PlayingCard key={`quiz-board-${idx}-${c}`} card={c} size="small" />
                        ))}
                      </div>
                      <div className={styles.solverFeltStrip}>
                        <PlayingCard card={hand.cards[0]} size="small" />
                        <PlayingCard card={hand.cards[1]} size="small" />
                      </div>
                    </div>

                    <PanelSection label={t('strategy.solver.actionsHeading')}>
                      <div className={styles.chipGroup}>
                        {hand.options.map((opt) => (
                          <Button
                            key={`quiz-opt-${opt.label}`}
                            variant={ans?.chosenLabel === opt.label ? 'primary' : 'secondary'}
                            disabled={ans !== null}
                            onClick={() => {
                              playTableSound(
                                opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                              );
                              quizStore.submitChoice(opt.label);
                            }}
                          >
                            {localizeSolverLabel(opt.label)}
                          </Button>
                        ))}
                      </div>
                    </PanelSection>

                    {ans && (
                      <PanelSection
                        label={
                          ans.isAligned
                            ? t('strategy.solver.quiz.aligned')
                            : t('strategy.solver.quiz.offMix')
                        }
                      >
                        <div className={styles.chipGroup}>
                          {ans.evLossBb !== null && (
                            <Chip>
                              <PokerNotation>
                                {t('strategy.solver.quiz.evLoss', {
                                  loss: formatNumber(ans.evLossBb, { maximumFractionDigits: 2 }),
                                })}
                              </PokerNotation>
                            </Chip>
                          )}
                          {hand.options
                            .filter((o) => o.frequency >= 0.01 || o.label === ans.chosenLabel)
                            .map((o) => (
                              <Chip key={`quiz-mix-${o.label}`}>
                                {`${localizeSolverLabel(o.label)} ${formatNumber(Math.round(o.frequency * 100))}%${o.evBb !== null ? ` (${o.evBb} bb)` : ''}`}
                              </Chip>
                            ))}
                        </div>
                        <p className={styles.panelDesc}>
                          {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                        </p>
                        {!isDone ? (
                          <Button variant="primary" onClick={() => quizStore.nextHand()}>
                            {t('strategy.solver.quiz.nextBtn')}
                          </Button>
                        ) : (
                          <div className={styles.colStack}>
                            <FactTileRow>
                              <FactTile
                                label={t('strategy.solver.quiz.completeTitle')}
                                value={quizStore.alignedCountSignal.value}
                                unit={`/ ${totalHands}`}
                                instant
                              />
                              <FactTile
                                label={t('strategy.solver.quiz.totalLoss')}
                                value={quizStore.totalEvLossBbSignal.value}
                                decimals={2}
                                unit="bb"
                                instant
                              />
                            </FactTileRow>
                            <div className={styles.rulesControls}>
                              <Button variant="primary" onClick={() => quizStore.restartWithNewSeed()}>
                                {t('strategy.solver.quiz.newRunBtn')}
                              </Button>
                              <Button variant="secondary" onClick={() => quizStore.closeQuiz()}>
                                {t('strategy.solver.quiz.closeBtn')}
                              </Button>
                            </div>
                          </div>
                        )}
                      </PanelSection>
                    )}
                  </Panel>
                );
              })()
            ) : inspection ? (
              <Panel
                title={t('strategy.solver.explorerHeading')}
                tier={{
                  tier: 'estimated',
                  detail: evSummary?.abstractionLabel ?? 'River · DCFR',
                }}
              >
                <div className={styles.rulesBar}>
                  <div className={styles.chipGroup}>
                    {nodePath.map((step, idx) => (
                      <ChipButton
                        key={`path-${step.nodeId}-${idx}`}
                        selected={idx === nodePath.length - 1}
                        onToggle={() => void solver.navigateToBreadcrumb(idx)}
                      >
                        {localizeSolverLabel(step.label)}
                      </ChipButton>
                    ))}
                  </div>
                  <div className={styles.chipGroup}>
                    <Button
                      variant="primary"
                      onClick={() => {
                        playTableSound('card');
                        quizStore.startNodeQuiz({
                          inspection,
                          board,
                          potBb: inspection.potBb || solver.potBbSignal.value,
                          stackBb: solver.effectiveStackBbSignal.value,
                          lineSummary: nodePath.map((s) => localizeSolverLabel(s.label)).join(' -> '),
                        });
                      }}
                    >
                      {t('strategy.solver.quiz.launchBtn')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        playTableSound('card');
                        void import('../../../domain/training').then((m) => {
                          m.queueSandboxSpot({
                            handClass: selectedHandClass ?? 'AKs',
                            board: [...board],
                            potBb: inspection.potBb || solver.potBbSignal.value,
                            stackBb: solver.effectiveStackBbSignal.value,
                            position: inspection.player === 0 ? 'BB' : 'BTN',
                          });
                          m.getSharedTrainingStore().setActiveView('sandbox');
                          navigateTo('training');
                        });
                      }}
                    >
                      Play this spot
                    </Button>
                    <ChipButton
                      selected={nodeLockOpen || nodeLocks.length > 0}
                      onToggle={() => setNodeLockOpen((v) => !v)}
                    >
                      {nodeLocks.length > 0
                        ? `Node Lock (${nodeLocks.length})`
                        : nodeLockOpen
                          ? 'Hide Node Lock'
                          : 'Node Lock & Exploit'}
                    </ChipButton>
                  </div>
                </div>

                <PanelSection label={t('strategy.solver.actionsHeading')}>
                  {(() => {
                    const sorted = [...inspection.actions].sort((a, b) => b.frequency - a.frequency);
                    const top = sorted[0];
                    const second = sorted[1];
                    const actor = seatRoleLabel(inspection.player === 0 ? 'oop' : 'ip');
                    const hit = solver.getRangeHitComparison();
                    const nutNote =
                      hit && Math.abs(hit.oop.twoPairPlusPct - hit.ip.twoPairPlusPct) >= 4
                        ? hit.oop.twoPairPlusPct > hit.ip.twoPairPlusPct
                          ? loc(
                              ` ${seatRoleLabel('oop')} holds more strong hands (${formatNumber(hit.oop.twoPairPlusPct)}% vs ${formatNumber(hit.ip.twoPairPlusPct)}% 2P+).`,
                              ` ${seatRoleLabel('oop')} имеет больше сильных рук (${formatNumber(hit.oop.twoPairPlusPct)}% против ${formatNumber(hit.ip.twoPairPlusPct)}% 2П+).`,
                              ` ל-${seatRoleLabel('oop')} יש יותר ידיים חזקות (${formatNumber(hit.oop.twoPairPlusPct)}% לעומת ${formatNumber(hit.ip.twoPairPlusPct)}% 2P+).`,
                            )
                          : loc(
                              ` ${seatRoleLabel('ip')} holds more strong hands (${formatNumber(hit.ip.twoPairPlusPct)}% vs ${formatNumber(hit.oop.twoPairPlusPct)}% 2P+).`,
                              ` ${seatRoleLabel('ip')} имеет больше сильных рук (${formatNumber(hit.ip.twoPairPlusPct)}% против ${formatNumber(hit.oop.twoPairPlusPct)}% 2П+).`,
                              ` ל-${seatRoleLabel('ip')} יש יותר ידיים חזקות (${formatNumber(hit.ip.twoPairPlusPct)}% לעומת ${formatNumber(hit.oop.twoPairPlusPct)}% 2P+).`,
                            )
                        : '';
                    const topLabel = localizeSolverLabel(top?.label ?? '');
                    const topPctStr = formatNumber(Math.round((top?.frequency ?? 0) * 100));
                    const secondLabel = localizeSolverLabel(second?.label ?? '');
                    const secondPctStr = formatNumber(Math.round((second?.frequency ?? 0) * 100));
                    const headline = top
                      ? top.frequency >= 0.65
                        ? loc(
                            `${actor} leans heavily on ${topLabel} (${topPctStr}%).${nutNote}`,
                            `${actor} в основном выбирает ${topLabel} (${topPctStr}%).${nutNote}`,
                            `${actor} נוטה חזק ל-${topLabel} (${topPctStr}%).${nutNote}`,
                          )
                        : second && second.frequency >= 0.15
                          ? loc(
                              `${actor} mixes ${topLabel} (${topPctStr}%) and ${secondLabel} (${secondPctStr}%).${nutNote}`,
                              `${actor} миксует ${topLabel} (${topPctStr}%) и ${secondLabel} (${secondPctStr}%).${nutNote}`,
                              `${actor} מערבב ${topLabel} (${topPctStr}%) ו-${secondLabel} (${secondPctStr}%).${nutNote}`,
                            )
                          : loc(
                              `${actor} favors ${topLabel} (${topPctStr}%).${nutNote}`,
                              `${actor} чаще выбирает ${topLabel} (${topPctStr}%).${nutNote}`,
                              `${actor} מעדיף ${topLabel} (${topPctStr}%).${nutNote}`,
                            )
                      : '';
                    return headline ? (
                      <div className={styles.solverCoachBanner}>
                        <Lamp size={28} mood="speaking" />
                        <p className={styles.solverCoachText}>{headline}</p>
                      </div>
                    ) : null;
                  })()}
                  <MixBar
                    wipeKey={inspection.nodeId}
                    segments={inspection.actions
                      .filter((act) => act.frequency > 0.005)
                      .map((act, idx): MixSegment => {
                        const tone: MixSegmentTone =
                          act.kind === 'fold'
                            ? 'fold'
                            : act.kind === 'check' || act.kind === 'call'
                              ? 'call'
                              : act.kind === 'all_in'
                                ? 'raise3'
                                : idx <= 1
                                  ? 'raise1'
                                  : 'raise2';
                        const pct = Math.round(act.frequency * 100);
                        return {
                          id: `solver-mix-${act.actionIndex}`,
                          pct: act.frequency * 100,
                          label: `${localizeSolverLabel(act.label)} ${pct}%`,
                          tone,
                        };
                      })}
                  />
                  <div className={styles.chipGroup}>
                    {inspection.actions.map((act) => (
                      <Button
                        key={`act-${act.actionIndex}`}
                        variant="secondary"
                        disabled={act.isTerminal}
                        onClick={() => void solver.navigateToChild(act.actionIndex)}
                      >
                        {`${localizeSolverLabel(act.label)}: ${formatNumber(Math.round(act.frequency * 100))}%`}
                      </Button>
                    ))}
                  </div>
                </PanelSection>

                {inspection && inspection.actions.length > 0 && (() => {
                  const sortedActs = [...inspection.actions].sort((a, b) => b.frequency - a.frequency);
                  const topAct = sortedActs[0]!;
                  const secondAct = sortedActs[1];
                  const potBbVal = solver.potBbSignal.value;
                  const stackBbVal = solver.effectiveStackBbSignal.value;
                  return (
                    <PanelSection label={loc('Ask the Teacher', 'Спросить тренера', 'שאל את המאמן')}>
                      <AskTeacherMenu
                        facts={{
                          street: street === 'flop' ? 'flop' : street === 'turn' ? 'turn' : 'river',
                          heroHand: selectedHandClass ?? (inspection.player === 0 ? 'OOP range' : 'IP range'),
                          potBb: potBbVal,
                          spr: potBbVal > 0 ? stackBbVal / potBbVal : undefined,
                          chosenAction: secondAct ? localizeSolverLabel(secondAct.label) : localizeSolverLabel(topAct.label),
                          bestAction: localizeSolverLabel(topAct.label),
                          evGapBb: 0,
                          measuredErrorBb: (evSummary?.exploitabilityPctPot ?? 0.5) * potBbVal * 0.01,
                          tier: street === 'river' || street === 'turn' ? 'verified' : 'estimated',
                          bestActionFreqPct: topAct.frequency * 100,
                        }}
                      />
                    </PanelSection>
                  );
                })()}

                {(nodeLockOpen || nodeLocks.length > 0) && (
                  <PanelSection label={t('strategy.solver.exploit.heading')}>
                  {exploitPreset !== 'gto' && (
                    <p className={styles.panelDesc}>
                      {exploitPreset === 'calling_station'
                        ? loc(
                            'Exploit note: against a calling station, cut pure bluffs and widen thin value bets because fold equity collapses.',
                            'Эксплойт: против коллера уберите чистые блефы и расширьте тонкое велью, так как фолд-эквити падает.',
                            'ניצול: מול קולינג סטיישן צמצם בלופים נקיים והרחב הימורי ערך דקים כי הפולד-אקוויטי נמוך.',
                          )
                        : exploitPreset === 'nit'
                          ? loc(
                              'Exploit note: against a tight player who over-folds, widen bluffs with key blockers and fold marginal bluff-catchers vs big bets.',
                              'Эксплойт: против нита расширьте блефы с ключевыми блокерами и чаще фолдите средние блеф-кетчеры против крупных ставок.',
                              'ניצול: מול שחקן הדוק הרחב בלופים עם בלוקרים מרכזיים וקפל יותר בלוף-קאצ׳רים גבוליים מול הימורים גדולים.',
                            )
                          : exploitPreset === 'maniac'
                            ? loc(
                                'Exploit note: against an overly aggressive opponent, trap more strong hands and call down wider with bluff-catchers.',
                                'Эксплойт: против агрессивного оппонента чаще слоуплейте сильные руки и шире коллируйте с блеф-кетчерами.',
                                'ניצול: מול יריב אגרסיבי מדי בצע יותר טראפינג עם ידיים חזקות והשווה רחב יותר עם בלוף-קאצ׳רים.',
                              )
                            : loc(
                                'Exploit note: tuned for a typical recreational pool that under-bluffs rivers and over-calls flops.',
                                'Эксплойт: подстройка под типичный рекреационный пул, который недоблефовывает ривер и перекалывает флоп.',
                                'ניצול: מותאם לפול חובבני טיפוסי שנוטה להשוות יותר מדי בפלופ ולבלף פחות מדי בריבר.',
                              )}
                    </p>
                  )}
                  <div className={styles.chipGroup}>
                    {(
                      [
                        ['gto', 'strategy.solver.exploit.gto'],
                        ['realistic_rec', 'strategy.solver.exploit.realisticRec'],
                        ['calling_station', 'strategy.solver.exploit.station'],
                        ['nit', 'strategy.solver.exploit.nit'],
                        ['maniac', 'strategy.solver.exploit.maniac'],
                      ] as const
                    ).map(([pid, key]) => (
                      <ChipButton
                        key={pid}
                        selected={exploitPreset === pid}
                        onToggle={() => void solver.applyExploitPreset(pid as SolverExploitPresetId)}
                      >
                        {t(key)}
                      </ChipButton>
                    ))}
                    {nodeLocks.length > 0 && (
                      <Button variant="secondary" onClick={() => void solver.clearNodeLocks()}>
                        {t('strategy.solver.exploit.clear')}
                      </Button>
                    )}
                    {nodeLocks.length > 0 && baselineGtoEv && evSummary && (
                      <Chip>
                        <PokerNotation>
                          {t('strategy.solver.exploit.deltaEv', {
                            delta: `${evSummary.oopEvBb - baselineGtoEv.oopEvBb >= 0 ? '+' : ''}${formatNumber(Math.round((evSummary.oopEvBb - baselineGtoEv.oopEvBb) * 100) / 100)}`,
                          })}
                        </PokerNotation>
                      </Chip>
                    )}
                  </div>

                  <div className={styles.chipGroup}>
                    {(
                      [
                        ['all', 'strategy.solver.exploit.bucketAll'],
                        ['strong', 'strategy.solver.exploit.bucketStrong'],
                        ['medium', 'strategy.solver.exploit.bucketMedium'],
                        ['weak', 'strategy.solver.exploit.bucketWeak'],
                      ] as const
                    ).map(([bid, key]) => (
                      <ChipButton
                        key={bid}
                        selected={lockBucketScope === bid}
                        onToggle={() => {
                          solver.lockBucketScopeSignal.value = bid as SolverLockBucketScopeId;
                        }}
                      >
                        {t(key)}
                      </ChipButton>
                    ))}
                  </div>

                  <div className={styles.rulesControls}>
                    {inspection.actions.map((act, idx) => (
                      <Stepper
                        key={`lock-pct-${act.actionIndex}`}
                        label={localizeSolverLabel(act.label)}
                        ariaLabel={localizeSolverLabel(act.label)}
                        value={customLockPcts[idx] ?? Math.round(act.frequency * 100)}
                        onChange={(v) => {
                          setCustomLockPcts((prev) => {
                            const next = inspection.actions.map((a, i) => prev[i] ?? Math.round(a.frequency * 100));
                            next[idx] = v;
                            return next;
                          });
                        }}
                        min={0}
                        max={100}
                        step={5}
                        unit="%"
                      />
                    ))}
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const raw = inspection.actions.map((a, i) => customLockPcts[i] ?? Math.round(a.frequency * 100));
                        const total = raw.reduce((s, v) => s + Math.max(0, v), 0);
                        const weights =
                          total > 0
                            ? raw.map((v) => Math.max(0, v) / total)
                            : inspection.actions.map(() => 1 / Math.max(1, inspection.actions.length));
                        void solver.setCustomNodeLock(inspection.nodeId, weights, lockBucketScope);
                      }}
                    >
                      {t('strategy.solver.exploit.applyCustomBtn')}
                    </Button>
                  </div>
                  </PanelSection>
                )}

                <PanelSection label={t('strategy.solver.matrixHeading')}>
                  <div className={styles.rulesBar}>
                    <div className={styles.chipGroup}>
                      {(
                        [
                          ['all', 'strategy.solver.filter.all'],
                          ['bet_raise', 'strategy.solver.filter.betRaise'],
                          ['check_call', 'strategy.solver.filter.checkCall'],
                          ['fold', 'strategy.solver.filter.fold'],
                          ['close_calls', 'strategy.solver.filter.closeCalls'],
                        ] as const
                      ).map(([fid, key]) => (
                        <ChipButton
                          key={fid}
                          selected={matrixFilter === fid}
                          onToggle={() => {
                            solver.matrixFilterSignal.value = fid as SolverMatrixFilterId;
                          }}
                        >
                          {t(key)}
                        </ChipButton>
                      ))}
                      <ChipButton
                        selected={inRangeOnly}
                        onToggle={() => setInRangeOnly((prev) => !prev)}
                      >
                        {loc(
                          `In-range only (${cellMap.size})`,
                          `Только в диапазоне (${cellMap.size})`,
                          `בטווח בלבד (${cellMap.size})`,
                        )}
                      </ChipButton>
                    </div>
                    {canShowDiff && (
                      <SegmentedControl<SolverMatrixViewModeId>
                        ariaLabel={t('strategy.solver.matrixHeading')}
                        value={matrixViewMode}
                        onChange={(v) => {
                          solver.matrixViewModeSignal.value = v;
                        }}
                        options={[
                          { value: 'mix', label: t('strategy.solver.viewMode.mix') },
                          { value: 'diff_vs_gto', label: t('strategy.solver.viewMode.diffVsGto') },
                        ]}
                      />
                    )}
                  </div>

                  <div
                    dir="ltr"
                    onMouseOver={(e) => {
                      const targetEl = e.target as HTMLElement | null;
                      const cellBtn = targetEl?.closest('button, [role="gridcell"]') as HTMLElement | null;
                      if (!cellBtn) return;
                      const aria = cellBtn.getAttribute('aria-label') ?? '';
                      const ariaPrefix = aria.split(':')[0]?.trim() ?? '';
                      if (/^[AKQJT2-9]{2}[so]?$/.test(ariaPrefix)) {
                        if (hoveredHandClass !== ariaPrefix) setHoveredHandClass(ariaPrefix);
                      }
                    }}
                    onMouseLeave={() => setHoveredHandClass(null)}
                    onContextMenu={(e) => {
                      const targetEl = e.target as HTMLElement | null;
                      const cellBtn = targetEl?.closest('button, [role="gridcell"]') as HTMLElement | null;
                      let detected: string | null = cellBtn?.getAttribute('data-cell-id') ?? null;
                      if (!detected && cellBtn) {
                        const aria = cellBtn.getAttribute('aria-label') ?? '';
                        const ariaPrefix = aria.split(':')[0]?.trim() ?? '';
                        if (/^[AKQJT2-9]{2}[so]?$/.test(ariaPrefix)) {
                          detected = ariaPrefix;
                        }
                      }
                      if (!detected && cellBtn) {
                        const txt = cellBtn.textContent?.trim() ?? '';
                        const m = txt.match(/^([AKQJT2-9]{2}[so]?)/);
                        if (m?.[1]) detected = m[1];
                      }
                      const handClass = detected ?? selectedHandClass;
                      if (!handClass) return;
                      e.preventDefault();
                      solver.selectedHandClassSignal.value = handClass;
                      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
                      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
                      const x = Math.max(12, Math.min(e.clientX, vw - 230));
                      const y = Math.max(12, Math.min(e.clientY, vh - 170));
                      setMatrixMenu({ handClass, x, y });
                    }}
                  >
                    <HeatGrid
                      variant="matrix13"
                      ariaLabel={t('strategy.solver.matrixHeading')}
                      rows={gridRows}
                      activeId={selectedHandClass}
                      onActivateCell={(cell) => {
                        solver.selectedHandClassSignal.value = cell.id;
                        setMatrixMenu(null);
                      }}
                    />
                  </div>
                  {hoveredHandClass && (() => {
                    const hCell = cellMap.get(hoveredHandClass);
                    if (!hCell) return null;
                    const hCombos = inspection.combosByHandClass[hoveredHandClass] ?? [];
                    const suitCounts: Record<string, number> = { s: 0, h: 0, d: 0, c: 0 };
                    for (const bc of board) {
                      const s = bc.slice(-1).toLowerCase();
                      if (suitCounts[s] !== undefined) suitCounts[s] += 1;
                    }
                    const flushSuit = Object.entries(suitCounts).find(([, n]) => n >= 2)?.[0] ?? null;
                    const flushGlyph =
                      flushSuit === 's' ? '♠' : flushSuit === 'h' ? '♥' : flushSuit === 'd' ? '♦' : flushSuit === 'c' ? '♣' : null;
                    const mixSummary = Object.entries(hCell.actionFrequencies)
                      .filter(([, f]) => f >= 0.02)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 3)
                      .map(([lbl, f]) => `${localizeSolverLabel(lbl)} ${Math.round(f * 100)}%`)
                      .join(' · ');
                    return (
                      <div className={styles.rulesBar} role="status" aria-live="polite">
                        <div className={styles.chipGroup}>
                          <Chip>
                            <PokerNotation>{`X-Ray · ${hCell.handClass}`}</PokerNotation>
                          </Chip>
                          <Chip>
                            <PokerNotation>{`EV ${hCell.evBb} bb`}</PokerNotation>
                          </Chip>
                          <Chip>{mixSummary}</Chip>
                          {flushSuit && flushGlyph && hCombos.some((c) => c.cards.some((card) => card.endsWith(flushSuit))) && (
                            <Chip>
                              {loc(
                                `Blocks ${flushGlyph} flush`,
                                `Блокирует ${flushGlyph} флеш`,
                                `חוסם פלאש ${flushGlyph}`,
                              )}
                            </Chip>
                          )}
                          <Chip>
                            <PokerNotation>{`${hCombos.length} combos`}</PokerNotation>
                          </Chip>
                        </div>
                      </div>
                    );
                  })()}
                  {matrixMenuFeedback && (
                    <p className={styles.matrixContextFeedback} role="status">
                      {matrixMenuFeedback}
                    </p>
                  )}
                </PanelSection>

                {selectedCellSummary && (
                  <PanelSection label={t('strategy.solver.comboInspectorHeading', { hand: selectedCellSummary.handClass })}>
                    <div className={styles.chipGroup}>
                      <Chip>
                        <PokerNotation>{`EV ${selectedCellSummary.evBb} bb`}</PokerNotation>
                      </Chip>
                      {selectedCellSummary.isCloseCall && (
                        <Chip>{t('strategy.solver.closeCallBadge')}</Chip>
                      )}
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const domFreq = Math.round(
                            (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
                          );
                          const why = explainHandClassDecision({
                            handClass: selectedCellSummary.handClass,
                            position: inspection.player === 0 ? 'OOP' : 'IP',
                            stackBb: solver.effectiveStackBbSignal.value,
                            dominantAction: selectedCellSummary.dominantActionLabel,
                            dominantPct: domFreq,
                            isCloseCall: selectedCellSummary.isCloseCall,
                            street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                          });
                          addPinnedNote({
                            title: `${selectedCellSummary.handClass} · ${board.join(' ')}`,
                            body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                            sourceRoom: 'solver',
                            handClass: selectedCellSummary.handClass,
                          });
                        }}
                      >
                        {t('pinboard.pinBtn')}
                      </Button>
                    </div>
                    {(() => {
                      const domFreq = Math.round(
                        (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
                      );
                      const why = explainHandClassDecision({
                        handClass: selectedCellSummary.handClass,
                        position: inspection.player === 0 ? 'OOP' : 'IP',
                        stackBb: solver.effectiveStackBbSignal.value,
                        dominantAction: selectedCellSummary.dominantActionLabel,
                        dominantPct: domFreq,
                        isCloseCall: selectedCellSummary.isCloseCall,
                        street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                      });
                      return (
                        <p className={styles.panelDesc}>
                          {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                        </p>
                      );
                    })()}
                    <div className={styles.colStack}>
                      {(() => {
                        const grouped = new Map<
                          string,
                          {
                            readonly cardsList: string[];
                            readonly evBb: number;
                            readonly isCloseCall: boolean;
                            readonly mixText: string;
                          }
                        >();
                        for (const c of selectedCellCombos) {
                          const mixText = Object.entries(c.actionFrequencies)
                            .filter(([, f]) => f > 0.01)
                            .map(
                              ([lbl, f]) =>
                                `${localizeSolverLabel(lbl)} ${formatNumber(Math.round(f * 100))}%`,
                            )
                            .join(' · ');
                          const key = `${c.evBb.toFixed(2)}|${mixText}|${c.isCloseCall ? 1 : 0}`;
                          const existing = grouped.get(key);
                          const glyph = c.cards.map(formatCardGlyph).join('');
                          if (existing) {
                            existing.cardsList.push(glyph);
                          } else {
                            grouped.set(key, {
                              cardsList: [glyph],
                              evBb: c.evBb,
                              isCloseCall: c.isCloseCall,
                              mixText,
                            });
                          }
                        }
                        return [...grouped.entries()].map(([key, g]) => (
                          <div key={key} className={styles.rulesBar}>
                            <PokerNotation>
                              {`${g.cardsList.join(' ')} · EV ${g.evBb}bb${g.isCloseCall ? ' (~)' : ''}`}
                            </PokerNotation>
                            {g.mixText}
                          </div>
                        ));
                      })()}
                    </div>
                  </PanelSection>
                )}

                {board.length === 4 && (
                  <PanelSection
                    label={loc(
                      'River explorer ribbon (click any card to solve river)',
                      'Лента риверов (нажмите на карту для расчёта)',
                      'סרט ריברים (לחץ על קלף לפתרון ריבר)',
                    )}
                  >
                    <div className={styles.chipGroup} dir="ltr">
                      {RANKS_DESC.flatMap((r) =>
                        (['s', 'h', 'd', 'c'] as const).map((s) => `${r}${s}`),
                      )
                        .filter((c) => !deadCards.includes(c))
                        .map((card) => (
                          <ChipButton
                            key={`ribbon-${card}`}
                            selected={false}
                            onToggle={() => solver.openRiverRunout(card)}
                          >
                            <PokerNotation>{formatCardGlyph(card)}</PokerNotation>
                          </ChipButton>
                        ))}
                    </div>
                  </PanelSection>
                )}

                {evSummary?.riverRunouts && evSummary.riverRunouts.length > 0 && (
                  <PanelSection label={t('strategy.solver.runoutImpactHeading')}>
                    <div className={styles.colStack}>
                      {evSummary.riverRunouts.slice(0, 6).map((r) => (
                        <div key={`runout-${r.riverCard}`} className={styles.rulesBar}>
                          <PokerNotation>
                            {`${formatCardGlyph(r.riverCard)} · OOP ${r.oopEvBb} bb (${r.oopDeltaBb >= 0 ? '+' : ''}${r.oopDeltaBb} bb)`}
                          </PokerNotation>
                          <Button
                            variant="secondary"
                            onClick={() => solver.openRiverRunout(r.riverCard)}
                          >
                            {t('strategy.solver.openRiverBtn')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </PanelSection>
                )}
              </Panel>
            ) : evSummary?.turnRootActions ? (
              <Panel
                title={t('strategy.solver.explorerHeading')}
                tier={{ tier: 'estimated', detail: evSummary.abstractionLabel }}
              >
                <PanelSection label={t('strategy.solver.oopRootHeading')}>
                  <div className={styles.chipGroup}>
                    {evSummary.turnRootActions.map((act) => (
                      <Chip key={`turn-${act.actionLabel}`}>
                        {`${localizeSolverLabel(act.actionLabel)}: ${formatNumber(Math.round(act.frequency * 100))}%`}
                      </Chip>
                    ))}
                  </div>
                </PanelSection>
              </Panel>
            ) : (
              activePilotSpot && (
                <Panel
                  title={t('strategy.solver.heading')}
                  tier={{
                    tier: 'estimated',
                    detail: t('strategy.solver.tierDetail', {
                      pct: formatNumber(activePilotSpot.exploitabilityPctPot, { maximumFractionDigits: 2 }),
                    }),
                  }}
                >
                  <div className={styles.chipGroup}>
                    {SOLVED_PILOT_SPOTS.map((spot) => (
                      <ChipButton
                        key={spot.spotId}
                        selected={spot.spotId === activePilotSpot.spotId}
                        onToggle={() => setSelectedSpotId(spot.spotId)}
                      >
                        <PokerNotation>{spot.board.map(formatCardGlyph).join(' ')}</PokerNotation>
                      </ChipButton>
                    ))}
                  </div>
                  <p className={styles.panelDesc}>{activePilotSpot.abstractionLabel}</p>
                  <FactTileRow columns={3}>
                    <FactTile label={t('strategy.solver.potLabel')} value={activePilotSpot.potBb} unit="bb" instant />
                    <FactTile label={t('strategy.solver.oopEvLabel')} value={activePilotSpot.oopEvBb} decimals={2} unit="bb" instant />
                    <FactTile label={t('strategy.solver.ipEvLabel')} value={activePilotSpot.ipEvBb} decimals={2} unit="bb" instant />
                  </FactTileRow>
                  {(() => {
                    const eqr = lookupPreflopEqrSpot(solver.rakePctSignal.value);
                    return (
                      <PanelSection label={<PokerTerm term="eqr">{t('strategy.solver.eqrHeading')}</PokerTerm>}>
                        <p className={styles.panelDesc}>{eqr.label}</p>
                        <div className={styles.chipGroup}>
                          <Chip>
                            {t('strategy.solver.eqrSummary', {
                              openPct: formatNumber(eqr.ipOpenPct),
                              callPct: formatNumber(eqr.oopCallPct),
                              threeBetPct: formatNumber(eqr.oopThreeBetPct),
                            })}
                          </Chip>
                        </div>
                      </PanelSection>
                    );
                  })()}
                  {(() => {
                    const hit = solver.getRangeHitComparison();
                    const potVal = Math.max(1, solver.potBbSignal.value);
                    const sprVal = solver.effectiveStackBbSignal.value / potVal;
                    return (
                      <PanelSection
                        label={
                          <PokerTerm term="nut_advantage">
                            {loc('Pre-solve range & pot geometry', 'Геометрия диапазонов и банка', 'גיאומטריית טווחים וקופה')}
                          </PokerTerm>
                        }
                      >
                    <FactTileRow columns={2}>
                      <FactTile label={t('strategy.solver.stackLabel')} value={solver.effectiveStackBbSignal.value} unit="bb" instant />
                      <FactTile
                        label={<PokerTerm term="spr">SPR</PokerTerm>}
                        value={sprVal}
                        decimals={1}
                        instant
                      />
                    </FactTileRow>
                        {hit && (
                          <div className={styles.rangeCompareStack}>
                            {[
                              {
                                label: loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)'),
                                strong: hit.oop.twoPairPlusPct,
                                mid: hit.oop.onePairPct,
                              },
                              {
                                label: loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)'),
                                strong: hit.ip.twoPairPlusPct,
                                mid: hit.ip.onePairPct,
                              },
                            ].map((row) => {
                              const air = Math.max(0, 100 - row.strong - row.mid);
                              return (
                                <div key={row.label} className={styles.rangeCompareRow}>
                                  <div className={styles.rangeCompareHead}>
                                    <span>{row.label}</span>
                                    <PokerNotation>
                                      {`2P+ ${Math.round(row.strong)}% · 1P ${Math.round(row.mid)}% · Air ${Math.round(air)}%`}
                                    </PokerNotation>
                                  </div>
                                  <div className={styles.rangeCompareTrack} aria-hidden="true">
                                    <span className={styles.rangeSegStrong} style={{ inlineSize: `${row.strong}%` }} />
                                    <span className={styles.rangeSegMid} style={{ inlineSize: `${row.mid}%` }} />
                                    <span className={styles.rangeSegAir} style={{ inlineSize: `${air}%` }} />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </PanelSection>
                    );
                  })()}
                </Panel>
              )
            )}
          </div>
        </div>
      ) : subTab === 'icm_mw' ? (
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            <Panel
              title={
                <PokerTerm term="icm">
                  {loc('Exact River ICM Solver (Malmuth-Harville)', 'Точный ICM-солвер ривера', 'סולבר ICM מדויק לריבר')}
                </PokerTerm>
              }
              tier={{
                tier: 'exact',
                detail: icmResult
                  ? `NashConv ${formatNumber(icmResult.nashConvPctAllInSwing, { maximumFractionDigits: 3 })}% swing`
                  : 'General-sum $EV',
              }}
            >
              <p className={styles.panelDesc}>
                4-player bubble (payouts 50 / 30 / 20, other stacks 12 bb & 30 bb) on K♠ Q♦ 7♣ 2♥ 4♠
              </p>
              <div className={styles.rangeCompareStack}>
                <div className={styles.rangeCompareHead}>
                  <span>{loc('Prize pool payout split', 'Распределение призовых', 'חלוקת פרסים')}</span>
                  <PokerNotation>1st 50% · 2nd 30% · 3rd 20% · 4th 0%</PokerNotation>
                </div>
                <div className={styles.payoutBar} aria-hidden="true">
                  <span className={styles.payoutFirst} style={{ inlineSize: '50%' }} />
                  <span className={styles.payoutSecond} style={{ inlineSize: '30%' }} />
                  <span className={styles.payoutThird} style={{ inlineSize: '20%' }} />
                  <span className={styles.payoutBubble} style={{ inlineSize: '8%' }} />
                </div>
                {(() => {
                  const totalChips = Math.max(1, icmStackOop + icmStackIp + 12 + 30);
                  return (
                    <div className={styles.chipGroup}>
                      <Chip>
                        <PokerNotation>
                          {`${loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}: ${Math.round((icmStackOop / totalChips) * 100)}% chips`}
                        </PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>
                          {`${loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}: ${Math.round((icmStackIp / totalChips) * 100)}% chips`}
                        </PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>{`Pot ${icmPotBb} bb · SPR ${(Math.min(icmStackOop, icmStackIp) / Math.max(1, icmPotBb)).toFixed(1)}`}</PokerNotation>
                      </Chip>
                    </div>
                  );
                })()}
              </div>
              <div className={styles.rulesControls}>
                <Stepper
                  label={loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}
                  ariaLabel="OOP stack"
                  value={icmStackOop}
                  onChange={setIcmStackOop}
                  min={5}
                  max={100}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label={loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}
                  ariaLabel="IP stack"
                  value={icmStackIp}
                  onChange={setIcmStackIp}
                  min={5}
                  max={100}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label="Pot"
                  ariaLabel="ICM pot"
                  value={icmPotBb}
                  onChange={setIcmPotBb}
                  min={2}
                  max={60}
                  step={2}
                  unit="bb"
                />
                <Button
                  variant="primary"
                  onClick={() => {
                    playTableSound('chip');
                    const eff = Math.min(icmStackOop, icmStackIp);
                    const res = solveRiverSubgameExactIcm(
                      {
                        spotId: 'ui-river-icm-bubble',
                        board: ['Ks', 'Qd', '7c', '2h', '4s'],
                        potBb: icmPotBb,
                        effectiveStackBb: eff,
                        oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs', '98s']),
                        ipRangeByCombo: expandHandClassesToComboMap(['AA', 'AQo', '87s']),
                        betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
                      },
                      {
                        stacksBb: [icmStackOop, icmStackIp, 12, 30],
                        oopSeatIndex: 0,
                        ipSeatIndex: 1,
                        payouts: [50, 30, 20],
                      },
                      { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 },
                    );
                    setIcmResult(res);
                  }}
                >
                  Solve Exact ICM
                </Button>
              </div>

              {icmResult && (
                <>
                  <PanelSection label={loc('First (OOP) Root ICM Mix', 'Микс первого (OOP) по ICM', 'מיקס ראשון (OOP) לפי ICM')}>
                    <MixBar
                      wipeKey={Math.round(icmResult.oopEvPrize * 1000)}
                      segments={icmResult.rootActions
                        .filter((a) => a.frequency > 0.005)
                        .map((a, idx): MixSegment => ({
                          id: `icm-act-${idx}`,
                          pct: a.frequency * 100,
                          label: `${localizeSolverLabel(a.label)} ${formatNumber(Math.round(a.frequency * 100))}%`,
                          tone:
                            a.label === 'Check'
                              ? 'call'
                              : a.label === 'All-in'
                                ? 'raise3'
                                : idx <= 1
                                  ? 'raise1'
                                  : 'raise2',
                        }))}
                    />
                  </PanelSection>
                  <FactTileRow columns={3}>
                    <FactTile label={loc('First (OOP) $EV', 'Первый (OOP) $EV', 'ראשון (OOP) $EV')} value={icmResult.oopEvPrize} decimals={2} unit="$" instant />
                    <FactTile label={loc('Last (IP) $EV', 'Последний (IP) $EV', 'אחרון (IP) $EV')} value={icmResult.ipEvPrize} decimals={2} unit="$" instant />
                    <FactTile
                      label="NashConv (% swing)"
                      value={icmResult.nashConvPctAllInSwing}
                      decimals={3}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                </>
              )}
            </Panel>
          </div>

          <div className={styles.colStack}>
            {(() => {
              const mw = computeMultiwayFixedResponseBetEv({
                potBb: mwPotBb,
                betBb: mwBetBb,
                playersInPot: mwPlayers,
                heroEquityVsAll: mwEqAll / 100,
                heroEquityVsOneCaller: mwEqOne / 100,
                checkRealization: 1.0,
              });
              return (
                <Panel
                  title={
                    <PokerTerm term="mdf">
                      {loc('Multiway Fixed-Response Best Response', 'Мультипот: Best Response (MDF)', 'מולטי-וויי: תגובת נגד ו-MDF')}
                    </PokerTerm>
                  }
                  tier={{ tier: 'estimated', detail: 'One-street binomial BR (shared MDF)' }}
                >
                  <div className={styles.rulesControls}>
                    <Stepper
                      label="Players"
                      ariaLabel="Players in pot"
                      value={mwPlayers}
                      onChange={setMwPlayers}
                      min={2}
                      max={6}
                      step={1}
                    />
                    <Stepper
                      label="Pot"
                      ariaLabel="Multiway pot"
                      value={mwPotBb}
                      onChange={setMwPotBb}
                      min={2}
                      max={100}
                      step={1}
                      unit="bb"
                    />
                    <Stepper
                      label="Bet"
                      ariaLabel="Multiway bet"
                      value={mwBetBb}
                      onChange={setMwBetBb}
                      min={1}
                      max={100}
                      step={0.5}
                      unit="bb"
                    />
                    <Stepper
                      label="Eq vs all"
                      ariaLabel="Hero equity vs all defenders"
                      value={mwEqAll}
                      onChange={setMwEqAll}
                      min={5}
                      max={95}
                      step={1}
                      unit="%"
                    />
                    <Stepper
                      label="Eq vs 1 caller"
                      ariaLabel="Hero equity vs continuing defender"
                      value={mwEqOne}
                      onChange={setMwEqOne}
                      min={5}
                      max={95}
                      step={1}
                      unit="%"
                    />
                  </div>
                  <div className={styles.solverCoachBanner}>
                    <Lamp size={28} mood={mw.recommendedAction === 'bet' ? 'approving' : 'thinking'} />
                    <p className={styles.solverCoachText}>
                      {mw.recommendedAction === 'bet'
                        ? `Betting wins +${formatNumber(mw.evDeltaBb, { maximumFractionDigits: 2 })} bb over checking (${formatNumber(Math.round(mw.foldAllProb * 100))}% fold-all, ${formatNumber(Math.round(mw.sharedMdfPerDefender * 100))}% shared MDF/defender).`
                        : `Checking beats betting by ${formatNumber(Math.abs(mw.evDeltaBb), { maximumFractionDigits: 2 })} bb (${formatNumber(Math.round(mw.foldAllProb * 100))}% fold-all against ${mwPlayers - 1} defenders).`}
                    </p>
                  </div>
                  <FactTileRow columns={3}>
                    <FactTile label="EV(Bet)" value={mw.evBetBb} decimals={2} unit="bb" instant />
                    <FactTile label="EV(Check)" value={mw.evCheckBb} decimals={2} unit="bb" instant />
                    <FactTile
                      label={<PokerTerm term="mdf">{loc('Shared MDF', 'Общий MDF', 'MDF משותף')}</PokerTerm>}
                      value={mw.sharedMdfPerDefender * 100}
                      decimals={1}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                </Panel>
              );
            })()}
          </div>
        </div>
      ) : (
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            <Panel
              title={t('strategy.postflop.heading')}
              tier={{ tier: 'estimated', detail: t('strategy.postflop.tierDetail') }}
            >
              <div className={styles.rulesControls}>
                <SegmentedControl<PostflopRuleTextureId>
                  ariaLabel={t('strategy.postflop.textureAria')}
                  value={selectedTexture}
                  onChange={(val) => setSelectedTexture(val)}
                  options={POSTFLOP_RULE_TEXTURES.map((tex) => ({
                    value: tex,
                    label: t(`training.drill.texture.${tex}` as 'training.drill.texture.dry'),
                  }))}
                />
                {onDrillTexture && (
                  <Button variant="secondary" onClick={() => onDrillTexture(selectedTexture)}>
                    {t('strategy.postflop.drillTextureBtn')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => resetPostflopPlaybook()}>
                  {t('strategy.postflop.resetBtn')}
                </Button>
              </div>

              <div className={styles.colStack}>
                {POSTFLOP_RULE_LINES.map((lineId) => {
                  const rule = getPostflopRule(selectedTexture, lineId);
                  return (
                    <PanelSection
                      key={`${selectedTexture}-${lineId}`}
                      label={t(`strategy.postflop.line.${lineId}` as 'strategy.postflop.line.flop_cbet_ip')}
                    >
                      <div className={styles.rulesControls}>
                        <Stepper
                          label={t('strategy.postflop.targetFreqLabel')}
                          ariaLabel={t('strategy.postflop.targetFreqLabel')}
                          value={rule.targetFreqPct}
                          onChange={(pct) => updatePostflopRule(selectedTexture, lineId, { targetFreqPct: pct })}
                          min={0}
                          max={100}
                          step={5}
                          unit="%"
                        />
                        <div className={styles.chipGroup}>
                          {SIZE_PRESETS.map((sz) => (
                            <ChipButton
                              key={sz}
                              selected={rule.sizeLabel === sz}
                              onToggle={() => updatePostflopRule(selectedTexture, lineId, { sizeLabel: sz })}
                            >
                              <PokerNotation>{sz}</PokerNotation>
                            </ChipButton>
                          ))}
                        </div>
                      </div>
                      <TextField
                        ariaLabel={t('strategy.postflop.noteLabel')}
                        value={rule.note}
                        placeholder={t('strategy.postflop.notePlaceholder')}
                        onValueChange={(nextNote: string) =>
                          updatePostflopRule(selectedTexture, lineId, { note: nextNote })
                        }
                      />
                    </PanelSection>
                  );
                })}
              </div>
            </Panel>
          </div>

          <div className={styles.colStack}>
            <Panel
              title={<PokerTerm term="node_lock">{t('strategy.tester.heading')}</PokerTerm>}
              tier={{
                tier: 'estimated',
                detail: testReport
                  ? t('strategy.tester.tierRan', { ms: formatNumber(testReport.elapsedMs) })
                  : t('strategy.tester.tierIdle'),
              }}
            >
              <p className={styles.panelDesc}>{t('strategy.tester.subtitle')}</p>
              <div className={styles.chipGroup}>
                {(
                  [
                    ['realistic_rec', 'strategy.solver.exploit.realisticRec'],
                    ['gto', 'strategy.solver.exploit.gto'],
                    ['calling_station', 'strategy.solver.exploit.station'],
                    ['nit', 'strategy.solver.exploit.nit'],
                    ['maniac', 'strategy.solver.exploit.maniac'],
                  ] as const
                ).map(([oid, key]) => (
                  <ChipButton
                    key={`test-opp-${oid}`}
                    selected={testOpponent === oid}
                    onToggle={() => setTestOpponent(oid as StrategyTestOpponentId)}
                  >
                    {t(key)}
                  </ChipButton>
                ))}
              </div>
              <div className={styles.rulesControls}>
                <Button
                  variant="primary"
                  onClick={() => {
                    playTableSound('confirm');
                    setTestReport(runStrategyPlaybookTest(testOpponent));
                  }}
                >
                  {t('strategy.tester.runBtn')}
                </Button>
              </div>

              {testReport && (
                <div className={styles.colStack}>
                  <FactTileRow>
                    <FactTile
                      label={t('strategy.tester.totalLossLabel')}
                      value={testReport.totalEvLossVsGtoBb}
                      decimals={2}
                      unit="bb"
                      instant
                    />
                    <FactTile
                      label={t('strategy.tester.avgBb100Label')}
                      value={testReport.avgEvLossBb100}
                      decimals={1}
                      unit="bb/100"
                      instant
                    />
                  </FactTileRow>

                  <PanelSection label={t('strategy.tester.topLeaksHeading')}>
                    <div className={styles.colStack}>
                      {testReport.topLeaks.map((spot) => (
                        <div key={`leak-${spot.texture}`} className={styles.rulesBar}>
                          <div className={styles.chipGroup}>
                            <Chip>{t(`training.drill.texture.${spot.texture}` as 'training.drill.texture.dry')}</Chip>
                            <Chip>
                              <PokerNotation>
                                {`${spot.yourBetPct}% vs GTO ${spot.gtoBetPct}%`}
                              </PokerNotation>
                            </Chip>
                            <Chip>
                              <PokerNotation>
                                {`-${formatNumber(spot.evLossBb100, { maximumFractionDigits: 1 })} bb/100`}
                              </PokerNotation>
                            </Chip>
                            {testReport.opponentArchetype !== 'gto' && (
                              <Chip>
                                <PokerNotation>
                                  {t('strategy.tester.poolDelta', {
                                    delta: `${spot.poolDeltaBb >= 0 ? '+' : ''}${formatNumber(spot.poolDeltaBb, { maximumFractionDigits: 2 })}`,
                                  })}
                                </PokerNotation>
                              </Chip>
                            )}
                          </div>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              updatePostflopRule(spot.texture, spot.recommendedLineId, {
                                targetFreqPct: spot.recommendedPct,
                              });
                              setTestReport(runStrategyPlaybookTest(testOpponent));
                            }}
                          >
                            {t('strategy.tester.applyFixBtn', {
                              pct: formatNumber(spot.recommendedPct),
                            })}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </PanelSection>
                </div>
              )}
            </Panel>

            <Panel
              title={t('strategy.pushfold.heading')}
              tier={{
                tier: 'estimated',
                detail: loc('offline Nash reference', 'офлайн-расчёт Нэша', 'ייחוס נאש אופליין'),
              }}
            >
              <div className={styles.chipGroup}>
                {PUSHFOLD_REFERENCE_TABLE.map((row) => (
                  <Chip key={`pf-${row.stackBb}`}>
                    <PokerNotation>
                      {`${row.stackBb}bb · SB ${row.sbJamPct}% / BB ${row.bbCallPct}%`}
                    </PokerNotation>
                  </Chip>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {matrixMenu && (() => {
        const menuCell = cellMap.get(matrixMenu.handClass) ?? null;
        return (
          <div
            ref={matrixMenuRef}
            role="menu"
            aria-label={loc(
              `Actions for ${matrixMenu.handClass}`,
              `Действия для ${matrixMenu.handClass}`,
              `פעולות עבור ${matrixMenu.handClass}`,
            )}
            className={styles.matrixContextMenu}
            style={{ left: `${matrixMenu.x}px`, top: `${matrixMenu.y}px` }}
          >
            <div className={styles.matrixContextHead} dir="ltr">
              <span className={styles.matrixContextHand}>{matrixMenu.handClass}</span>
              <span className={styles.matrixContextMeta}>
                {menuCell
                  ? `EV ${menuCell.evBb} bb`
                  : loc('Not in range', 'Не в диапазоне', 'לא בטווח')}
              </span>
            </div>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              disabled={!menuCell}
              onClick={() => {
                if (!menuCell || !inspection) return;
                const domFreq = Math.round(
                  (menuCell.actionFrequencies[menuCell.dominantActionLabel] ?? 0.5) * 100,
                );
                const why = explainHandClassDecision({
                  handClass: menuCell.handClass,
                  position: inspection.player === 0 ? 'OOP' : 'IP',
                  stackBb: solver.effectiveStackBbSignal.value,
                  dominantAction: menuCell.dominantActionLabel,
                  dominantPct: domFreq,
                  isCloseCall: menuCell.isCloseCall,
                  street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                });
                addPinnedNote({
                  title: `${menuCell.handClass} · ${board.join(' ')}`,
                  body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                  sourceRoom: 'solver',
                  handClass: menuCell.handClass,
                });
                setMatrixMenu(null);
                setMatrixMenuFeedback(
                  loc(
                    `Pinned ${menuCell.handClass} takeaway`,
                    `Вывод по ${menuCell.handClass} закреплён`,
                    `תובנת ${menuCell.handClass} ננעצה`,
                  ),
                );
                window.setTimeout(() => setMatrixMenuFeedback(null), 2200);
              }}
            >
              {loc('Pin takeaway', 'Закрепить вывод', 'נעץ תובנה')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              disabled={!menuCell}
              onClick={() => {
                if (!menuCell) return;
                const parts = Object.entries(menuCell.actionFrequencies)
                  .filter(([, f]) => f >= 0.005)
                  .sort((a, b) => b[1] - a[1])
                  .map(
                    ([lbl, f]) =>
                      `${localizeSolverLabel(lbl)} ${Math.round(f * 100)}%`,
                  );
                const summary = `${menuCell.handClass}: ${parts.join(' · ')}`;
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(summary).catch(() => {});
                }
                setMatrixMenu(null);
                setMatrixMenuFeedback(
                  loc(
                    `Copied: ${summary}`,
                    `Скопировано: ${summary}`,
                    `הועתק: ${summary}`,
                  ),
                );
                window.setTimeout(() => setMatrixMenuFeedback(null), 2400);
              }}
            >
              {loc('Copy frequencies', 'Скопировать частоты', 'העתק תדירויות')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.matrixContextItem}
              onClick={() => {
                solver.selectedHandClassSignal.value = matrixMenu.handClass;
                setNodeLockOpen(true);
                setMatrixMenu(null);
              }}
            >
              {loc('Open Node-Locking', 'Открыть нод-локинг', 'פתח נעילת צומת')}
            </button>
          </div>
        );
      })()}

      <CardPicker
        open={boardPickerSlot !== null}
        onClose={() => setBoardPickerSlot(null)}
        title={t('equity.board.slotTitle', { slot: (boardPickerSlot ?? 0) + 1 })}
        deadCards={new Set([...board, ...deadCards])}
        selectedCard={boardPickerSlot !== null ? (board[boardPickerSlot] ?? null) : null}
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        onSelectCard={(card: string | null) => {
          if (boardPickerSlot !== null) {
            solver.setBoardCard(boardPickerSlot, card);
          }
          setBoardPickerSlot(null);
        }}
      />

      <CardPicker
        open={deadPickerOpen}
        onClose={() => setDeadPickerOpen(false)}
        title={t('strategy.solver.addDeadCardBtn')}
        deadCards={new Set([...board, ...deadCards])}
        selectedCard={null}
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        onSelectCard={(card: string | null) => {
          if (card) solver.addDeadCard(card);
          setDeadPickerOpen(false);
        }}
      />
      <ModelBrowserModal
        open={modelBrowserOpen}
        onClose={() => setModelBrowserOpen(false)}
        activeModelPath={loadedOnnxPath}
        onActivateLocalModel={async (path) => {
          const res = await loadDesktopTurnModel(path);
          if (res?.loadedModelPath) {
            setLoadedOnnxPath(res.loadedModelPath);
            setLoadedOnnxMeta(res.metadata ?? null);
            saveLastModelPrefs(path, true);
            setHasSavedModelPref(true);
            setModelBrowserOpen(false);
          }
        }}
        onPickCustomFile={
          isTauriDesktop()
            ? () => {
                setModelBrowserOpen(false);
                setRlmPanelOpen(true);
              }
            : undefined
        }
      />
    </div>
  );
}
