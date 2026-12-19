import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRiverComboContext,
  expandHandClassesToComboMap,
  solveRiverSubgame,
} from '../../engine';
import {
  loadCfvLeafNet,
  parseCfvLeafNetBinary,
  predictCfvLeaf,
  resetCfvLeafNetCache,
} from './cfv-leaf-net';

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
  afterEach(() => {
    vi.unstubAllGlobals();
    resetCfvLeafNetCache();
  });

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

  it('rejects truncated buffers, h1Dim != h2Dim, oversized dims, and non-finite floats without OOM', async () => {
    expect(() => parseCfvLeafNetBinary(new ArrayBuffer(12))).toThrow(/< 24 bytes/);

    const realBuf = await readModelBuffer();
    // Truncated payload
    expect(() => parseCfvLeafNetBinary(realBuf.slice(0, realBuf.byteLength - 4))).toThrow(
      /byte length/,
    );

    // Mismatched h1Dim !== h2Dim
    const mismatchBuf = realBuf.slice(0);
    new DataView(mismatchBuf).setUint32(16, 32, true);
    expect(() => parseCfvLeafNetBinary(mismatchBuf)).toThrow(/mismatch/);

    // Oversized h1Dim (0x7fffffff) rejected before allocation
    const oomBuf = realBuf.slice(0);
    const oomView = new DataView(oomBuf);
    oomView.setUint32(12, 0x7fffffff, true);
    oomView.setUint32(16, 0x7fffffff, true);
    expect(() => parseCfvLeafNetBinary(oomBuf)).toThrow(/Invalid CFV hidden dim/);

    // Non-finite scale float rejected
    const nanScaleBuf = realBuf.slice(0);
    new DataView(nanScaleBuf).setFloat32(24, Number.NaN, true);
    expect(() => parseCfvLeafNetBinary(nanScaleBuf)).toThrow(/Non-finite CFV layer scale/);

    // Non-finite bias float rejected
    const infBiasBuf = realBuf.slice(0);
    new DataView(infBiasBuf).setFloat32(28, Number.POSITIVE_INFINITY, true);
    expect(() => parseCfvLeafNetBinary(infBiasBuf)).toThrow(/Non-finite CFV layer bias/);
  });

  it('resets loadingPromise when fetch fails so subsequent loadCfvLeafNet calls retry cleanly', async () => {
    resetCfvLeafNetCache();
    const realBuf = await readModelBuffer();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new Error('network offline'))
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => realBuf,
      });
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadCfvLeafNet('/test-cfv.bin')).toBeNull();
    expect(await loadCfvLeafNet('/test-cfv.bin')).toBeNull();
    const loaded = await loadCfvLeafNet('/test-cfv.bin');
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
