import { describe, expect, it } from 'vitest';
import {
  createRiverSolverSession,
  evaluateSevenCodesUnchecked,
  expandHandClassesToComboMap,
  inspectRiverNode,
  type RiverSubgameSpec,
} from '../../engine';
import {
  createWasmRiverSolverSession,
  instantiateWasmSolverFromBytes,
} from './wasm-solver';

async function readWasmBytes(): Promise<Uint8Array<ArrayBuffer>> {
  const fsId = 'node:fs';
  const pathId = 'node:path';
  const fs = (await import(/* @vite-ignore */ fsId)) as {
    readFileSync(p: string): Uint8Array;
  };
  const path = (await import(/* @vite-ignore */ pathId)) as {
    resolve(...parts: string[]): string;
  };
  return new Uint8Array(fs.readFileSync(path.resolve('public/assets/wasm/riverline-solver.wasm')));
}

describe('Rust/WASM Solver Core (G1c) parity vs TypeScript reference', () => {
  it('matches evaluateSevenCodesUnchecked bit-for-bit across 2,000 random 7-card hands', async () => {
    const bytes = await readWasmBytes();
    const wasm = await instantiateWasmSolverFromBytes(bytes);
    expect(wasm.wasm_solver_abi_version()).toBe(1);

    let seed = 0x12345678;
    const nextU32 = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };

    const deck = Array.from({ length: 52 }, (_, i) => i);
    for (let trial = 0; trial < 2000; trial += 1) {
      for (let i = 0; i < 7; i += 1) {
        const j = i + (nextU32() % (52 - i));
        const tmp = deck[i]!;
        deck[i] = deck[j]!;
        deck[j] = tmp;
      }
      const tsScore = evaluateSevenCodesUnchecked(
        deck[0]!,
        deck[1]!,
        deck[2]!,
        deck[3]!,
        deck[4]!,
        deck[5]!,
        deck[6]!,
      );
      const wasmScore = wasm.wasm_eval_seven_codes(
        deck[0]!,
        deck[1]!,
        deck[2]!,
        deck[3]!,
        deck[4]!,
        deck[5]!,
        deck[6]!,
      );
      expect(wasmScore).toBe(tsScore);
    }
  });

  it('matches TS River DCFR (unlocked GTO & bucket-locked) to < 1e-6 bb and < 1e-6% pot', async () => {
    const bytes = await readWasmBytes();
    const wasm = await instantiateWasmSolverFromBytes(bytes);

    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['KK', 'QJs', '98s', 'AQo', 'TT']);
    const ip = expandHandClassesToComboMap(['AA', 'AQo', '87s', 'JJ', 'KJs']);

    const baseSpec: RiverSubgameSpec = {
      spotId: 'wasm-parity-gto',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      rakePct: 0.05,
      rakeCapBb: 2.5,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
    };

    const params = { alpha: 1.5, beta: 0, gamma: 2, iterations: 120 };
    const tsSession = createRiverSolverSession(baseSpec, params);
    const wasmSession = createWasmRiverSolverSession(wasm, baseSpec, params);

    tsSession.stepIterations(120);
    wasmSession.stepIterations(120);

    const tsBr = tsSession.computeExploitability();
    const wasmBr = wasmSession.computeExploitability();

    expect(Math.abs(wasmBr.oopEvBb - tsBr.oopEvBb)).toBeLessThan(1e-6);
    expect(Math.abs(wasmBr.ipEvBb - tsBr.ipEvBb)).toBeLessThan(1e-6);
    expect(Math.abs(wasmBr.exploitabilityPctPot - tsBr.exploitabilityPctPot)).toBeLessThan(1e-6);

    const tsRoot = inspectRiverNode(tsSession.getInternalState(), 0);
    const wasmRoot = inspectRiverNode(wasmSession.getInternalState(), 0);
    expect(wasmRoot.actions.length).toBe(tsRoot.actions.length);
    for (let a = 0; a < tsRoot.actions.length; a += 1) {
      expect(Math.abs(wasmRoot.actions[a]!.frequency - tsRoot.actions[a]!.frequency)).toBeLessThan(1e-5);
    }

    // Bucket-aware node-lock parity
    const betAct = tsRoot.actions.find((a) => a.kind === 'bet')!;
    const lockedSpec: RiverSubgameSpec = {
      ...baseSpec,
      spotId: 'wasm-parity-locked',
      nodeLocks: [
        {
          nodeId: betAct.nextNodeId,
          actionFrequencies: [0.2, 0.7, 0.1, 0.0],
          bucketActionFrequencies: {
            strong: [0.0, 0.4, 0.6, 0.0],
            medium: [0.1, 0.85, 0.05, 0.0],
            weak: [0.9, 0.1, 0.0, 0.0],
          },
        },
      ],
    };

    const tsLocked = createRiverSolverSession(lockedSpec, params);
    const wasmLocked = createWasmRiverSolverSession(wasm, lockedSpec, params);
    tsLocked.stepIterations(100);
    wasmLocked.stepIterations(100);
    const tsLockedBr = tsLocked.computeExploitability();
    const wasmLockedBr = wasmLocked.computeExploitability();
    expect(Math.abs(wasmLockedBr.oopEvBb - tsLockedBr.oopEvBb)).toBeLessThan(1e-6);
    expect(Math.abs(wasmLockedBr.ipEvBb - tsLockedBr.ipEvBb)).toBeLessThan(1e-6);

    wasmSession.dispose();
    wasmLocked.dispose();
  });
});
