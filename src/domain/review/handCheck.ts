import { signal, type ReadonlySignal } from '@preact/signals';
import { getSharedEngineClient, isSharedSolverBusy, type EngineClient } from '../../engine-api';
import { playTableSound } from '../audio/tableAudio';
import type { SavedHandRecord } from '../storage';
import type { RecordedActionMeta } from '../storage/types';
import { preflopVerdictForDecision } from './preflopBaseline';
import { buildReviewReplaySession, unwrap } from './reviewHelpers';
import {
  cancelStreetBaseline,
  computeStreetBaseline,
  type StreetBaselineInputs,
  type StreetBaselineState,
} from './streetBaseline';

/** The decision of one hand that is most worth opening. */
export interface HandFinding {
  readonly objectId: string;
  readonly heroCards: readonly string[];
  readonly board: readonly string[];
  readonly street: 'preflop' | 'flop' | 'turn' | 'river';
  readonly decisionIndex: number;
  readonly played: RecordedActionMeta['type'];
  /** How often the baseline plays what was played, 0 to 100. */
  readonly playedPct: number;
  /** What the played action gives up against the best one. Null before the flop, where no value is known. */
  readonly costBb: number | null;
}

export interface HandCheckState {
  readonly status: 'idle' | 'running' | 'stopped' | 'done';
  readonly total: number;
  readonly done: number;
  readonly checkedDecisions: number;
  /** Decisions with no baseline: several players, an unusual preflop, or no desktop solver. */
  readonly uncheckedDecisions: number;
  /** Some were skipped only because the browser version has no solver for them. */
  readonly needsDesktop: boolean;
  readonly findings: readonly HandFinding[];
}

export interface HandCheck {
  readonly state: ReadonlySignal<HandCheckState>;
  start(hands: readonly SavedHandRecord[]): Promise<void>;
  stop(): void;
}

interface HandCheckOptions {
  readonly engine?: EngineClient;
  /** Judges one decision after the flop (replaced in tests). */
  readonly judgeStreet?: (input: StreetBaselineInputs) => Promise<StreetBaselineState>;
  readonly cancelSolve?: () => void;
  readonly solverBusy?: () => boolean;
  readonly wait?: (ms: number) => Promise<void>;
  /** Called when a check that took long enough to walk away from has finished. */
  readonly onLongRunDone?: () => void;
}

/** A difference smaller than this is within what the solves themselves are off by. */
const COST_FLOOR_BB = 0.1;
const COST_FLOOR_POT_SHARE = 0.01;
/** One long session; the newest hands first. */
const MOST_HANDS = 60;
const RETRIES = 3;
const RETRY_WAIT_MS = 1500;
const LONG_RUN_MS = 20_000;

const IDLE: HandCheckState = {
  status: 'idle',
  total: 0,
  done: 0,
  checkedDecisions: 0,
  uncheckedDecisions: 0,
  needsDesktop: false,
  findings: [],
};

/** Costed decisions first, dearest on top; preflop differences follow, rarest first. */
function byWorth(a: HandFinding, b: HandFinding): number {
  if ((a.costBb === null) !== (b.costBb === null)) return a.costBb === null ? 1 : -1;
  return (b.costBb ?? 0) - (a.costBb ?? 0) || a.playedPct - b.playedPct;
}

/**
 * Checks every decision of a set of recorded hands against the baselines Review already uses, one
 * after another in the background, and keeps the most telling decision of each hand. It looks at
 * what was decided, never at who won the pot.
 */
