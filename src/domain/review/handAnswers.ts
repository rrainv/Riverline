import { computed, effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { isSharedSolverBusy, type DispatchedEquityResult } from '../../engine-api';
import { handAnswersSignal } from '../appearance';
import { isTauriDesktop } from '../desktop/desktopBridge';
import type { HandRecorderStore } from '../hand';
import type { RecordedActionMeta, SavedHandPayload } from '../storage/types';
import { baselinesForDecision, NO_BASELINES, type DecisionBaselines } from './decisionBaselines';
import { assumedRangeEvaluation } from './decisionEquity';
import type { OpponentType } from './multiwayBaseline';
import { buildReviewReplaySession, unwrap } from './reviewHelpers';
import {
  cancelStreetBaseline,
  computeStreetBaseline,
  decisionKey,
  knownStreetBaseline,
  spotKey,
  streetSolveKey,
  type StreetBaselineInputs,
  type StreetBaselineState,
} from './streetBaseline';
import type { DecisionEquityEvaluation, HeroDecisionRecord, ReviewSessionSnapshot } from './types';

type PostflopStreet = 'flop' | 'turn' | 'river';
const POSTFLOP: readonly string[] = ['flop', 'turn', 'river'];

/** One decision of the player's own seat in the hand being entered. */
export interface AnsweredDecision {
  /** Names the decision by everything its answer depends on. */
  readonly key: string;
  /** Names the spot alone, whatever is chosen in it. */
  readonly spot: string;
  /** The player is to act and has not chosen yet. */
  readonly pending: boolean;
  readonly decision: HeroDecisionRecord;
  readonly snap: ReviewSessionSnapshot;
}

export interface HandAnswers {
  /** Every own decision so far, the open one last. Empty while answers are off. */
  readonly decisions: ReadonlySignal<readonly AnsweredDecision[]>;
  /** The decision on screen: the latest, unless an earlier one was picked. */
  readonly current: ReadonlySignal<AnsweredDecision | null>;
  readonly baselines: ReadonlySignal<DecisionBaselines>;
  readonly street: ReadonlySignal<StreetBaselineState>;
  /** Price and equity for a decision that has no baseline, else null. */
  readonly equity: ReadonlySignal<DecisionEquityEvaluation | null>;
  /** Shows an earlier decision until the hand changes. */
  look(key: string): void;
  setOpponentType(playerId: string, type: OpponentType): void;
  solve(): void;
  cancel(): void;
  dispose(): void;
}

export interface HandAnswersOptions {
  /** Judges one decision after the flop (replaced in tests). */
  readonly judgeStreet?: (input: StreetBaselineInputs) => Promise<StreetBaselineState>;
  readonly cancelSolve?: () => void;
  readonly solverBusy?: () => boolean;
  readonly settleMs?: number;
}

/** How long a spot stays unchanged before a solve starts, so quick entry does not start one per tap. */
export const SETTLE_MS = 400;
const BUSY_WAIT_MS = 300;
/** A solve can be cancelled by another screen, or by the edit that led back to this spot. */
const RETRIES = 2;

interface Run {
  readonly wants: AnsweredDecision;
  phase: PostflopStreet | null;
  solving: boolean;
}

/**
 * The open decision written as an action, so it goes through the same code as a recorded one. The
 * check or fold stands for "not chosen yet": the solve and the mix do not depend on it, and what
 * would be said about it stays off the screen (`pending`).
 */
function openDecision(recorder: HandRecorderStore, payload: SavedHandPayload): RecordedActionMeta | null {
  const { pokerState, legalActions } = recorder.handSnapshotSignal.value;
  const hero = pokerState.players.find((p) => p.playerId === payload.heroPlayerId);
  if (pokerState.phase !== 'betting' || pokerState.actingPlayerId !== payload.heroPlayerId || !hero || !legalActions) {
    return null;
  }
  return {
    seq: payload.recordedActions.length + 1,
    street: recorder.currentStreetSignal.value,
    playerId: hero.playerId,
    seatIndex: hero.seat,
    positionLabel: hero.position,
    isHero: true,
    type: legalActions.check.available ? 'check' : 'fold',
  };
}

function decisionsOf(recorder: HandRecorderStore): readonly AnsweredDecision[] {
  const recorded = untracked(() => recorder.buildSavedPayload());
  const open = openDecision(recorder, recorded);
  const payload = open ? { ...recorded, recordedActions: [...recorded.recordedActions, open] } : recorded;
  const snap = buildReviewReplaySession(recorder.engine, {
    objectId: '',
    createdAt: '',
    updatedAt: '',
    archived: false,
    factTitle: '',
    tags: [],
    payload,
  });
  return snap.decisions.map((decision) => {
    const pending = decision.actionMeta === open;
    const { seq } = decision.actionMeta;
    const key = `${pending ? '?' : ''}${decisionKey(payload, seq)}`;
    return { key, spot: spotKey(payload, seq), pending, decision, snap };
  });
}

/** True when a solve of `street` started for one decision is one the other decision needs as well. */
function sharesSolve(a: AnsweredDecision, b: AnsweredDecision, street: PostflopStreet): boolean {
  return (
    POSTFLOP.indexOf(b.decision.street) >= POSTFLOP.indexOf(street) &&
    streetSolveKey(a.snap.record.payload, street) === streetSolveKey(b.snap.record.payload, street)
  );
}

/**
 * Answers each own decision of the hand in the recorder with the code Review uses. The recorder's hand
 * is the only source; nothing here changes it or makes it wait. Does no work while answers are off.
 */
export function createHandAnswers(recorder: HandRecorderStore, options: HandAnswersOptions = {}): HandAnswers {
  const judgeStreet = options.judgeStreet ?? computeStreetBaseline;
  const cancelSolve = options.cancelSolve ?? cancelStreetBaseline;
  const solverBusy = options.solverBusy ?? isSharedSolverBusy;
  const settleMs = options.settleMs ?? SETTLE_MS;
  // Without a solver the answer is a reason, and there is nothing to hold back.
  const canSolve = () => Boolean(options.judgeStreet) || isTauriDesktop();
  const { engine } = recorder;
  const equityChannel = engine.createChannel<DispatchedEquityResult>('hand-answers-equity');

  const picked = signal<{ readonly key: string; readonly steps: unknown } | null>(null);
  /** Player types chosen for one hand; the next hand starts without them. */
  const types = signal<{ readonly handId: string; readonly of: Readonly<Record<string, OpponentType>> } | null>(null);
  const solved = signal<{ readonly key: string; readonly state: StreetBaselineState } | null>(null);
  const evaluated = signal<{ readonly key: string; readonly value: DecisionEquityEvaluation } | null>(null);

  const decisions = computed<readonly AnsweredDecision[]>(() => {
    if (!handAnswersSignal.value) return [];
    // What the saved hand is built from; notes are left out, so writing one works nothing out again.
    void recorder.handSnapshotSignal.value;
    void recorder.tablePresetSignal.value;
    return decisionsOf(recorder);
  });
  const current = computed<AnsweredDecision | null>(() => {
    const all = decisions.value;
    const pick = picked.value;
    const earlier = pick && pick.steps === recorder.stepsSignal.value ? all.find((d) => d.key === pick.key) : undefined;
    return earlier ?? all.at(-1) ?? null;
  });
  const baselines = computed<DecisionBaselines>(() => {
    const now = current.value;
    if (!now) return NO_BASELINES;
    const chosen = types.value?.handId === now.snap.record.payload.handId ? types.value.of : {};
    return baselinesForDecision(engine, now.snap, now.decision, chosen);
  });
  const needsStreet = computed(
    () => current.value !== null && current.value.decision.street !== 'preflop' && !baselines.value.showMultiway,
  );
  const street = computed<StreetBaselineState>(() => {
    const now = current.value;
    if (!now || !needsStreet.value) return { status: 'idle' };
    // A result for any other decision, a late one included, is never shown.
    return solved.value?.key === now.key ? solved.value.state : { status: 'loading' };
  });

  const runs = new Set<Run>();
  const solvedStreets = new Set<string>();
  let wanted: AnsweredDecision | null = null;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let equityTimer: ReturnType<typeof setTimeout> | undefined;

  /** A solve goes on while any decision of the hand uses it, also while an earlier one is on screen. */
  const needed = (run: Run): boolean =>
    !cancelled &&
    decisions
      .peek()
      .some((d) => d.key === run.wants.key || (run.phase !== null && sharesSolve(run.wants, d, run.phase)));

  function dropUnneeded(): void {
    for (const run of runs) {
      if (run.solving && !needed(run)) {
        run.solving = false;
        cancelSolve();
      }
    }
  }

  function want(next: AnsweredDecision | null): void {
    clearTimeout(timer);
    wanted = next;
  }

  async function run(target: AnsweredDecision, retries = RETRIES): Promise<void> {
    // Another room's solve is not taken away from it.
    const busyElsewhere = () => ![...runs].some((r) => r.solving) && solverBusy();
    while (wanted?.key === target.key && busyElsewhere()) {
      await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
    }
    if (wanted?.key !== target.key) return;
    const self: Run = { wants: target, phase: null, solving: false };
    runs.add(self);
    const { record, frames, replaySource } = target.snap;
    const state = await judgeStreet({
      payload: record.payload,
      decisionSeq: target.decision.actionMeta.seq,
      frames,
      stateAtFrame: (i) => unwrap(engine.sync.projectReplayState(replaySource, i), 'projectReplayState'),
      onPhase: (phase) => {
        if (self.phase) solvedStreets.add(streetSolveKey(record.payload, self.phase));
        self.phase = phase;
        if (wanted?.key === target.key) solved.value = { key: target.key, state: { status: 'loading', phase } };
      },
      abandoned: () => !needed(self),
      onSolving: (now) => {
        self.solving = now;
      },
    }).catch((err: unknown): StreetBaselineState => ({
      status: 'unavailable',
      reason: 'solve_failed',
      detail: err instanceof Error ? err.message : String(err),
    }));
    runs.delete(self);
    if (state.status === 'ready') solvedStreets.add(streetSolveKey(record.payload, state.street));
    if (wanted?.key !== target.key) return;
    if (state.status === 'idle' && retries > 0) {
      clearTimeout(timer);
      timer = setTimeout(() => void run(target, retries - 1), settleMs);
      return;
    }
    solved.value = { key: target.key, state };
  }

  function answerStreet(now: AnsweredDecision): void {
    cancelled = false;
    const { payload } = now.snap.record;
    const known = knownStreetBaseline(payload, now.decision.actionMeta.seq);
    if (known) {
      want(null);
      solved.value = { key: now.key, state: known };
      return;
    }
    want(now);
    solved.value = { key: now.key, state: { status: 'loading' } };
    const at = now.decision.street as PostflopStreet;
    const solving = [...runs].some((r) => r.solving && r.phase === at && needed(r));
    const wait = !canSolve() || solving || solvedStreets.has(streetSolveKey(payload, at)) ? 0 : settleMs;
    timer = setTimeout(() => void run(now), wait);
  }

  const stopDropping = effect(() => {
    void decisions.value;
    untracked(dropUnneeded);
  });

  let answeredKey: string | null = null;
  const stopSolving = effect(() => {
    const now = needsStreet.value ? current.value : null;
    // The same decision can be derived again; that is not a new question.
    if ((now?.key ?? null) === answeredKey) return;
    answeredKey = now?.key ?? null;
    untracked(() => (now ? answerStreet(now) : want(null)));
  });

  const withoutBaseline = computed(() => {
    if (!current.value) return false;
    const { preflopVerdict, multiwaySpot, showMultiway } = baselines.value;
    if (showMultiway) return multiwaySpot?.status !== 'ready';
    if (preflopVerdict) return preflopVerdict.status !== 'ready';
    return street.value.status === 'unavailable';
  });
  const stopEquity = effect(() => {
    clearTimeout(equityTimer);
    const now = withoutBaseline.value ? current.value : null;
    if (!now) {
      equityChannel.cancel();
      return;
    }
    const last = evaluated.peek();
    if (last?.key === now.spot && !last.value.isLoading) return;
    const { start, finish } = assumedRangeEvaluation(engine, now.snap, now.decision, 'standard');
    evaluated.value = { key: now.spot, value: start };
    if (!finish) return;
    equityTimer = setTimeout(() => {
      void finish(equityChannel).then((value) => {
        if (value && evaluated.peek()?.key === now.spot) evaluated.value = { key: now.spot, value };
      });
    }, settleMs);
  });
  const equity = computed(() =>
    withoutBaseline.value && evaluated.value?.key === current.value?.spot ? (evaluated.value?.value ?? null) : null,
  );

  return {
    decisions,
    current,
    baselines,
    street,
    equity,
    look(key) {
      picked.value = { key, steps: recorder.stepsSignal.value };
    },
    setOpponentType(playerId, type) {
      const handId = current.value?.snap.record.payload.handId;
      if (!handId) return;
      const before = types.value?.handId === handId ? types.value.of : {};
      types.value = { handId, of: { ...before, [playerId]: type } };
    },
    solve() {
      const now = current.value;
      if (now && needsStreet.value) answerStreet(now);
    },
    cancel() {
      const now = current.value;
      want(null);
      cancelled = true;
      dropUnneeded();
      if (now) solved.value = { key: now.key, state: { status: 'idle' } };
    },
    dispose() {
      stopDropping();
      stopSolving();
      stopEquity();
      clearTimeout(equityTimer);
      equityChannel.cancel();
      want(null);
      cancelled = true;
      dropUnneeded();
    },
  };
}
