import {
  buildPreflopRangesAtFlop,
  holdemComboIdForCards,
  judgeFlopDecision,
  solveFlopBaseline,
  type FlopBaselineStats,
  type FlopNeuralBridge,
  type ObservedStreetAction,
  type PreflopRanges,
} from '../../engine-api';
import type { PokerState } from '../../../engine';
import {
  getDesktopDefaultModelsDir,
  getNativeCapabilities,
  isTauriDesktop,
  loadDesktopTurnModel,
  scanDesktopModelsFolder,
} from '../desktop/desktopBridge';
import type { SavedHandPayload } from '../storage/types';
import type { ReplayFrameMeta } from './types';

export type FlopBaselineUnavailableReason =
  | 'desktop_only'
  | 'no_model'
  | 'not_flop_decision'
  | 'no_flop_frame'
  | 'multiway'
  | 'unsupported_preflop'
  | 'bad_input'
  | 'wrong_actor'
  | 'action_not_in_tree'
  | 'tree_ended'
  | 'hand_not_in_range'
  | 'no_strategy'
  | 'solve_failed';

export type FlopBaselineState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      readonly options: readonly {
        readonly label: string;
        readonly kind: string;
        readonly amountBb: number | null;
        readonly freqPct: number;
      }[];
      readonly playedIndex: number;
      readonly playedPct: number;
      readonly band: 'close' | 'differs' | 'far';
      readonly sizeMatch: { readonly observedBb: number; readonly treeBb: number } | null;
      readonly potBb: number;
      readonly effectiveStackBb: number;
      readonly heroOutsideBaselineRange: boolean;
      readonly stats: FlopBaselineStats;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: FlopBaselineUnavailableReason;
      readonly detail?: string;
    };

export interface FlopBaselineInputs {
  readonly payload: SavedHandPayload;
  /** Sequence number of the recorded hero action being judged. */
  readonly decisionSeq: number;
  readonly frames: readonly ReplayFrameMeta[];
  /** Engine state at a frame, for the stacks when the flop is dealt. */
  readonly stateAtFrame: (frameIndex: number) => PokerState;
  readonly bridge?: FlopNeuralBridge;
  /** Skips the desktop check and model loading (tests). */
  readonly skipModelSetup?: boolean;
}

/** Loads a model from the default models folder when none is loaded. Plain `.onnx` only: no key. */
export async function ensureFlopModelLoaded(): Promise<'ready' | 'no_model'> {
  const caps = await getNativeCapabilities();
  if (!caps?.nativeSolver) return 'no_model';
  if (caps.loadedOnnxModel) return 'ready';
  const dir = await getDesktopDefaultModelsDir();
  if (!dir) return 'no_model';
  const found = (await scanDesktopModelsFolder(dir)).filter((m) => m.fileName.toLowerCase().endsWith('.onnx'));
  const pick = found.find((m) => m.fileName.toLowerCase().includes('int8')) ?? found[0];
  if (!pick) return 'no_model';
  const status = await loadDesktopTurnModel(pick.fullPath);
  return status?.loadedModelPath ? 'ready' : 'no_model';
}

const unavailable = (
  reason: FlopBaselineUnavailableReason,
  detail?: string,
): FlopBaselineState => ({ status: 'unavailable', reason, ...(detail ? { detail } : {}) });

function rangesReason(r: Extract<PreflopRanges, { status: 'unsupported' }>): FlopBaselineUnavailableReason {
  if (r.reason === 'multiway') return 'multiway';
  if (r.reason === 'unsupported_preflop_spot') return 'unsupported_preflop';
  return 'bad_input';
}

/**
 * Judges one recorded flop decision against the neural flop baseline. Heads-up pots only:
 * ranges come from the preflop anchors and the solve uses the `golden_v2` bet menu.
 * Estimated end to end; the caller shows the tier and the limits.
 */
export async function computeFlopBaseline(input: FlopBaselineInputs): Promise<FlopBaselineState> {
  const { payload, decisionSeq } = input;
  if (!input.skipModelSetup) {
    if (!isTauriDesktop()) return unavailable('desktop_only');
    if ((await ensureFlopModelLoaded()) !== 'ready') return unavailable('no_model');
  }

  const decision = payload.recordedActions.find((a) => a.seq === decisionSeq);
  if (!decision || decision.street !== 'flop') return unavailable('not_flop_decision');

  const flopFrame = input.frames.find((f) => f.street === 'flop' && (f.boardAdded?.length ?? 0) >= 3);
  if (!flopFrame) return unavailable('no_flop_frame');
  const board = flopFrame.boardAdded!.slice(0, 3) as [string, string, string];
  const state = input.stateAtFrame(flopFrame.index);
  const live = state.players.filter((p) => !p.folded && p.dealtIn);
  if (live.length !== 2) return unavailable('multiway');
  const potBb = flopFrame.potMilliBb / 1000;
  const effectiveStackBb = Math.min(...live.map((p) => p.currentStackMilliBb)) / 1000;
  if (!(potBb > 0) || !(effectiveStackBb > 0)) return unavailable('bad_input');

  const ranges = buildPreflopRangesAtFlop({
    actions: payload.recordedActions
      .filter((a) => a.street === 'preflop')
      .map((a) => ({
        positionLabel: a.positionLabel,
        type: a.type,
        ...(a.amountMilliBb !== undefined ? { amountToMilliBb: a.amountMilliBb } : {}),
      })),
    seatCount: payload.seatCount,
    stackBb: payload.startingStackBb,
    heroPositionLabel: payload.heroPositionLabel,
    heroCards: payload.heroCards,
    board,
  });
  if (ranges.status === 'unsupported') return unavailable(rangesReason(ranges));

  const flopActions = payload.recordedActions.filter((a) => a.street === 'flop');
  const decisionIndex = flopActions.findIndex((a) => a.seq === decisionSeq);
  const observed: ObservedStreetAction[] = flopActions.map((a) => ({
    type: a.type,
    ...(a.amountMilliBb !== undefined ? { amountToBb: a.amountMilliBb / 1000 } : {}),
    actorIsOop: a.positionLabel === ranges.oopPosition,
  }));

  try {
    const solve = await solveFlopBaseline(
      {
        board,
        potBb,
        effectiveStackBb,
        oopRange: ranges.oopRange,
        ipRange: ranges.ipRange,
      },
      input.bridge,
    );
    const heroId = holdemComboIdForCards(payload.heroCards);
    const judged = await judgeFlopDecision(solve, observed, decisionIndex, heroId);
    if (judged.status === 'unavailable') return unavailable(judged.reason);
    return {
      status: 'ready',
      options: judged.verdict.options,
      playedIndex: judged.verdict.playedIndex,
      playedPct: judged.verdict.playedPct,
      band: judged.verdict.band,
      sizeMatch: judged.verdict.sizeMatch,
      potBb,
      effectiveStackBb,
      heroOutsideBaselineRange: ranges.heroOutsideBaselineRange,
      stats: judged.stats,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (/No Turn CFV neural model/i.test(detail)) return unavailable('no_model');
    return unavailable('solve_failed', detail);
  }
}
