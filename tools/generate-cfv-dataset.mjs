/**
 * Offline Dataset Generator for M3 Local Neural CFV Leaf Net.
 * Uses the compiled Rust/WASM G1c solver (`public/assets/wasm/riverline-solver.wasm`)
 * to solve diverse River subgames and record exact 26-dim features -> 20-dim decile CFVs + range EVs.
 *
 * Usage: node tools/generate-cfv-dataset.mjs [--samples=1200]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rawTextPlugin } from './raw-text-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sampleArg = process.argv.find((a) => a.startsWith('--samples='));
const TARGET_SAMPLES = sampleArg ? Math.max(200, Number(sampleArg.split('=')[1])) : 1200;

const tmpBundlePath = path.join(os.tmpdir(), `riverline-gen-cfv-${process.pid}.mjs`);

const HAND_CLASS_POOL = [
  'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
  'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
  'KQs', 'KJs', 'KTs', 'K9s', 'QJs', 'QTs', 'Q9s', 'JTs', 'J9s', 'T9s', 'T8s',
  '98s', '97s', '87s', '86s', '76s', '65s', '54s',
  'AKo', 'AQo', 'AJo', 'ATo', 'KQo', 'KJo', 'KTo', 'QJo', 'QTo', 'JTo',
];

function makePrng(seedInit) {
  let s = seedInit >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

try {
  await build({
    stdin: {
      contents: `
        export * from './engine/solver/index.ts';
        export * from './engine/solver/cfv-features.ts';
        export { HOLDEM_DECK } from './engine/holdem-combos.ts';
        export {
          instantiateWasmSolverFromBytes,
          createWasmRiverSolverSession,
        } from './src/engine-api/wasm-solver.ts';
      `,
      resolveDir: ROOT_DIR,
      loader: 'ts',
    },
    bundle: true,
    plugins: [rawTextPlugin],
    format: 'esm',
    platform: 'node',
    outfile: tmpBundlePath,
    logLevel: 'silent',
  });

  const mod = await import(pathToFileURL(tmpBundlePath).href);
  const {
    CFV_NUM_DECILES,
    HOLDEM_DECK,
    createWasmRiverSolverSession,
    expandHandClassesToComboMap,
    extractCfvLeafFeatures,
    instantiateWasmSolverFromBytes,
  } = mod;

  const wasmBytes = fs.readFileSync(path.join(ROOT_DIR, 'public/assets/wasm/riverline-solver.wasm'));
  const wasm = await instantiateWasmSolverFromBytes(wasmBytes);
  const rand = makePrng(0x52495645);

  const deck = [...HOLDEM_DECK];
  const samples = [];
  const t0 = Date.now();
  let attempts = 0;

  while (samples.length < TARGET_SAMPLES && attempts < TARGET_SAMPLES * 3) {
    attempts += 1;
    // Shuffle first 5 cards for a random river board
    for (let i = 0; i < 5; i += 1) {
      const j = i + Math.floor(rand() * (deck.length - i));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    const board = [deck[0], deck[1], deck[2], deck[3], deck[4]];

    // Sample 4..10 hand classes with mixed archetypes (random, polarized, linear)
    const pickClasses = () => {
      const mode = rand();
      const k = 4 + Math.floor(rand() * 7);
      const chosen = new Set();
      if (mode < 0.35) {
        // Polarized: mix top 12 + bottom 16
        while (chosen.size < k) {
          const idx =
            rand() < 0.5
              ? Math.floor(rand() * 14)
              : HAND_CLASS_POOL.length - 1 - Math.floor(rand() * 18);
          chosen.add(HAND_CLASS_POOL[idx]);
        }
      } else if (mode < 0.65) {
        // Capped / mid-strength bluff-catcher range
        while (chosen.size < k) {
          const idx = 4 + Math.floor(rand() * (HAND_CLASS_POOL.length - 8));
          chosen.add(HAND_CLASS_POOL[idx]);
        }
      } else {
        while (chosen.size < k) {
          chosen.add(HAND_CLASS_POOL[Math.floor(rand() * HAND_CLASS_POOL.length)]);
        }
      }
      return [...chosen];
    };

    const oopMap = expandHandClassesToComboMap(pickClasses());
    const ipMap = expandHandClassesToComboMap(pickClasses());
    const potBb = Math.round((4 + rand() * 36) * 2) / 2;
    const spr = 0.25 + rand() * 7.25;
    const effectiveStackBb = Math.max(1.5, Math.round(potBb * spr * 2) / 2);

    const menuChoice = rand();
    const betPcts = menuChoice < 0.33 ? [0.33, 0.75] : menuChoice < 0.67 ? [0.5, 1.0] : [0.75, 1.25];
    const spec = {
      spotId: `cfv-gen-${samples.length}`,
      board,
      potBb,
      effectiveStackBb,
      oopRangeByCombo: oopMap,
      ipRangeByCombo: ipMap,
      betMenu: { betPcts, raisePcts: [], raiseCap: 0, includeAllIn: true },
    };

    try {
      const sess = createWasmRiverSolverSession(wasm, spec, {
        alpha: 1.5,
        beta: 0,
        gamma: 2,
        iterations: 100,
      });
      sess.stepIterations(100);
      const br = sess.computeExploitability();
      const { oopEvByCombo, ipEvByCombo } = sess.getRootComboEvs();
      const internal = sess.getInternalState();
      sess.dispose();

      const { combos } = internal;
      const featObj = extractCfvLeafFeatures({
        board,
        potBb,
        effectiveStackBb,
        scores: combos.scores,
        oopWeights: combos.oopPrior,
        ipWeights: combos.ipPrior,
      });

      const oopDecEvSum = new Float64Array(CFV_NUM_DECILES);
      const oopDecW = new Float64Array(CFV_NUM_DECILES);
      const ipDecEvSum = new Float64Array(CFV_NUM_DECILES);
      const ipDecW = new Float64Array(CFV_NUM_DECILES);

      for (let i = 0; i < combos.count; i += 1) {
        const d = featObj.comboDecile[i];
        const ow = combos.oopPrior[i];
        if (ow > 0) {
          oopDecEvSum[d] += ow * (oopEvByCombo[i] / potBb);
          oopDecW[d] += ow;
        }
        const iw = combos.ipPrior[i];
        if (iw > 0) {
          ipDecEvSum[d] += iw * (ipEvByCombo[i] / potBb);
          ipDecW[d] += iw;
        }
      }

      const targetDeciles = new Array(CFV_NUM_DECILES * 2).fill(0);
      for (let d = 0; d < CFV_NUM_DECILES; d += 1) {
        targetDeciles[d] =
          oopDecW[d] > 0 ? Number((oopDecEvSum[d] / oopDecW[d]).toFixed(4)) : Number((br.oopEvBb / potBb).toFixed(4));
        targetDeciles[CFV_NUM_DECILES + d] =
          ipDecW[d] > 0 ? Number((ipDecEvSum[d] / ipDecW[d]).toFixed(4)) : Number((br.ipEvBb / potBb).toFixed(4));
      }

      samples.push({
        x: Array.from(featObj.features, (v) => Number(v.toFixed(5))),
        y: targetDeciles,
        oopEvPctPot: Number((br.oopEvBb / potBb).toFixed(5)),
        ipEvPctPot: Number((br.ipEvBb / potBb).toFixed(5)),
        explPctPot: Number(br.exploitabilityPctPot.toFixed(3)),
      });

      if (samples.length % 2500 === 0) {
        console.log(`Generated ${samples.length}/${TARGET_SAMPLES} WASM DCFR spots (${Date.now() - t0} ms)...`);
      }
    } catch {
      // Skip degenerate zero-disjoint-weight random range pairs
    }
  }

  const outDir = path.join(ROOT_DIR, 'tools/data');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'cfv-river-dataset-v1.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({
      schemaVersion: 1,
      generator: 'wasm-g1c-river-dcfr-120',
      sampleCount: samples.length,
      featureDim: 26,
      outputDim: 20,
      samples,
    }),
  );
  console.log(`Saved ${samples.length} exact WASM DCFR spots to ${outPath} in ${Date.now() - t0} ms.`);
} finally {
  if (fs.existsSync(tmpBundlePath)) fs.unlinkSync(tmpBundlePath);
}
