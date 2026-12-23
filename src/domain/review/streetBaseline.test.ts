import { describe, expect, it } from 'vitest';
import { buildRiverTree, GOLDEN_V2_BET_MENU } from '../../../engine';
import {
  createEngineClient,
  holdemComboIdForCards,
  HERO_OUTSIDE_RANGE_WEIGHT,
  type FlopNeuralBridge,
  type StreetNodeStrategy,
  type StreetSolve,
} from '../../engine-api';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { unwrap } from './reviewHelpers';
import {
  analyzeStreets,
  computeStreetBaseline,
  extractStreetFacts,
  precomputeStreetBaseline,
  type StreetFacts,
} from './streetBaseline';
import { createReviewStore } from './reviewStore';

function setup() {
  const engine = createEngineClient({ mode: 'inline' });
  const store = createReviewStore({
    engine,
    repository: createStudyRepository(createMemoryStudyBackend()),
    autoLoadSaved: false,
  });
  const snap = store.replaySnapshotSignal.value;
  const payload = snap.record.payload;
  const flopAction = payload.recordedActions.find((a) => a.street === 'flop' && a.isHero)!;
  return {
    snap,
    payload,
    flopAction,
    inputs: {
      payload,
      decisionSeq: flopAction.seq,
      frames: snap.frames,
      stateAtFrame: (i: number) =>
        unwrap(engine.sync.projectReplayState(snap.replaySource, i), 'projectReplayState'),
      skipModelSetup: true,
    },
  };
}

/** Every node plays each of its actions equally often, for every combo. */
function uniformBridge(): FlopNeuralBridge {
  let nodes: readonly { readonly actionNext: readonly number[] }[] = [];
  let combos = 0;
  return {
    async solve(request) {
      nodes = request.nodes;
      combos = request.card0.length;
      return {
        iterations: 150,
        cancelled: false,
        elapsedMs: 10,
        modelName: 'fake.onnx',
        rootAvgStrategy: [],
        oracleCalls: 100,
        oracleRows: 4900,
        cacheHits: 0,
        outOfBoxRefreshes: 20,
        maxOod: 0,
        oodRowsOverThreshold: 0,
        trust: 'estimated',
      };
    },
    async inspect(nodeId) {
      const na = nodes[nodeId]?.actionNext.length ?? 0;
      return new Array<number>(na * combos).fill(na > 0 ? 1 / na : 0);
    },
  };
}

describe('computeStreetBaseline', () => {
  it('uses the recorded hand: refuses a non-flop decision and needs a flop frame', async () => {
    const { inputs, payload } = setup();
    const pre = payload.recordedActions.find((a) => a.street === 'preflop' && a.isHero)!;
    const r = await computeStreetBaseline({ ...inputs, decisionSeq: pre.seq, flopBridge: uniformBridge() });
    expect(r).toEqual({ status: 'unavailable', reason: 'not_postflop_decision' });
  });

  it('judges the starter hand flop call against the tree and reports the solve stats', async () => {
    const { inputs } = setup();
    const r = await computeStreetBaseline({ ...inputs, flopBridge: uniformBridge() });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.options.length).toBeGreaterThan(1);
    expect(r.options[r.playedIndex]!.kind).toBe('call');
    expect(r.playedPct).toBeCloseTo(100 / r.options.length, 0);
    expect(r.street).toBe('flop');
    expect(r.neuralStats?.outOfBoxRefreshes).toBe(20);
    expect(r.potBb).toBeGreaterThan(0);
    expect(r.effectiveStackBb).toBeGreaterThan(0);
  });

  it('goes back to idle when the solve is cancelled', async () => {
    const { inputs } = setup();
    const cancelled: FlopNeuralBridge = {
      solve: async () => {
        throw new Error('Solve cancelled');
      },
      inspect: async () => null,
    };
    expect(await computeStreetBaseline({ ...inputs, flopBridge: cancelled })).toEqual({ status: 'idle' });
  });

  it('reports each street as it starts solving', async () => {
    const { inputs } = setup();
    const phases: string[] = [];
    await computeStreetBaseline({ ...inputs, flopBridge: uniformBridge(), onPhase: (p) => phases.push(p) });
    expect(phases).toEqual(['flop']);
  });

  it('turns a native failure into an unavailable state with the message', async () => {
    const { inputs } = setup();
    const failing: FlopNeuralBridge = {
      solve: async () => {
        throw new Error('boom');
      },
      inspect: async () => null,
    };
    expect(await computeStreetBaseline({ ...inputs, flopBridge: failing })).toEqual({
      status: 'unavailable',
      reason: 'solve_failed',
      detail: 'boom',
    });
    const noModel: FlopNeuralBridge = {
      solve: async () => {
        throw new Error('No Turn CFV neural model loaded. Load a .rlm or .onnx model first.');
      },
      inspect: async () => null,
    };
    expect(await computeStreetBaseline({ ...inputs, flopBridge: noModel })).toEqual({
      status: 'unavailable',
      reason: 'no_model',
    });
  });
});

