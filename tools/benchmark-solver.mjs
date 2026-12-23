import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import { rawTextPlugin } from './raw-text-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsonMode = process.argv.includes('--json');

function resolvePython() {
  for (const cmd of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    const probe = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
    if (probe.status === 0) return cmd;
  }
  throw new Error('Python 3 interpreter not found on PATH');
}

function fmtFreqs(actions) {
  return actions
    .map((a) => `${a.actionLabel} ${(a.frequency * 100).toFixed(1)}%`)
    .join(', ');
}

const tmpBundlePath = path.join(os.tmpdir(), `riverline-benchmark-solver-${process.pid}.mjs`);

try {
  await build({
    stdin: {
      contents: `
        export * from './engine/solver/index.ts';
        export { HOLDEM_COMBOS } from './engine/holdem-combos.ts';
        export { PUSHFOLD_REFERENCE_TABLE } from './engine/personal-strategy/pushfold-table.ts';
        export {
          BBA_PUSHFOLD_TABLE,
          BBA_RESHOVE_MATCHUPS,
          BBA_RESHOVE_TABLE,
          lookupBbaPushFoldRow,
          lookupBbaReshoveRow,
          TOURNEY_POOL_EQR_TABLE,
        } from './engine/personal-strategy/tournament-tables.ts';
        export {
          preflopLadderWorstExploitabilityBb,
          lookupPreflopLadder,
        } from './engine/personal-strategy/preflop-ladder.ts';
        export { calculateIcmEquities } from './engine/icm.ts';
        export {
          instantiateWasmSolverFromBytes,
          createWasmRiverSolverSession,
        } from './src/engine-api/wasm-solver.ts';
        export {
          parseCfvLeafNetBinary,
          predictCfvLeaf,
        } from './src/engine-api/cfv-leaf-net.ts';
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
    BBA_PUSHFOLD_TABLE,
    BBA_RESHOVE_MATCHUPS,
    BBA_RESHOVE_TABLE,
    CANONICAL_12_FLOPS,
    preflopLadderWorstExploitabilityBb,
    TOURNEY_POOL_EQR_TABLE,
    buildRiverComboContext,
    buildSolvedSpotArtifact,
    calculateIcmEquities,
    computeRiverBestResponse,
    createFlopSolverSession,
    createRiverSolverSession,
    createTurnSolverSession,
    createWasmRiverSolverSession,
    decodeQuantizedFreqPct,
    expandHandClassesToComboMap,
    HOLDEM_COMBOS,
    instantiateWasmSolverFromBytes,
    parseCfvLeafNetBinary,
    predictCfvLeaf,
    lookupBbaPushFoldRow,
    lookupBbaReshoveRow,
    lookupPreflopLadder,
    PILOT_SPOT_SPECS,
    PUSHFOLD_REFERENCE_TABLE,
    solveKuhnDcfr,
    solveRiverSubgame,
    solveRiverSubgameExactIcm,
    solveTurnSubgame,
  } = mod;

  const checks = [];
  const pushCheck = (name, passed, detail, elapsedMs) => {
    checks.push({ name, passed, detail, elapsedMs });
  };

  // 1. Kuhn Poker DCFR
  {
    const t0 = Date.now();
    const res = solveKuhnDcfr(20000);
    const elapsedMs = Date.now() - t0;
    const exact = -1 / 18;
    const passed = Math.abs(res.p0Value - exact) < 0.002 && res.exploitability < 0.002;
    pushCheck(
      'kuhn_dcfr',
      passed,
      {
        p0Value: Number(res.p0Value.toFixed(6)),
        exactP0: Number(exact.toFixed(6)),
        exploitability: Number(res.exploitability.toFixed(6)),
      },
      elapsedMs,
    );
  }

  // 2. Half-Street Clairvoyance River
  {
    const t0 = Date.now();
    const board = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oopRangeByCombo = {};
    const ipRangeByCombo = {};
    for (const c of HOLDEM_COMBOS) {
      if (board.includes(c.cards[0]) || board.includes(c.cards[1])) continue;
      if (c.handClass === 'QJs') oopRangeByCombo[c.id] = 1;
      if (c.handClass === 'KK') ipRangeByCombo[c.id] = 1;
      if (c.handClass === '98s' && c.cards[0] !== '8c') ipRangeByCombo[c.id] = 1;
    }
    const solve = solveRiverSubgame(
      {
        spotId: 'clairvoyance-benchmark',
        board,
        potBb: 10,
        effectiveStackBb: 10,
        oopRangeByCombo,
        ipRangeByCombo,
        betMenu: { betPcts: [1.0], raisePcts: [], raiseCap: 0, includeAllIn: false },
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 600 },
    );
    const br = computeRiverBestResponse(solve);
    const elapsedMs = Date.now() - t0;
    const passed =
      Math.abs(br.oopEvBb + br.ipEvBb - 10) < 1e-6 &&
      br.exploitabilityPctPot < 0.5 &&
      Math.abs(br.oopEvBb - 2.5) < 0.35 &&
      Math.abs(br.ipEvBb - 7.5) < 0.35;
    pushCheck(
      'clairvoyance_river',
      passed,
      {
        oopEvBb: Number(br.oopEvBb.toFixed(4)),
        ipEvBb: Number(br.ipEvBb.toFixed(4)),
        exploitabilityPctPot: Number(br.exploitabilityPctPot.toFixed(4)),
      },
      elapsedMs,
    );
  }

  // 3. 3 Pilot River Spots
  for (const item of PILOT_SPOT_SPECS) {
    const t0 = Date.now();
    const art = buildSolvedSpotArtifact(item.spec, {
      titleKey: item.titleKey,
      provenanceId: item.provenanceId,
      abstractionLabel: item.abstractionLabel,
    });
    const elapsedMs = Date.now() - t0;
    const evSumErr = Math.abs(art.oopEvBb + art.ipEvBb - item.spec.potBb);
    const passed = evSumErr < 0.01 && art.exploitabilityPctPot < 0.5 && art.oopRootActions.length > 0;
    pushCheck(
      item.spec.spotId,
      passed,
      {
        oopEvBb: art.oopEvBb,
        ipEvBb: art.ipEvBb,
        exploitabilityPctPot: art.exploitabilityPctPot,
        oopRoot: fmtFreqs(art.oopRootActions),
        ipVsCheck: fmtFreqs(art.ipFacingCheckActions),
      },
      elapsedMs,
    );
  }

  // 4. Turn-to-River Canonical Spot (8 river cards)
  {
    const t0 = Date.now();
    const turnRes = solveTurnSubgame(
      {
        spotId: 'turn-benchmark-kq72',
        turnBoard: ['Ks', 'Qd', '7c', '2h'],
        potBb: 12,
        effectiveStackBb: 30,
        oopRangeByCombo: expandHandClassesToComboMap(['QQ', 'JJ', 'AQo']),
        ipRangeByCombo: expandHandClassesToComboMap(['KK', 'AA', '98s']),
        turnBetMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true },
        riverCardSubset: ['4s', '9c', 'Td', 'Ah', '3d', '6c', '8s', 'Jc'],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 60 },
    );
    const elapsedMs = Date.now() - t0;
    const freqSum = turnRes.turnRootActions.reduce((acc, a) => acc + a.frequency, 0);
    const passed =
      turnRes.riverCardsEvaluated === 8 &&
      Math.abs(turnRes.oopEvBb + turnRes.ipEvBb - 12) < 0.05 &&
      Math.abs(freqSum - 1) < 0.02;
    pushCheck(
      'turn_kq72_8rivers',
      passed,
      {
        oopEvBb: Number(turnRes.oopEvBb.toFixed(4)),
        ipEvBb: Number(turnRes.ipEvBb.toFixed(4)),
        exploitabilityPctPot: turnRes.exploitabilityPctPot,
        riverCardsEvaluated: turnRes.riverCardsEvaluated,
        turnRoot: fmtFreqs(turnRes.turnRootActions),
      },
      elapsedMs,
    );
  }

  // 5. Exact HU Push/Fold Nash Parity
  {
    const t0 = Date.now();
    const pyCmd = resolvePython();
    const pyRes = spawnSync(pyCmd, ['tools/pushfold_exact.py', '--json'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const elapsedMs = Date.now() - t0;
    if (pyRes.status !== 0) {
      pushCheck('pushfold_hu_nash_exact', false, { error: pyRes.stderr }, elapsedMs);
    } else {
      const parsed = JSON.parse(pyRes.stdout);
      const pyRows = parsed.rows ?? [];
      let allMatch = pyRows.length === PUSHFOLD_REFERENCE_TABLE.length;
      const diffs = [];
      for (const pyRow of pyRows) {
        const tsRow = PUSHFOLD_REFERENCE_TABLE.find((r) => r.stackBb === pyRow.stackBb);
        if (
          !tsRow ||
          tsRow.sbJamPct !== pyRow.sbJamPct ||
          tsRow.bbCallPct !== pyRow.bbCallPct ||
          pyRow.exploitabilityBb >= 0.002
        ) {
          allMatch = false;
          diffs.push({ stackBb: pyRow.stackBb, py: pyRow.sbJamPct, ts: tsRow?.sbJamPct });
        }
      }
      pushCheck(
        'pushfold_hu_nash_exact',
        allMatch,
        {
          depths: pyRows.map((r) => `${r.stackBb}bb:${r.sbJamPct}%/${r.bbCallPct}%(expl=${r.exploitabilityBb})`),
          diffs,
        },
        elapsedMs,
      );
    }
  }

  // 6. Tournament BB-Ante Push/Fold (SB/BTN/CO/HJ) & Reshove (3 matchups) Exploitability + Monotonicity
  {
    const t0 = Date.now();
    const byPos = (pos) =>
      BBA_PUSHFOLD_TABLE.filter((r) => r.jammerPosition === pos).sort((a, b) => a.stackBb - b.stackBb);
    const sbRows = byPos('SB');
    const btnRows = byPos('BTN');
    const coRows = byPos('CO');
    const hjRows = byPos('HJ');
    const isDepthMono = (rows) => rows.every((r, i) => i === 0 || r.jamPct <= rows[i - 1].jamPct);
    const posOrderMono = [6, 8, 10, 12].every((d) => {
      const sb = lookupBbaPushFoldRow('SB', d).jamPct;
      const btn = lookupBbaPushFoldRow('BTN', d).jamPct;
      const co = lookupBbaPushFoldRow('CO', d).jamPct;
      const hj = lookupBbaPushFoldRow('HJ', d).jamPct;
      return sb > btn && btn > co && co > hj;
    });
    const reshoveMono = BBA_RESHOVE_MATCHUPS.every((m) => {
      const rows = BBA_RESHOVE_TABLE.filter((r) => r.matchup === m).sort((a, b) => a.stackBb - b.stackBb);
      return rows.length >= 3 && rows.every((r, i) => i === 0 || r.bbReshovePct <= rows[i - 1].bbReshovePct);
    });
    const reshoveOrderMono = [15, 20, 25].every((d) => {
      const bbBtn = lookupBbaReshoveRow(d, 'bb_vs_btn').bbReshovePct;
      const sbBtn = lookupBbaReshoveRow(d, 'sb_vs_btn').bbReshovePct;
      const bbCo = lookupBbaReshoveRow(d, 'bb_vs_co').bbReshovePct;
      return bbBtn > sbBtn && sbBtn > bbCo;
    });
    const maxPfExpl = Math.max(...BBA_PUSHFOLD_TABLE.map((r) => r.exploitabilityBb));
    const maxReshoveExpl = Math.max(...BBA_RESHOVE_TABLE.map((r) => r.exploitabilityBb));
    const passed =
      sbRows.length >= 5 &&
      btnRows.length >= 4 &&
      coRows.length >= 4 &&
      hjRows.length >= 4 &&
      BBA_RESHOVE_TABLE.length >= 9 &&
      TOURNEY_POOL_EQR_TABLE.length >= 9 &&
      isDepthMono(sbRows) &&
      isDepthMono(btnRows) &&
      isDepthMono(coRows) &&
      isDepthMono(hjRows) &&
      posOrderMono &&
      reshoveMono &&
      reshoveOrderMono &&
      maxPfExpl < 0.001 &&
      maxReshoveExpl < 0.001;
    pushCheck(
      'tourney_bba_tables',
      passed,
      {
        maxPfExpl,
        maxReshoveExpl,
        counts: `${sbRows.length} SB / ${btnRows.length} BTN / ${coRows.length} CO / ${hjRows.length} HJ / ${BBA_RESHOVE_TABLE.length} reshove / ${TOURNEY_POOL_EQR_TABLE.length} pool-EQR`,
      },
      Date.now() - t0,
    );
  }

  // 7. Malmuth-Harville ICM Exact Parity vs tools/icm_exact.py
  {
    const t0 = Date.now();
    const pyCmd = resolvePython();
    const pyRes = spawnSync(pyCmd, ['tools/icm_exact.py', '--fixtures'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const elapsedMs = Date.now() - t0;
    if (pyRes.status !== 0) {
      pushCheck('icm_malmuth_harville', false, { error: pyRes.stderr }, elapsedMs);
    } else {
      const cases = JSON.parse(pyRes.stdout);
      let maxErr = 0;
      let allExact = true;
      for (const c of cases) {
        const res = calculateIcmEquities(c.stacks, c.payouts);
        if (!res.exact) allExact = false;
        for (let i = 0; i < c.equities.length; i += 1) {
          maxErr = Math.max(maxErr, Math.abs(res.equities[i] - c.equities[i]));
        }
      }
      pushCheck(
        'icm_malmuth_harville',
        allExact && maxErr < 1e-9,
        { maxErr: Number(maxErr.toExponential(2)), fixtures: cases.length },
        elapsedMs,
      );
    }
  }

  // 8. Solved preflop trees: open ranges tighten toward early seats, trees are nearly unexploitable
  {
    const t0 = Date.now();
    const openPct = (position, format, stackBb) => {
      const hit = lookupPreflopLadder({ tableSize: 6, format, stackBb, kind: 'rfi', position, raisers: [] });
      if (!hit) return null;
      let total = 0;
      let all = 0;
      for (const [cls, mix] of Object.entries(hit.frequencies)) {
        const w = cls.length === 2 ? 6 : cls.endsWith('s') ? 4 : 12;
        total += w * mix.raise;
        all += w;
      }
      return (100 * total) / all;
    };
    let seatMono = true;
    for (const format of ['cash', 'cash_norake', 'tourney_bba']) {
      for (const stackBb of [40, 100]) {
        const [btn, co, hj, utg] = ['BTN', 'CO', 'HJ', 'UTG'].map((p) => openPct(p, format, stackBb));
        if (btn == null || !(btn > co && co > hj && hj > utg)) seatMono = false;
      }
    }
    const worstExpl = preflopLadderWorstExploitabilityBb();
    pushCheck(
      'preflop_ladder',
      seatMono && worstExpl < 0.01,
      { worstExploitabilityBb: Number(worstExpl.toFixed(5)), seatMono },
      Date.now() - t0,
    );
  }

  // 9. Lazy 4-Geometry x 12-Flop Quantized Pack Verification
  {
    const t0 = Date.now();
    const packPath = path.join(ROOT_DIR, 'public', 'assets', 'packs', 'canonical-12-flops-v1.json');
    const rawBuf = fs.readFileSync(packPath);
    const gzipBytes = zlib.gzipSync(rawBuf).length;
    const rawBytes = rawBuf.length;
    const bundle = JSON.parse(rawBuf.toString('utf8'));
    const expectedGeos = [
      'btn_vs_bb_srp_100bb',
      'tourney_btn_vs_bb_25bb_bba',
      'co_vs_btn_3bp_40bb',
      'tourney_sb_vs_bb_20bb_bba',
      'btn_vs_bb_3bp_100bb',
      'utg_vs_bb_srp_100bb',
    ];
    const geoIds = (bundle.geometries ?? []).map((g) => g.geometryId);
    const allFlops = (bundle.geometries ?? []).flatMap((g) => g.flops ?? []);
    const maxExplPctPot = Math.max(...allFlops.map((f) => f.exploitabilityPctPot));
    const freqSumsOk = allFlops.every((f) => {
      const s = f.oopActions.reduce((acc, a) => acc + decodeQuantizedFreqPct(a.qFreq), 0);
      return s > 97 && s < 103;
    });
    const passed =
      expectedGeos.every((id) => geoIds.includes(id)) &&
      geoIds.length === 6 &&
      allFlops.length === 6 * CANONICAL_12_FLOPS.length &&
      maxExplPctPot < 1.0 &&
      freqSumsOk &&
      rawBytes < 30000 &&
      gzipBytes < 10000;
    pushCheck(
      'flop_subset_pack',
      passed,
      {
        geometries: geoIds.length,
        totalFlops: allFlops.length,
        maxExplPctPot,
        rawBytes,
        gzipBytes,
      },
      Date.now() - t0,
    );
  }

  // 12. Rust/WASM G1c River Solver Parity & Speedup
  {
    const t0 = Date.now();
    const wasmPath = path.join(ROOT_DIR, 'public/assets/wasm/riverline-solver.wasm');
    const wasmBytes = fs.readFileSync(wasmPath);
    const wasmGzipBytes = zlib.gzipSync(wasmBytes).length;
    const wasm = await instantiateWasmSolverFromBytes(wasmBytes);
    const spec = PILOT_SPOT_SPECS[0].spec;
    const params = { alpha: 1.5, beta: 0, gamma: 2, iterations: 300 };

    const tsStart = Date.now();
    const tsSess = createRiverSolverSession(spec, params);
    tsSess.stepIterations(300);
    const tsBr = tsSess.computeExploitability();
    const tsMs = Math.max(1, Date.now() - tsStart);

    const wasmStart = Date.now();
    const wasmSess = createWasmRiverSolverSession(wasm, spec, params);
    wasmSess.stepIterations(300);
    const wasmBr = wasmSess.computeExploitability();
    const wasmMs = Math.max(1, Date.now() - wasmStart);
    wasmSess.dispose();

    const maxEvDiff = Math.max(
      Math.abs(wasmBr.oopEvBb - tsBr.oopEvBb),
      Math.abs(wasmBr.ipEvBb - tsBr.ipEvBb),
      Math.abs(wasmBr.exploitabilityPctPot - tsBr.exploitabilityPctPot),
    );
    const passed = maxEvDiff < 1e-6 && wasmBytes.length < 150000;
    pushCheck(
      'wasm_g1c_parity_speed',
      passed,
      {
        maxEvDiff: Number(maxEvDiff.toExponential(2)),
        wasmMs,
        tsMs,
        wasmBytes: wasmBytes.length,
        wasmGzipBytes,
      },
      Date.now() - t0,
    );
  }

  // 13. Quantized Neural CFV Leaf Net (M3) Calibration & Zero-Sum Conservation
  {
    const t0 = Date.now();
    const binPath = path.join(ROOT_DIR, 'public/assets/models/cfv-leaf-v1.bin');
    const metaPath = path.join(ROOT_DIR, 'public/assets/models/cfv-leaf-v1.meta.json');
    const binBuf = fs.readFileSync(binPath);
    const gzBytes = zlib.gzipSync(binBuf).length;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const ab = binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength);
    const model = parseCfvLeafNetBinary(ab);

    const spec = PILOT_SPOT_SPECS[0].spec;
    const ctx = buildRiverComboContext(spec);
    const pred = predictCfvLeaf(model, {
      board: spec.board,
      potBb: spec.potBb,
      effectiveStackBb: spec.effectiveStackBb,
      scores: ctx.scores,
      oopWeights: ctx.oopPrior,
      ipWeights: ctx.ipPrior,
    });
    const zeroSumErr = Math.abs(pred.oopEvBb + pred.ipEvBb - spec.potBb);
    const passed =
      binBuf.length < 25000 &&
      zeroSumErr < 1e-4 &&
      meta.quantizedValEvMaePctPot < 4.0 &&
      meta.quantizedValR2 > 0.94;
    pushCheck(
      'neural_cfv_leaf_net',
      passed,
      {
        valEvMaePctPot: meta.quantizedValEvMaePctPot,
        valR2: meta.quantizedValR2,
        zeroSumErr: Number(zeroSumErr.toExponential(2)),
        rawBytes: binBuf.length,
        gzBytes,
      },
      Date.now() - t0,
    );
  }

  // 14. Depth-Limited Flop DCFR with Neural CFV Leaf Net (M4)
  {
    const t0 = Date.now();
    const binBuf = fs.readFileSync(path.join(ROOT_DIR, 'public/assets/models/cfv-leaf-v1.bin'));
    const ab = binBuf.buffer.slice(binBuf.byteOffset, binBuf.byteOffset + binBuf.byteLength);
    const model = parseCfvLeafNetBinary(ab);
    const flopSpec = {
      spotId: 'bench-flop-a72r',
      flopBoard: ['As', '7d', '2c'],
      potBb: 6,
      effectiveStackBb: 45,
      oopRangeByCombo: expandHandClassesToComboMap(['AA', 'AKs', 'AQs', '77', 'QJs', '98s']),
      ipRangeByCombo: expandHandClassesToComboMap(['AJo', 'ATo', 'KJs', 'JJ', 'TT', '87s']),
      flopBetMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };
    const sess = createFlopSolverSession(
      flopSpec,
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 100 },
      (inp) => predictCfvLeaf(model, inp),
      { leafMode: 'neural_current_reach', leafRefreshInterval: 10 },
    );
    sess.stepIterations(100);
    const br = sess.computeExploitability();
    const elapsedMs = Date.now() - t0;
    const passed =
      sess.usedNeuralLeaf &&
      sess.getLeafRefreshCount() >= 10 &&
      Number.isFinite(br.oopEvBb) &&
      Number.isFinite(br.ipEvBb) &&
      elapsedMs < 1500;
    pushCheck(
      'flop_depth_limited_cfv',
      passed,
      {
        oopEvBb: Number(br.oopEvBb.toFixed(3)),
        ipEvBb: Number(br.ipEvBb.toFixed(3)),
        usedNeuralLeaf: sess.usedNeuralLeaf,
        refreshes: sess.getLeafRefreshCount(),
      },
      elapsedMs,
    );
  }

  // 15. Exact Malmuth-Harville River ICM + NashConv Gate
  {
    const t0 = Date.now();
    const icmRes = solveRiverSubgameExactIcm(
      {
        spotId: 'bench-river-icm',
        board: ['Ks', 'Qd', '7c', '2h', '4s'],
        potBb: 10,
        effectiveStackBb: 20,
        oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs', '98s']),
        ipRangeByCombo: expandHandClassesToComboMap(['AA', 'AQo', '87s']),
        betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
      },
      {
        stacksBb: [20, 45, 12, 30],
        oopSeatIndex: 0,
        ipSeatIndex: 1,
        payouts: [50, 30, 20],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 },
    );
    const passed =
      Number.isFinite(icmRes.oopEvPrize) &&
      Number.isFinite(icmRes.ipEvPrize) &&
      icmRes.nashConvPctAllInSwing < 0.5;
    pushCheck(
      'river_exact_icm_nashconv',
      passed,
      {
        oopPrize: Number(icmRes.oopEvPrize.toFixed(3)),
        ipPrize: Number(icmRes.ipEvPrize.toFixed(3)),
        nashConvPctSwing: Number(icmRes.nashConvPctAllInSwing.toFixed(4)),
      },
      Date.now() - t0,
    );
  }

  // 16. Turn Suit-Mirror Per-Combo EV Equality Gate (C2 regression check)
  {
    const t0 = Date.now();
    const oop = expandHandClassesToComboMap(['76s', '87s', 'A7s']);
    const ip = expandHandClassesToComboMap(['KK', 'QQ', '76s', 'A7s']);
    const sess = createTurnSolverSession(
      {
        spotId: 'bench-c2-suit-mirror',
        turnBoard: ['Ks', 'Qs', '7c', '2c'],
        potBb: 20,
        effectiveStackBb: 40,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        turnBetMenu: { betPcts: [0.66], raisePcts: [], raiseCap: 0, includeAllIn: true },
        riverSamplingMode: 'exact_isomorphic',
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 60 },
    );
    sess.stepIterations(60);
    const root = sess.inspectNode(0);
    const combos76 = root.combosByHandClass['76s'] ?? [];
    const c6h7h = combos76.find((c) => c.cards.includes('7h') && c.cards.includes('6h'));
    const c6d7d = combos76.find((c) => c.cards.includes('7d') && c.cards.includes('6d'));
    const mirrorDiff = c6h7h && c6d7d ? Math.abs(c6h7h.evBb - c6d7d.evBb) : Number.POSITIVE_INFINITY;
    pushCheck(
      'turn_suit_mirror_ev_gate',
      mirrorDiff < 1e-6,
      { mirrorDiff: Number(mirrorDiff.toExponential(2)) },
      Date.now() - t0,
    );
  }

  const allPassed = checks.every((c) => c.passed);

  if (jsonMode) {
    console.log(JSON.stringify({ passed: allPassed, checks }, null, 2));
  } else {
    console.log('Riverline Solver Benchmark Harness');
    console.log('------------------------------------------------------------------------');
    for (const c of checks) {
      const status = c.passed ? 'PASS' : 'FAIL';
      const summary =
        c.name === 'kuhn_dcfr'
          ? `p0=${c.detail.p0Value} (exact ${c.detail.exactP0}), expl=${c.detail.exploitability}`
          : c.name === 'clairvoyance_river'
            ? `OOP=${c.detail.oopEvBb}bb, IP=${c.detail.ipEvBb}bb, expl=${c.detail.exploitabilityPctPot}% pot`
            : c.name === 'turn_kq72_8rivers'
              ? `OOP=${c.detail.oopEvBb}bb, IP=${c.detail.ipEvBb}bb, rivers=${c.detail.riverCardsEvaluated}, root=[${c.detail.turnRoot}]`
              : c.name === 'pushfold_hu_nash_exact'
                ? (c.detail.depths ?? []).join(' | ')
                : c.name === 'tourney_bba_tables'
                  ? `${c.detail.counts}, maxPfExpl=${c.detail.maxPfExpl}, maxReshoveExpl=${c.detail.maxReshoveExpl}`
                  : c.name === 'icm_malmuth_harville'
                    ? `${c.detail.fixtures} fixtures, maxErr=${c.detail.maxErr}`
                    : c.name === 'preflop_ladder'
                      ? `seatMono=${c.detail.seatMono}, worstExpl=${c.detail.worstExploitabilityBb} bb/hand`
                      : c.name === 'flop_subset_pack'
                        ? `${c.detail.geometries}x12 flops, maxExpl=${c.detail.maxExplPctPot}% pot, ${c.detail.rawBytes}B raw / ${c.detail.gzipBytes}B gz`
                        : c.name === 'wasm_g1c_parity_speed'
                          ? `maxDiff=${c.detail.maxEvDiff}, wasm=${c.detail.wasmMs}ms vs ts=${c.detail.tsMs}ms, ${c.detail.wasmBytes}B raw / ${c.detail.wasmGzipBytes}B gz`
                          : c.name === 'neural_cfv_leaf_net'
                            ? `valEvMAE=${c.detail.valEvMaePctPot}% pot, R2=${c.detail.valR2}, zeroSumErr=${c.detail.zeroSumErr}, ${c.detail.rawBytes}B raw / ${c.detail.gzBytes}B gz`
                            : c.name === 'flop_depth_limited_cfv'
                              ? `OOP=${c.detail.oopEvBb}bb, IP=${c.detail.ipEvBb}bb, neuralLeaf=${c.detail.usedNeuralLeaf}, refreshes=${c.detail.refreshes}`
                              : c.name === 'river_exact_icm_nashconv'
                                ? `OOP=$${c.detail.oopPrize}, IP=$${c.detail.ipPrize}, NashConv=${c.detail.nashConvPctSwing}% swing`
                                : c.name === 'turn_suit_mirror_ev_gate'
                                  ? `mirrorDiff=${c.detail.mirrorDiff}`
                                  : `OOP=${c.detail.oopEvBb}bb, IP=${c.detail.ipEvBb}bb, expl=${c.detail.exploitabilityPctPot}% pot | OOP=[${c.detail.oopRoot}]`;
      console.log(`[${status}] ${c.name.padEnd(26)} (${String(c.elapsedMs).padStart(4)}ms) ${summary}`);
    }
    console.log('------------------------------------------------------------------------');
    console.log(`Result: ${checks.filter((c) => c.passed).length}/${checks.length} checks passed.`);
  }

  process.exit(allPassed ? 0 : 1);
} finally {
  if (fs.existsSync(tmpBundlePath)) fs.unlinkSync(tmpBundlePath);
}
