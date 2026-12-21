import { describe, expect, it } from 'vitest';
import type { FlopNeuralBridge } from '../../engine-api';
import { createEngineClient } from '../../engine-api';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { unwrap } from './reviewHelpers';
import { computeFlopBaseline } from './flopBaseline';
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

describe('computeFlopBaseline', () => {
  it('uses the recorded hand: refuses a non-flop decision and needs a flop frame', async () => {
    const { inputs, payload } = setup();
    const pre = payload.recordedActions.find((a) => a.street === 'preflop' && a.isHero)!;
    const r = await computeFlopBaseline({ ...inputs, decisionSeq: pre.seq, bridge: uniformBridge() });
    expect(r).toEqual({ status: 'unavailable', reason: 'not_flop_decision' });
  });

  it('judges the starter hand flop call against the tree and reports the solve stats', async () => {
    const { inputs } = setup();
    const r = await computeFlopBaseline({ ...inputs, bridge: uniformBridge() });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.options.length).toBeGreaterThan(1);
    expect(r.options[r.playedIndex]!.kind).toBe('call');
    expect(r.playedPct).toBeCloseTo(100 / r.options.length, 0);
    expect(r.stats.outOfBoxRefreshes).toBe(20);
    expect(r.potBb).toBeGreaterThan(0);
    expect(r.effectiveStackBb).toBeGreaterThan(0);
  });

  it('turns a native failure into an unavailable state with the message', async () => {
    const { inputs } = setup();
    const failing: FlopNeuralBridge = {
      solve: async () => {
        throw new Error('boom');
      },
      inspect: async () => null,
    };
    expect(await computeFlopBaseline({ ...inputs, bridge: failing })).toEqual({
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
    expect(await computeFlopBaseline({ ...inputs, bridge: noModel })).toEqual({
      status: 'unavailable',
      reason: 'no_model',
    });
  });
});
