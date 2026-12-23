// Measures the preflop fallbacks (the formula anchors) against the solved ladder, and runs the
// obvious-decision suite for each policy. Writes docs/plans/<date>-fallback-benchmark.md with --write.
//   node tools/benchmark-fallbacks.mjs [--write]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rawTextPlugin } from './raw-text-plugin.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const write = process.argv.includes('--write');
const bundle = path.join(os.tmpdir(), `riverline-bench-fallbacks-${process.pid}.mjs`);

try {
  await build({
    stdin: {
      contents: `
        export { queryMultidimensionalPreflop } from './engine/personal-strategy/preflop-interpolator.ts';
        export { hasPreflopLadder } from './engine/personal-strategy/preflop-ladder.ts';
        export { summarizeBlunders, summarizeByGroup } from './engine/quality/blunder.ts';
        export { buildPreflopObviousSuite, evaluateObviousSuite } from './engine/quality/obvious-decisions.ts';
        export { classCombos } from './engine/multiway/opponents.ts';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    plugins: [rawTextPlugin],
    format: 'esm',
    platform: 'node',
    outfile: bundle,
    logLevel: 'silent',
    loader: { '.json': 'json' },
  });
  const m = await import(pathToFileURL(bundle).href);

  const SEATS = {
    6: ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
    8: ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  };
  const DEPTHS = [30, 40, 50, 60, 100];
  const query = (tableSize, stackBb, spotClass, position, raisers, disableLadder) => ({
    tableSize, stackDepthBb: stackBb, spotClass, position, openerPosition: raisers[0] ?? null, raisers, disableLadder,
  });

  const cases = [];
  for (const tableSize of [6, 8]) {
    if (!m.hasPreflopLadder(tableSize, 'cash_norake')) continue;
    const seats = SEATS[tableSize];
    for (const stackBb of DEPTHS) {
      const spots = [];
      for (const p of seats.slice(0, -1)) spots.push(['preflop_rfi', p, [], 'rfi']);
      for (const opener of seats.slice(0, -2)) {
        for (const p of seats.slice(seats.indexOf(opener) + 1)) spots.push(['preflop_facing_open', p, [opener], 'facing_open']);
      }
      for (const [cls, position, raisers, kind] of spots) {
        const ref = m.queryMultidimensionalPreflop(query(tableSize, stackBb, cls, position, raisers, false));
        const alt = m.queryMultidimensionalPreflop(query(tableSize, stackBb, cls, position, raisers, true));
        if (!ref.available || !alt.available) continue;
        for (const hand of Object.keys(ref.frequencies)) {
          const combos = m.classCombos(hand);
          const r = ref.frequencies[hand];
          const a = alt.frequencies[hand];
          if (!r || !a) continue;
          cases.push({ weight: combos, policy: a, reference: r, group: `${kind}|${tableSize}-max|${stackBb} bb` });
        }
      }
    }
  }

  const pct = (x) => (100 * x).toFixed(1);
  const lines = [];
  const all = m.summarizeBlunders(cases);
  lines.push(`Formula anchors against solved ladder trees: ${cases.length} cases (hand class x spot), combo-weighted.`);
  lines.push(`Blunder rate (recommended action far from the solved tree): ${pct(all.farRate)}%, differs ${pct(all.differsRate)}%, close ${pct(all.closeRate)}%, mean total variation ${pct(all.meanTotalVariation)} points, top-action agreement ${pct(all.topActionAgreement)}%.`);
  lines.push('', '| Group | Cases | Blunder rate | Differs | Mean TV | Top-action agreement |', '|---|---|---|---|---|---|');
  for (const [g, s] of [...m.summarizeByGroup(cases)].sort((x, y) => y[1].farRate - x[1].farRate).slice(0, 40)) {
    lines.push(`| ${g} | ${s.cases} | ${pct(s.farRate)}% | ${pct(s.differsRate)}% | ${pct(s.meanTotalVariation)} | ${pct(s.topActionAgreement)}% |`);
  }

  const suite = m.buildPreflopObviousSuite();
  const policy = (disableLadder) => (d) => {
    const r = m.queryMultidimensionalPreflop(query(d.tableSize, d.stackBb, d.spotClass, d.position, d.raisers, disableLadder));
    const mix = r.frequencies[d.handClass];
    return r.available && mix ? mix : null;
  };
  lines.push('', `Obvious-decision suite (${suite.length} decisions):`);
  for (const [name, dis] of [['formula anchors', true], ['solved ladder', false]]) {
    const r = m.evaluateObviousSuite(suite, policy(dis));
    lines.push(`- ${name}: ${r.answered} answered, ${r.unanswered} unanswered, ${r.failures.length} failures`);
    const byRule = new Map();
    for (const f of r.failures) byRule.set(f.decision.rule, (byRule.get(f.decision.rule) ?? 0) + 1);
    for (const [rule, n] of byRule) lines.push(`  - ${rule}: ${n}`);
  }
  const out = lines.join('\n');
  console.log(out);
  if (write) {
    const date = new Date().toISOString().slice(0, 10);
    const file = path.join(ROOT, 'docs', 'plans', `${date}-fallback-benchmark.md`);
    fs.writeFileSync(file, `# Fallback benchmark (${date})\n\nProduced by \`node tools/benchmark-fallbacks.mjs --write\`. Reference: the solved ladder (${all.cases} cases). Policy under test: the formula anchors.\n\n${out}\n`, 'utf8');
    console.log(`\nWrote ${path.relative(ROOT, file)}`);
  }
} finally {
  fs.rmSync(bundle, { force: true });
}