export function createHandCheck(options: HandCheckOptions = {}): HandCheck {
  const judgeStreet = options.judgeStreet ?? computeStreetBaseline;
  const cancelSolve = options.cancelSolve ?? cancelStreetBaseline;
  const solverBusy = options.solverBusy ?? isSharedSolverBusy;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const state = signal<HandCheckState>(IDLE);
  let run = 0;
  let solving = false;

  async function judge(input: StreetBaselineInputs, stopped: () => boolean): Promise<StreetBaselineState> {
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      // Someone looking at a screen goes first.
      while (solverBusy() && !stopped()) await wait(RETRY_WAIT_MS);
      if (stopped()) break;
      const result = await judgeStreet({
        ...input,
        abandoned: stopped,
        onSolving: (now) => {
          solving = now;
        },
      });
      // Idle means the solve was cancelled, which another screen may have done.
      if (result.status !== 'idle' || stopped()) return result;
      await wait(RETRY_WAIT_MS);
    }
    return { status: 'idle' };
  }

  async function checkHand(record: SavedHandRecord, stopped: () => boolean) {
    const engine = options.engine ?? getSharedEngineClient();
    const snap = buildReviewReplaySession(engine, record);
    const found: HandFinding[] = [];
    let checked = 0;
    let unchecked = 0;
    let needsDesktop = false;
    for (const decision of snap.decisions) {
      if (stopped()) break;
      const base = {
        objectId: record.objectId,
        heroCards: record.payload.heroCards,
        board: decision.boardAtDecision,
        decisionIndex: decision.decisionIndex,
        played: decision.actionMeta.type,
      };
      if (decision.street === 'preflop') {
        const verdict = preflopVerdictForDecision(record.payload, decision.actionMeta.seq);
        if (verdict?.status !== 'ready') {
          unchecked += 1;
          continue;
        }
        checked += 1;
        if (verdict.band === 'far') {
          found.push({ ...base, street: 'preflop', playedPct: verdict.playedBaselinePct, costBb: null });
        }
        continue;
      }
      const verdict = await judge(
        {
          payload: record.payload,
          decisionSeq: decision.actionMeta.seq,
          frames: snap.frames,
          stateAtFrame: (i) => unwrap(engine.sync.projectReplayState(snap.replaySource, i), 'projectReplayState'),
        },
        stopped,
      );
      if (stopped()) break;
      if (verdict.status !== 'ready') {
        unchecked += 1;
        if (verdict.status === 'unavailable' && verdict.reason === 'desktop_only') needsDesktop = true;
        continue;
      }
      checked += 1;
      const cost = verdict.evGapBb;
      if (cost !== undefined && cost >= Math.max(COST_FLOOR_BB, COST_FLOOR_POT_SHARE * verdict.potBb)) {
        found.push({ ...base, street: verdict.street, playedPct: verdict.playedPct, costBb: cost });
      }
    }
    return { finding: found.sort(byWorth)[0] ?? null, checked, unchecked, needsDesktop };
  }

  return {
    state,
    async start(hands) {
      const mine = (run += 1);
      const began = Date.now();
      const stopped = () => run !== mine;
      const queue = [...hands]
        .filter((h) => !h.archived && !h.payload.excludedFromObservedPlay && h.payload.heroCards.length === 2)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, MOST_HANDS);
      state.value = { ...IDLE, status: 'running', total: queue.length };
      for (const record of queue) {
        const result = await checkHand(record, stopped).catch(() => ({
          finding: null,
          checked: 0,
          unchecked: 1,
          needsDesktop: false,
        }));
        if (stopped()) return;
        const now = state.value;
        state.value = {
          ...now,
          done: now.done + 1,
          checkedDecisions: now.checkedDecisions + result.checked,
          uncheckedDecisions: now.uncheckedDecisions + result.unchecked,
          needsDesktop: now.needsDesktop || result.needsDesktop,
          findings: result.finding ? [...now.findings, result.finding].sort(byWorth) : now.findings,
        };
      }
      state.value = { ...state.value, status: 'done' };
      if (Date.now() - began >= LONG_RUN_MS) options.onLongRunDone?.();
    },
    stop() {
      if (state.value.status !== 'running') return;
      run += 1;
      if (solving) cancelSolve();
      solving = false;
      state.value = { ...state.value, status: 'stopped' };
    },
  };
}

let shared: HandCheck | null = null;

/** One check for the whole app, so it carries on while you use other rooms. */
export function getSharedHandCheck(): HandCheck {
  shared ??= createHandCheck({ onLongRunDone: () => void playTableSound('confirm') });
  return shared;
}
