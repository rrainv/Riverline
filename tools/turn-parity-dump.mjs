/**
 * Dumps a TS turn->river solve (tree, river branches, priors, root average strategy)
 * so `crates/riverline-solver/examples/turnpar.rs` can replay it through `TurnSolverCore`.
 *
 * Usage: node tools/turn-parity-dump.mjs [iters=200] [mode=all_rivers|exact_isomorphic] [--wide]
 * Writes target/turn-parity/spot.txt and target/turn-parity/ts_root.txt
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rawTextPlugin } from './raw-text-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const iters = Number(args[0] ?? 200);
const mode = args[1] ?? 'all_rivers';
const wide = process.argv.includes('--wide');
const outDir = path.join(ROOT_DIR, 'target', 'turn-parity');
const tmp = path.join(os.tmpdir(), `riverline-turn-parity-${process.pid}.mjs`);

await build({
  stdin: { contents: `export * from './engine/solver/index.ts';`, resolveDir: ROOT_DIR, loader: 'ts' },
  bundle: true,
  plugins: [rawTextPlugin], format: 'esm', platform: 'node', outfile: tmp, logLevel: 'silent',
});
const S = await import(pathToFileURL(tmp).href);

const RANKS = 'AKQJT98765432';
const ALL = [];
for (let a = 0; a < 13; a += 1) for (let b = a; b < 13; b += 1) {
  if (a === b) ALL.push(RANKS[a] + RANKS[a]);
  else { ALL.push(`${RANKS[a]}${RANKS[b]}s`); ALL.push(`${RANKS[a]}${RANKS[b]}o`); }
}
const oopClasses = wide ? ALL.filter((_, i) => i % 5 !== 0) : ['QQ', 'JJ', 'AQo', 'KJs', 'T9s', '98s', 'A7s', '77'];
const ipClasses = wide ? ALL.filter((_, i) => i % 5 !== 1) : ['KK', 'AA', 'AKo', 'KQs', 'JTs', '87s', '22', 'A5s'];

const spec = {
  spotId: 'turn-parity', turnBoard: ['Ks', 'Qd', '7c', '2h'], potBb: 20, effectiveStackBb: 60,
  oopRangeByCombo: S.expandHandClassesToComboMap(oopClasses),
  ipRangeByCombo: S.expandHandClassesToComboMap(ipClasses),
  turnBetMenu: { betPcts: [0.66], raisePcts: [], raiseCap: 0, includeAllIn: true },
  riverBetMenu: { betPcts: [0.66], raisePcts: [], raiseCap: 0, includeAllIn: true },
  riverSamplingMode: mode,
};
const s = S.createTurnSolverSession(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: iters });
s.stepIterations(iters);
const bi = s.getBestResponseInput();

const L = [];
const arr = (a) => Array.from(a).join(' ');
const R = bi.turnCount;
const tc0 = new Int32Array(R).fill(-1);
const tc1 = new Int32Array(R).fill(-1);
for (const rb of bi.baseRivers) for (let j = 0; j < rb.ctx.count; j += 1) {
  tc0[rb.riverToTurnIdx[j]] = rb.ctx.card0[j];
  tc1[rb.riverToTurnIdx[j]] = rb.ctx.card1[j];
}
const nodeLine = (n) => (n.terminal
  ? `T ${n.reason === 'fold' ? 0 : 1} ${n.folder ?? 0} ${n.invest0} ${n.invest1}`
  : `D ${n.player} ${n.invest0} ${n.invest1} ${n.actions.map((a) => a.nextNodeId).join(',')}`);
L.push(`${bi.potBb} ${R} ${iters}`, arr(tc0), arr(tc1), arr(bi.oopPrior), arr(bi.ipPrior));
L.push(`${bi.turnNodes.length}`, ...bi.turnNodes.map(nodeLine));
L.push(`${bi.baseRivers.length}`);
for (const rb of bi.baseRivers) {
  L.push(`${rb.weight} ${rb.ctx.count}`, arr(rb.ctx.card0), arr(rb.ctx.card1), arr(rb.riverToTurnIdx));
  L.push(`${rb.ctx.bucketStarts.length}`, arr(rb.ctx.bucketStarts), arr(rb.ctx.bucketEnds));
}
const leaves = [...bi.branchesByLeaf.entries()];
L.push(`${leaves.length}`);
for (const [id, brs] of leaves) {
  const tn = bi.turnNodes[id];
  const rn = brs[0].riverNodes;
  L.push(`${id} ${bi.potBb + 2 * tn.invest0} ${tn.invest0} ${rn.length}`, ...rn.map(nodeLine));
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'spot.txt'), `${L.join('\n')}\n`);
fs.writeFileSync(path.join(outDir, 'ts_root.txt'), arr(bi.turnAvg.get(0)));
fs.rmSync(tmp, { force: true });
const sum = s.getSummary();
console.log(`TS ${mode}: R=${R} rivers=${bi.baseRivers.length} iters=${iters} OOP=${sum.oopEvBb.toFixed(4)} expl=${sum.exploitabilityPctPot}% pot`);
console.log('Now: cargo run --release --manifest-path crates/riverline-solver/Cargo.toml --example turnpar -- target/turn-parity/spot.txt target/turn-parity/ts_root.txt');
