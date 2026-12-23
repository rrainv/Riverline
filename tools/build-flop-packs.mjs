import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rawTextPlugin } from './raw-text-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_PATH = path.join(ROOT_DIR, 'public', 'assets', 'packs', 'canonical-12-flops-v1.json');
const tmpBundlePath = path.join(os.tmpdir(), `riverline-build-flop-packs-${process.pid}.mjs`);

function pickRepresentativeTurns(flopCards, deck) {
  const blocked = new Set(flopCards);
  const candidates = deck.filter((c) => !blocked.has(c));
  // Pick 3 diverse turn cards (high brick, mid connector, low offsuit) deterministically
  const picks = [];
  for (const targetRank of ['A', '9', '3', 'K', '6']) {
    const found = candidates.find((c) => c[0] === targetRank && !picks.includes(c));
    if (found) picks.push(found);
    if (picks.length === 3) break;
  }
  return picks;
}

try {
  await build({
    stdin: {
      contents: `
        export * from './engine/solver/index.ts';
        export { HOLDEM_DECK } from './engine/holdem-combos.ts';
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
  const { CANONICAL_12_FLOPS, expandHandClassesToComboMap, HOLDEM_DECK, solveTurnSubgame } = mod;

  const oopSrp = expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', '99', 'AQs', 'AJs', 'KQs', 'QJs', 'JTs', '98s', '76s', 'AQo', 'KQo']);
  const ipSrp = expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', '88', '77', 'AKs', 'AQs', 'AJs', 'ATs', 'KQs', 'KJs', 'QJs', 'T9s', '87s', 'AKo', 'AQo']);
  const oop3bp = expandHandClassesToComboMap(['QQ', 'JJ', 'TT', '99', '88', 'AQs', 'AJs', 'ATs', 'KQs', 'KJs', 'QJs', 'JTs', 'T9s', 'AQo', 'KQo']);
  const ip3bp = expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', 'AKs', 'AQs', 'AJs', 'A5s', 'A4s', 'KQs', 'KJs', 'QJs', 'JTs', 'AKo', 'AQo']);
  const oopSbSrp = expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', 'AQs', 'AJs', 'ATs', 'KQs', 'KJs', 'QJs', 'JTs', '98s', 'AQo', 'KQo']);
  const ipBbSrp = expandHandClassesToComboMap(['TT', '99', '88', '77', '66', 'AJs', 'ATs', 'A9s', 'KJs', 'KTs', 'QJs', 'QTs', 'JTs', 'T9s', '98s', '87s', '76s', 'KQo']);

  const geometryConfigs = [
    {
      geometryId: 'btn_vs_bb_srp_100bb',
      label: 'Cash 100bb · BTN vs BB SRP (Check / 33% / 75%)',
      potBb: 5.5,
      effectiveStackBb: 97.5,
      abstractionLabel: '12-flop stratified 2-street DCFR · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: oopSrp,
      ipRange: ipSrp,
      iterations: 360,
    },
    {
      geometryId: 'tourney_btn_vs_bb_25bb_bba',
      label: 'Tourney 25bb BB Ante · BTN vs BB SRP (Check / 33% / 75%)',
      potBb: 5.9,
      effectiveStackBb: 22.8,
      abstractionLabel: '12-flop stratified 2-street DCFR · 25bb BBA · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: oopSrp,
      ipRange: ipSrp,
      iterations: 360,
    },
    {
      geometryId: 'co_vs_btn_3bp_40bb',
      label: 'Cash/MTT 40bb · CO vs BTN 3-Bet Pot (Check / 33% / 75%)',
      potBb: 16.5,
      effectiveStackBb: 32.5,
      abstractionLabel: '12-flop stratified 2-street DCFR · 40bb 3BP · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: oop3bp,
      ipRange: ip3bp,
      iterations: 360,
    },
    {
      geometryId: 'tourney_sb_vs_bb_20bb_bba',
      label: 'Tourney 20bb BB Ante · SB vs BB SRP (Check / 33% / 75%)',
      potBb: 6.0,
      effectiveStackBb: 17.5,
      abstractionLabel: '12-flop stratified 2-street DCFR · 20bb BBA SB vs BB · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: oopSbSrp,
      ipRange: ipBbSrp,
      iterations: 360,
    },
    {
      geometryId: 'btn_vs_bb_3bp_100bb',
      label: 'Cash 100bb · BTN vs BB 3-Bet Pot (Check / 33% / 75%)',
      potBb: 18.0,
      effectiveStackBb: 91.0,
      abstractionLabel: '12-flop stratified 2-street DCFR · 100bb 3BP · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: oop3bp,
      ipRange: ip3bp,
      iterations: 360,
    },
    {
      geometryId: 'utg_vs_bb_srp_100bb',
      label: 'Cash 100bb · UTG vs BB SRP (Check / 33% / 75%)',
      potBb: 5.5,
      effectiveStackBb: 97.5,
      abstractionLabel: '12-flop stratified 2-street DCFR · 100bb UTG vs BB · 33% / 75% / All-in',
      betMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
      oopRange: ip3bp,
      ipRange: ipBbSrp,
      iterations: 360,
    },
  ];

  const geometries = [];

  for (const cfg of geometryConfigs) {
    const flops = [];
    for (const flop of CANONICAL_12_FLOPS) {
      const turnCards = pickRepresentativeTurns(flop.cards, HOLDEM_DECK);
      let oopEvSum = 0;
      let ipEvSum = 0;
      let explSum = 0;
      const actionFreqSums = new Map();
      const actionOrder = [];

      for (const tc of turnCards) {
        const res = solveTurnSubgame(
          {
            spotId: `${cfg.geometryId}-${flop.id}-${tc}`,
            turnBoard: [flop.cards[0], flop.cards[1], flop.cards[2], tc],
            potBb: cfg.potBb,
            effectiveStackBb: cfg.effectiveStackBb,
            oopRangeByCombo: cfg.oopRange,
            ipRangeByCombo: cfg.ipRange,
            turnBetMenu: cfg.betMenu,
            riverSamplingMode: 'stratified_fast',
            fastRiverTargetCount: 8,
          },
          { alpha: 1.5, beta: 0, gamma: 2, iterations: cfg.iterations },
        );
        oopEvSum += res.oopEvBb;
        ipEvSum += res.ipEvBb;
        explSum += res.exploitabilityPctPot;
        for (const a of res.turnRootActions) {
          if (!actionFreqSums.has(a.actionLabel)) {
            actionFreqSums.set(a.actionLabel, 0);
            actionOrder.push(a.actionLabel);
          }
          actionFreqSums.set(a.actionLabel, actionFreqSums.get(a.actionLabel) + a.frequency);
        }
      }

      const n = turnCards.length;
      const oopActions = actionOrder.map((label) => ({
        label,
        qFreq: Math.max(0, Math.min(255, Math.round((actionFreqSums.get(label) / n) * 255))),
      }));

      flops.push({
        flopId: flop.id,
        cards: flop.cards,
        textureTag: flop.textureTag,
        oopEvBb: Math.round((oopEvSum / n) * 100) / 100,
        ipEvBb: Math.round((ipEvSum / n) * 100) / 100,
        exploitabilityPctPot: Math.round((explSum / n) * 100) / 100,
        oopActions,
      });
    }

    geometries.push({
      geometryId: cfg.geometryId,
      label: cfg.label,
      potBb: cfg.potBb,
      effectiveStackBb: cfg.effectiveStackBb,
      abstractionLabel: cfg.abstractionLabel,
      provenanceId: 'flop-subset-12-dcfr-v1',
      flops,
    });
  }

  const bundle = {
    schemaVersion: 1,
    generatedAt: '2026-12-04T00:00:00.000Z',
    provenanceId: 'flop-subset-12-dcfr-v1',
    geometries,
  };

  const maxExpl = Math.max(
    ...geometries.flatMap((g) => g.flops.map((f) => f.exploitabilityPctPot)),
  );
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(bundle), 'utf8');
  console.log(`Wrote ${OUT_PATH} (${fs.statSync(OUT_PATH).size} bytes across ${geometries.length} geometries x ${CANONICAL_12_FLOPS.length} flops, maxExpl=${maxExpl}% pot)`);
} finally {
  if (fs.existsSync(tmpBundlePath)) fs.unlinkSync(tmpBundlePath);
}
