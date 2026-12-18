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
const LOCALE_FILES = [
  'src/i18n/locales/en.ts',
  'src/i18n/locales/ru.ts',
  'src/i18n/locales/he.ts',
];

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

for (const rel of LOCALE_FILES) {
  const full = path.join(ROOT, rel);
  const src = fs.readFileSync(full, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    if (/[—–]/.test(line)) {
      errors.push(`${rel}:${idx + 1} contains em/en dash in locale string`);
    }
  });
}

if (errors.length > 0) {
  console.error(`check-copy: ${errors.length} violation(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

console.log('check-copy: ok');
