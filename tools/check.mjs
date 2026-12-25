// The checks at two speeds, and the saved postflop spots. `docs/CHECKS.md` says when to run which.
//   node tools/check.mjs quick    about a minute: while working
//   node tools/check.mjs merge    about five: before merging
//   node tools/check.mjs spots    the saved postflop spots alone
// The layout and theme audits are not here: they are slow and CI runs them on every push.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { argv, env, exit } from 'node:process';

const level = argv[2];
const BUDGET_S = { quick: 60, merge: 300, spots: 120 };
if (!(level in BUDGET_S)) {
  console.error('usage: node tools/check.mjs quick|merge|spots');
  exit(2);
}

/** Runs one command, keeps quiet when it passes and prints what it said when it does not. */
function run(name, command, extra = {}) {
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(command, { shell: true, env: { ...env, ...extra } });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('close', (code) => {
      console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
      if (code !== 0) console.log(output.split('\n').slice(-60).join('\n'));
      done(code === 0);
    });
  });
}

const statics = () =>
  Promise.all(
    ['typecheck', 'lint', 'knip', 'check:raw', 'check:copy'].map((name) => run(name, `npm run --silent ${name}`)),
  );

/** Replaying is light work, so the saved spots are split over a few processes. */
function spots() {
  if (!existsSync('data/saved-spots')) {
    console.log('skip saved spots: none on this computer (docs/CHECKS.md says how to make them)');
    return Promise.resolve([true]);
  }
  const shards = 4;
  return Promise.all(
    Array.from({ length: shards }, (_, i) =>
      run(`saved spots ${i + 1}/${shards}`, 'npx vitest run src/domain/review/postflopSanity.test.ts', {
        CHECK_SPOTS: '1',
        SHARD: String(i),
        SHARDS: String(shards),
        SOLVE_SERVER: '',
      }),
    ),
  );
}

const started = Date.now();
const results = [];
if (level === 'quick') {
  results.push(...(await statics()));
  results.push(await run('tests of what changed', 'npx vitest run --changed origin/main --passWithNoTests --testTimeout=30000'));
} else if (level === 'merge') {
  results.push(...(await statics()));
  // One heavy job at a time: tests that time out because the machine is busy tell nothing.
  results.push(await run('all tests', 'npx vitest run --testTimeout=30000'));
  results.push(await run('golden', 'npm run --silent golden'));
  results.push(...(await spots()));
} else {
  results.push(...(await spots()));
}

const seconds = Math.round((Date.now() - started) / 1000);
const over = seconds > BUDGET_S[level] ? `, over its ${BUDGET_S[level]} s budget` : '';
const passed = results.every(Boolean);
console.log(`${passed ? 'passed' : 'FAILED'} in ${seconds} s${over}`);
exit(passed ? 0 : 1);
