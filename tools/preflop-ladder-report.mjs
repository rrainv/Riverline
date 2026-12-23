#!/usr/bin/env node
/**
 * Checks `engine/personal-strategy/data/preflop-ladder-v2.json` and reports (1) coverage, (2) the worst solved-tree
 * exploitability, (3) how each hand class sums, and (4) how much accuracy interpolating between
 * neighbouring stack depths would lose, per spot kind. (4) answers "where do we need more anchors".
 *
 *   node tools/preflop-ladder-report.mjs [path] [--check]
 *
 * `--check` exits non-zero on a structural problem or when a tree is more exploitable than 0.01 bb/hand.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv.find((a) => a.endsWith('.json')) ?? path.join(ROOT, 'engine/personal-strategy/data/preflop-ladder-v2.json');
const strict = process.argv.includes('--check');
const MAX_EXPLOITABILITY_BB = 0.01;

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const classes = data.classOrder;
const combos = classes.map((c) => (c.length === 2 ? 6 : c.endsWith('s') ? 4 : 12));
const totalCombos = combos.reduce((a, b) => a + b, 0);
const problems = [];

const STEPS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Fold, call and raise shares of every class, in 255ths, from the packed runs. */
function decode(name, packed) {
  const out = new Float64Array(3 * 169);
  let h = 0;
  for (let at = 0; at < packed.length; at += 3) {
    const [run, fold, call] = [0, 1, 2].map((k) => STEPS.indexOf(packed[at + k]));
    if (run < 0 || fold < 0 || call < 0 || fold + call > 63) {
      problems.push(`${name}: unreadable run at ${at}`);
      return out;
    }
    for (let k = 0; k <= run; k += 1, h += 1) {
      [fold, call, 63 - fold - call].forEach((v, a) => { out[a * 169 + h] = (v * 255) / 63; });
    }
  }
  if (h !== 169) problems.push(`${name}: ${h} classes`);
  return out;
}

const byKey = new Map();
let spotCount = 0;
let worst = 0;
for (const cfg of data.configs) {
  worst = Math.max(worst, cfg.exploitabilityBb);
  if (cfg.exploitabilityBb > MAX_EXPLOITABILITY_BB) {
    problems.push(`tree ${cfg.tableSize}p ${cfg.format} ${cfg.stackBb}bb exploitability ${cfg.exploitabilityBb} bb/hand`);
  }
  for (const [name, packed] of Object.entries(cfg.spots)) {
    spotCount += 1;
    const key = `${cfg.tableSize}|${cfg.format}|${name}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ stack: cfg.stackBb, actions: ['f', 'c', 'r'], bytes: decode(key, packed) });
  }
}

console.log(`${data.configs.length} trees, ${spotCount} named spots, worst exploitability ${worst.toFixed(5)} bb/hand`);

// Percentage of all combos that take the first non-fold action (a quick shape check).
function playPct(entry) {
  let total = 0;
  for (let h = 0; h < 169; h += 1) total += combos[h] * (255 - entry.bytes[h]) / 255; // action 0 is fold when present
  return (100 * total) / totalCombos;
}

// Smoothness: a first-in range cannot jump between neighbouring depths. A solver or tree fault shows up
// here even when every tree reports a tiny exploitability (it did: a forced fold once tripled the open
// range at 30 bb). Depths at or below 25 bb are skipped, where the jam option changes the tree.
const MAX_OPEN_JUMP_PCT = 15;
for (const [key, list] of byKey) {
  if (!key.includes('|rfi|')) continue;
  const deep = list.filter((e) => e.stack > 25).sort((a, b) => a.stack - b.stack);
  for (let i = 1; i < deep.length; i += 1) {
    const jump = Math.abs(playPct(deep[i]) - playPct(deep[i - 1]));
    if (jump > MAX_OPEN_JUMP_PCT) {
      problems.push(`open range jumps ${jump.toFixed(1)} points from ${deep[i - 1].stack}bb to ${deep[i].stack}bb: ${key}`);
    }
  }
}

// Interpolation error: predict depth d from its neighbours, compare combo-weighted mean abs error.
const errors = new Map();
for (const [key, list] of byKey) {
  list.sort((a, b) => a.stack - b.stack);
  for (let i = 1; i < list.length - 1; i += 1) {
    const lo = list[i - 1];
    const mid = list[i];
    const hi = list[i + 1];
    if (lo.actions.join() !== mid.actions.join() || hi.actions.join() !== mid.actions.join()) continue;
    const t = (mid.stack - lo.stack) / (hi.stack - lo.stack);
    const na = mid.actions.length;
    let err = 0;
    for (let a = 0; a < na; a += 1) {
      for (let h = 0; h < 169; h += 1) {
        const pred = lo.bytes[a * 169 + h] * (1 - t) + hi.bytes[a * 169 + h] * t;
        err += combos[h] * Math.abs(pred - mid.bytes[a * 169 + h]) / 255;
      }
    }
    err = (100 * err) / (totalCombos * na) * 1; // mean over actions, percentage points
    const bucket = `${lo.stack}-${mid.stack}-${hi.stack}`;
    const [size, fmt, kind] = key.split('|');
    const k = `${kind}`;
    if (!errors.has(k)) errors.set(k, new Map());
    const m = errors.get(k);
    if (!m.has(mid.stack)) m.set(mid.stack, []);
    m.get(mid.stack).push(err);
    void bucket; void size; void fmt;
  }
}
console.log('\nInterpolation error if a depth were missing (mean abs error in percentage points of combos, averaged over spots):');
for (const [kind, m] of errors) {
  const row = [...m.entries()].sort((a, b) => a[0] - b[0]).map(([stack, errs]) => `${stack}bb ${(errs.reduce((x, y) => x + y, 0) / errs.length).toFixed(2)}`);
  console.log(`  ${kind.padEnd(12)} ${row.join('  ')}`);
}
console.log('\nOpen frequency by depth, 6-max cash, first in (percent of combos):');
for (const key of [...byKey.keys()].filter((k) => k.startsWith('6|cash|rfi|'))) {
  const list = byKey.get(key);
  console.log(`  ${key.split('|')[3].padEnd(4)} ${list.map((e) => `${e.stack}bb ${playPct(e).toFixed(1)}`).join('  ')}`);
}
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems.slice(0, 12)) console.error(`  ${p}`);
  if (strict) process.exit(1);
} else {
  console.log('\nladder check: ok');
}
