import { describe, expect, it } from 'vitest';
import packJson from '../../../public/assets/packs/canonical-12-flops-v1.json';
import {
  CANONICAL_12_FLOPS,
  decodeQuantizedFreqPct,
  type QuantizedFlopSubsetBundle,
} from '../../engine-api';
import { loadCanonicalFlopSubsetPack, resetFlopPackCache } from './flopPackLoader';

describe('Slice 4 Lazy Quantized 12-Flop Subset Pack', () => {
  it('loads and validates the static quantized 12-flop DCFR pack outside engine-core', async () => {
    resetFlopPackCache();
    const raw = packJson as unknown as QuantizedFlopSubsetBundle;

    const fakeFetch = (async () => ({
      ok: true,
      json: async () => raw,
    })) as unknown as typeof fetch;

    const loaded = await loadCanonicalFlopSubsetPack(fakeFetch);
    expect(loaded).not.toBeNull();
    expect(loaded!.schemaVersion).toBe(1);
    expect(loaded!.geometries.length).toBe(2);

    for (const geo of loaded!.geometries) {
      expect(geo.flops.length).toBe(CANONICAL_12_FLOPS.length);
      for (const row of geo.flops) {
        expect(row.exploitabilityPctPot).toBeLessThan(2.5);
        const pctSum = row.oopActions.reduce((acc, a) => acc + decodeQuantizedFreqPct(a.qFreq), 0);
        expect(pctSum).toBeGreaterThan(97);
        expect(pctSum).toBeLessThan(103);
      }
    }
  });
});
