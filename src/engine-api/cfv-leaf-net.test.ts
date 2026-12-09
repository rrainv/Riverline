import { describe, expect, it } from 'vitest';
import {
  buildRiverComboContext,
  expandHandClassesToComboMap,
  solveRiverSubgame,
} from '../../engine';
import { parseCfvLeafNetBinary, predictCfvLeaf } from './cfv-leaf-net';

async function readModelBuffer(): Promise<ArrayBuffer> {
  const fsId = 'node:fs';
  const pathId = 'node:path';
  const fs = (await import(/* @vite-ignore */ fsId)) as {
    readFileSync(p: string): Uint8Array;
  };
  const path = (await import(/* @vite-ignore */ pathId)) as {
    resolve(...parts: string[]): string;
  };
  const bytes = new Uint8Array(fs.readFileSync(path.resolve('public/assets/models/cfv-leaf-v1.bin')));
  return bytes.buffer;
}

describe('Quantized Neural CFV Leaf Net (M3)', () => {
  it('parses the 7.6 KB int8 binary, conserves exact pot EV, and tracks DCFR EV closely', async () => {
    const buf = await readModelBuffer();
    expect(buf.byteLength).toBeLessThan(16_000);
    const model = parseCfvLeafNetBinary(buf);
    expect(model.version).toBe(1);
    expect(model.inDim).toBe(26);
    expect(model.outDim).toBe(20);

    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['KK', 'AQo', 'QJs', 'JJ', '98s']);
    const ip = expandHandClassesToComboMap(['AA', 'KJs', 'AQo', 'TT', '87s']);
    const spec = {
      spotId: 'cfv-net-check',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };

    const exact = solveRiverSubgame(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 120 });
    const ctx = buildRiverComboContext(spec);
    const pred = predictCfvLeaf(model, {
      board,
      potBb: spec.potBb,
      effectiveStackBb: spec.effectiveStackBb,
      scores: ctx.scores,
      oopWeights: ctx.oopPrior,
      ipWeights: ctx.ipPrior,
    });

    // Exact zero-sum pot conservation
    expect(Math.abs(pred.oopEvBb + pred.ipEvBb - spec.potBb)).toBeLessThan(1e-4);
    expect(pred.oopComboEvBb.length).toBe(ctx.count);
    // Reasonable calibration vs exact DCFR on unseen spot (< 12% pot single-spot tolerance)
    expect(Math.abs(pred.oopEvBb - exact.oopEvBb) / spec.potBb).toBeLessThan(0.12);
  });
});
