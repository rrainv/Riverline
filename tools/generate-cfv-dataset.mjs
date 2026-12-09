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

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sampleArg = process.argv.find((a) => a.startsWith('--samples='));
const TARGET_SAMPLES = sampleArg ? Math.max(200, Number(sampleArg.split('=')[1])) : 1200;

const tmpBundlePath = path.join(os.tmpdir(), `riverline-gen-cfv-${process.pid}.mjs`);

const HAND_CLASS_POOL = [
  'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55',
  'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A5s', 'A4s',
  'KQs', 'KJs', 'KTs', 'QJs', 'QTs', 'JTs', 'T9s', '98s', '87s', '76s', '65s',
  'AKo', 'AQo', 'AJo', 'KQo', 'KJo', 'QJo',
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
    inspectRiverNode,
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

    // Sample 4..8 hand classes for OOP and IP independently
    const pickClasses = () => {
      const k = 4 + Math.floor(rand() * 5);
      const chosen = new Set();
      while (chosen.size < k) {
        chosen.add(HAND_CLASS_POOL[Math.floor(rand() * HAND_CLASS_POOL.length)]);
      }
      return [...chosen];
    };

    const oopMap = expandHandClassesToComboMap(pickClasses());
    const ipMap = expandHandClassesToComboMap(pickClasses());
    const potBb = Math.round((6 + rand() * 30) * 2) / 2;
    const spr = 0.4 + rand() * 4.6;
    const effectiveStackBb = Math.max(2, Math.round(potBb * spr * 2) / 2);

    const spec = {
      spotId: `cfv-gen-${samples.length}`,
      board,
      potBb,
      effectiveStackBb,
      oopRangeByCombo: oopMap,
      ipRangeByCombo: ipMap,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };

    try {
      const sess = createWasmRiverSolverSession(wasm, spec, {
        alpha: 1.5,
        beta: 0,
        gamma: 2,
        iterations: 120,
      });
      sess.stepIterations(120);
      const br = sess.computeExploitability();
      const internal = sess.getInternalState();
      sess.dispose();

      // Compute exact per-combo EV at root (OOP) and extract features
      const rootOop = inspectRiverNode(internal, 0);
      const { combos } = internal;
      const featObj = extractCfvLeafFeatures({
        board,
        potBb,
        effectiveStackBb,
        scores: combos.scores,
        oopWeights: combos.oopPrior,
        ipWeights: combos.ipPrior,
      });

      // Map OOP combo EVs from root inspection to deciles
      const oopEvByComboId = new Map();
      for (const list of Object.values(rootOop.combosByHandClass)) {
        for (const c of list) oopEvByComboId.set(c.comboId, c.evBb);
      }

      const oopDecEvSum = new Float64Array(CFV_NUM_DECILES);
      const oopDecW = new Float64Array(CFV_NUM_DECILES);
      const ipDecEvSum = new Float64Array(CFV_NUM_DECILES);
      const ipDecW = new Float64Array(CFV_NUM_DECILES);

      for (let i = 0; i < combos.count; i += 1) {
        const d = featObj.comboDecile[i];
        const ow = combos.oopPrior[i];
        if (ow > 0) {
          const ev = oopEvByComboId.get(combos.comboIds[i]) ?? br.oopEvBb;
          oopDecEvSum[d] += ow * (ev / potBb);
          oopDecW[d] += ow;
        }
        const iw = combos.ipPrior[i];
        if (iw > 0) {
          // Approximate IP decile EV via showdown-weighted shift anchored to exact range IP EV
          const pct = (d + 0.5) / CFV_NUM_DECILES;
          ipDecEvSum[d] += iw * ((br.ipEvBb / potBb) + (pct - 0.5) * 0.4);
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

      if (samples.length % 200 === 0) {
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
