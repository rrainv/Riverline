#!/usr/bin/env node
/**
 * NL-F5: Copy lint gate (`npm run check:copy`).
 * Verifies narrative realizer templates and i18n catalogues contain:
 * - Zero em-dashes (—) or en-dashes (–) in user-facing copy
 * - Zero forbidden engine jargon ("GTO says", "heuristic", "ONNX") in narrative templates
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const NARRATIVE_FILES = [
  'engine/narrative/realizer.ts',
  'src/ui/kit/explanation-card/ExplanationCard.tsx',
];
const COPY_DASH_FILES = [
  'src/ui/kit/hover-card/pokerGlossary.ts',
  'src/ui/kit/hover-card/SmartHoverCard.tsx',
  'src/ui/rooms/nights/NightsRoom.tsx',
  'src/ui/rooms/learn/LearnPathView.tsx',
  'src/domain/learn/gtoConcepts.ts',
];
const LOCALE_FILES = [
  'src/i18n/locales/en.ts',
  'src/i18n/locales/ru.ts',
  'src/i18n/locales/he.ts',
];

function walkFiles(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

const errors = [];

for (const rel of NARRATIVE_FILES) {
  const full = path.join(ROOT, rel);
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    if (/[—–]/.test(line)) {
      errors.push(`${rel}:${idx + 1} contains em/en dash`);
    }
    if (/\b(GTO says|heuristic|ONNX|DCFR)\b/i.test(line)) {
      errors.push(`${rel}:${idx + 1} contains forbidden jargon in narrative copy`);
    }
  });
}

for (const rel of [...LOCALE_FILES, ...COPY_DASH_FILES]) {
  const full = path.join(ROOT, rel);
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    if (/[—–]/.test(line)) {
      errors.push(`${rel}:${idx + 1} contains em/en dash in copy string`);
    }
  });
}

// Permanent RTL centering trap guard: inset-inline-(start|end): 50% breaks with translateX(-50%) in RTL
for (const full of walkFiles(path.join(ROOT, 'src/ui'), '.css')) {
  const rel = path.relative(ROOT, full).replace(/\\/g, '/');
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (/inset-inline-(start|end):\s*50%/.test(line)) {
      errors.push(`${rel}:${idx + 1} uses inset-inline-start/end: 50% (breaks RTL centering; use left: 50%)`);
    }
  });
}

// Permanent untranslated SegmentedControl / tab option guard in rooms
for (const full of walkFiles(path.join(ROOT, 'src/ui/rooms'), '.tsx')) {
  if (full.endsWith('.test.tsx') || full.endsWith('.sheet.tsx')) continue;
  const rel = path.relative(ROOT, full).replace(/\\/g, '/');
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const m = line.match(/\{\s*value:\s*'[^']+',\s*label:\s*'([A-Z][a-z][^']{2,})'\s*\}/);
    if (m) {
      errors.push(`${rel}:${idx + 1} has untranslated option label "${m[1]}" (wrap in t() or loc())`);
    }
  });
}

// Permanent authentic Russian poker terminology guard: never translate "street" literally as "улица"
for (const full of [
  path.join(ROOT, 'src/i18n/locales/ru.ts'),
  ...walkFiles(path.join(ROOT, 'src/ui'), '.tsx'),
  ...walkFiles(path.join(ROOT, 'src/ui'), '.ts'),
]) {
  if (full.endsWith('.test.tsx') || full.endsWith('.test.ts')) continue;
  const rel = path.relative(ROOT, full).replace(/\\/g, '/');
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    if (/улиц/i.test(line)) {
      errors.push(`${rel}:${idx + 1} uses literal "улица" for poker street (use declined "стрит")`);
    }
  });
}

if (errors.length > 0) {
  console.error(`check-copy: ${errors.length} violation(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

console.log('check-copy: ok');