describe('extractStreetFacts', () => {
  it('reads board, pot, stack and actions, and skips runout streets with no decisions', () => {
    const { inputs, payload } = setup();
    const facts = extractStreetFacts(payload, inputs.frames, inputs.stateAtFrame, 'BB');
    if (!facts.ok) throw new Error(facts.reason);
    // Both players are all-in on the flop, so the turn and river only run out cards.
    expect(facts.facts.map((f) => f.street)).toEqual(['flop']);
    expect(facts.facts[0]!.board).toHaveLength(3);
    expect(facts.facts[0]!.potBb).toBeGreaterThan(0);
    expect(facts.facts[0]!.actions.length).toBe(facts.facts[0]!.actionSeqs.length);
    expect(facts.facts[0]!.actions[0]!.actorIsOop).toBe(true);
  });
});

describe('analyzeStreets', () => {
  const tree = buildRiverTree(12, 42, GOLDEN_V2_BET_MENU);
  const A = holdemComboIdForCards(['Qh', 'Jh']);
  const B = holdemComboIdForCards(['8d', '8c']);

  const facts = (street: 'flop' | 'turn', actions: StreetFacts['actions']): StreetFacts => ({
    street,
    board: street === 'flop' ? ['Kh', '9s', '4d'] : ['Kh', '9s', '4d', '2c'],
    potBb: 12,
    effectiveStackBb: 42,
    actions,
    actionSeqs: actions.map((_, i) => i),
  });

  function make(flopCheckFreqForHero: number) {
    const seen: { street: string; oop: number; ip: number }[] = [];
    const solve = async (f: StreetFacts, r: { oopRange: Record<string, number>; ipRange: Record<string, number> }) => {
      seen.push({ street: f.street, oop: Object.keys(r.oopRange).length, ip: Object.keys(r.ipRange).length });
      const strategies: Record<number, StreetNodeStrategy> =
        f.street === 'flop'
          ? {
              0: { byCombo: new Map([[A, [flopCheckFreqForHero, 0, 0, 0, 0]], [B, [0.8, 0, 0, 0, 0]]]) },
              1: { byCombo: new Map([[A, [0, 0.5, 0, 0, 0]], [B, [0, 0.1, 0, 0, 0]]]) },
            }
          : { 0: { byCombo: new Map([[A, [0.5, 0.5, 0, 0, 0]], [B, [0.5, 0.5, 0, 0, 0]]]) } };
      return { street: f.street, tree, strategyAt: async (id: number) => strategies[id] ?? null } as StreetSolve;
    };
    return { solve, seen };
  }

  const flop = facts('flop', [
    { type: 'check', actorIsOop: true },
    { type: 'bet', amountToBb: 4, actorIsOop: false },
  ]);
  const turn = facts('turn', [{ type: 'check', actorIsOop: true }]);

  it('narrows the ranges by the flop actions, then judges the turn decision', async () => {
    const { solve, seen } = make(0.2);
    const r = await analyzeStreets({
      facts: [flop, turn],
      target: 'turn',
      decisionIndex: 0,
      heroCards: ['Qh', 'Jh'],
      heroIsOop: true,
      startRanges: { oopRange: { [A]: 1, [B]: 1 }, ipRange: { [A]: 1, [B]: 1 } },
      solveStreet: solve,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(seen.map((s) => s.street)).toEqual(['flop', 'turn']);
    expect(r.judgement.verdict.playedPct).toBe(50);
    expect(r.heroLeftRangeOn).toBeNull();
  });

  it('keeps hero in the range and says where the baseline stopped playing the hand that way', async () => {
    const { solve } = make(0);
    let turnOop: Record<string, number> = {};
    const r = await analyzeStreets({
      facts: [flop, turn],
      target: 'turn',
      decisionIndex: 0,
      heroCards: ['Qh', 'Jh'],
      heroIsOop: true,
      startRanges: { oopRange: { [A]: 1, [B]: 1 }, ipRange: { [A]: 1, [B]: 1 } },
      solveStreet: async (f, ranges) => {
        if (f.street === 'turn') turnOop = ranges.oopRange as Record<string, number>;
        return solve(f, ranges);
      },
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.heroLeftRangeOn).toBe('flop');
    expect(turnOop[A]).toBe(HERO_OUTSIDE_RANGE_WEIGHT);
  });

  it('stops with the reason when an earlier street cannot be narrowed', async () => {
    const r = await analyzeStreets({
      facts: [facts('flop', [{ type: 'check', actorIsOop: false }]), turn],
      target: 'turn',
      decisionIndex: 0,
      heroCards: ['Qh', 'Jh'],
      heroIsOop: true,
      startRanges: { oopRange: { [A]: 1 }, ipRange: { [B]: 1 } },
      solveStreet: make(0.2).solve,
    });
    expect(r).toEqual({ status: 'unavailable', reason: 'wrong_actor' });
  });
});

/** The uniform bridge, counting how often the flop is actually solved. */
function countingBridge() {
  const inner = uniformBridge();
  const bridge = { solves: 0, inspect: inner.inspect, solve: inner.solve };
  bridge.solve = (request) => {
    bridge.solves += 1;
    return inner.solve(request);
  };
  return bridge;
}

describe('street solve reuse', () => {
  it('solves a flop once, however often its decisions are checked', async () => {
    const { inputs } = setup();
    const bridge = countingBridge();
    const first = await computeStreetBaseline({ ...inputs, flopBridge: bridge });
    const second = await computeStreetBaseline({ ...inputs, flopBridge: bridge });
    expect(second).toEqual(first);
    expect(bridge.solves).toBe(1);
  });

  it('solves in advance, so the later check reuses it', async () => {
    const { inputs } = setup();
    const bridge = countingBridge();
    const { done } = precomputeStreetBaseline({ ...inputs, flopBridge: bridge });
    await done;
    expect(bridge.solves).toBe(1);
    expect((await computeStreetBaseline({ ...inputs, flopBridge: bridge })).status).toBe('ready');
    expect(bridge.solves).toBe(1);
  });

  it('does not keep a solve that failed', async () => {
    const { inputs } = setup();
    const bridge = countingBridge();
    const good = bridge.solve;
    let fail = true;
    bridge.solve = (request) => (fail ? Promise.reject(new Error('boom')) : good(request));
    expect((await computeStreetBaseline({ ...inputs, flopBridge: bridge })).status).toBe('unavailable');
    fail = false;
    expect((await computeStreetBaseline({ ...inputs, flopBridge: bridge })).status).toBe('ready');
  });
});
