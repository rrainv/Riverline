import { describe, expect, it } from 'vitest';
import { CANONICAL_12_FLOPS } from '../../../engine';
import type { SolverClient, SolverCompletionResult } from '../../engine-api';
import { runAggregateFlopStudy, summarizeAggregateFlopRows } from './aggregateFlopStudy';

function mockFlopClient(): SolverClient {
  return {
    async startFlopSolve(spec): Promise<SolverCompletionResult> {
      const isAceHigh = spec.flopBoard[0].startsWith('A');
      return {
        stopReason: 'converged',
        iteration: 60,
        elapsedMs: 1200,
        oopEvBb: isAceHigh ? 4.2 : 5.8,
        ipEvBb: isAceHigh ? 5.8 : 4.2,
        exploitabilityPctPot: 0.4,
        rootInspection: {
          nodeId: 0,
          player: 0,
          invest0: 0,
          invest1: 0,
          potBb: spec.potBb,
          actions: [
            { actionIndex: 0, label: 'check', kind: 'check', amountBb: null, nextNodeId: 1, isTerminal: false, frequency: isAceHigh ? 0.6 : 0.4 },
            { actionIndex: 1, label: 'bet 33%', kind: 'bet', amountBb: spec.potBb * 0.33, nextNodeId: 2, isTerminal: false, frequency: isAceHigh ? 0.3 : 0.2 },
            { actionIndex: 2, label: 'bet 75%', kind: 'bet', amountBb: spec.potBb * 0.75, nextNodeId: 3, isTerminal: false, frequency: isAceHigh ? 0.1 : 0.4 },
          ],
          matrix169: [],
          combosByHandClass: {},
        },
      };
    },
    async startRiverSolve() { throw new Error('unused'); },
    async startTurnSolve() { throw new Error('unused'); },
    async inspectNode() { return null; },
    async getConditionedRiverSpot() { return null; },
    cancel() {},
    terminate() {},
  };
}

describe('runAggregateFlopStudy', () => {
  it('solves across flops, classifies bet buckets, and computes aggregate averages', async () => {
    const res = await runAggregateFlopStudy({
      client: mockFlopClient(),
      potBb: 10,
      effectiveStackBb: 90,
      rakePct: 0,
      rakeCapBb: 0,
      oopRange: { AcKc: 1, QhQd: 1 },
      ipRange: { JhJd: 1, Ts9s: 1 },
      flops: CANONICAL_12_FLOPS.slice(0, 2),
    });

    expect(res.cancelled).toBe(false);
    expect(res.rows.length).toBe(2);
    expect(res.rows[0]!.checkPct).toBeCloseTo(60, 1);
    expect(res.rows[0]!.smallBetPct).toBeCloseTo(30, 1);
    expect(res.rows[0]!.medBetPct).toBeCloseTo(10, 1);
    expect(res.summary?.avgCheckPct).toBeCloseTo(50, 1);
    expect(res.summary?.avgTotalBetPct).toBeCloseTo(50, 1);
    expect(summarizeAggregateFlopRows(res.rows)?.count).toBe(2);
  });
});
