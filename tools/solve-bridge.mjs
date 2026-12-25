// The Node side of the postflop sanity test: answers the app's solver commands from saved answers,
// and asks the `solve_server` example only for what has not been saved yet. Settings come from the
// environment, so the test stays skipped unless a server or a check of the saved set is asked for.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { env } from 'node:process';
import { gunzipSync, gzipSync } from 'node:zlib';

export const settings = {
  enabled: Boolean(env.SOLVE_SERVER || env.CHECK_SPOTS),
  spots: Number(env.SPOTS ?? 40),
  seeds: (env.SPOT_SEED ?? '101,202').split(',').map(Number),
  shard: Number(env.SHARD ?? 0),
  shards: Number(env.SHARDS ?? 1),
};

const DIR = env.SAVED_SPOTS ?? 'data/saved-spots';

/** What the saved answers depend on besides the question itself: the solvers and the flop network. */
function solverStamp() {
  const hash = createHash('sha256');
  const add = (path) => {
    if (!existsSync(path)) return;
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) add(full);
      else hash.update(entry.name).update(readFileSync(full));
    }
  };
  add('crates/riverline-solver/src');
  add('src-tauri/resources/models');
  for (const file of ['src-tauri/src/solver_commands.rs', 'src-tauri/src/onnx_slot.rs']) {
    hash.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  }
  return hash.digest('hex').slice(0, 16);
}

/** Five decimals is far finer than any rule looks, and halves what is kept. */
const round = (value) =>
  JSON.parse(JSON.stringify(value), (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v));

function startServer() {
  const child = spawn(env.SOLVE_SERVER, [env.SOLVE_MODEL], { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.resolve(line));
  child.on('exit', (code) => {
    for (const w of waiting.splice(0)) w.reject(new Error(`solve server exited (${code})`));
  });
  return {
    async call(command, args) {
      const line = await new Promise((resolve, reject) => {
        waiting.push({ resolve, reject });
        child.stdin.write(`${JSON.stringify({ command, args })}\n`);
      });
      const reply = JSON.parse(line);
      if (reply.error !== undefined) throw new Error(reply.error);
      return reply.ok;
    },
    stop: () => child.kill(),
  };
}

export function savedSolver() {
  mkdirSync(DIR, { recursive: true });
  const stamp = solverStamp();
  const count = { saved: 0, solved: 0, stale: 0 };
  let server = null;
  let solve = null;
  let loaded = null;

  const flush = () => {
    if (solve?.changed) writeFileSync(solve.file, gzipSync(JSON.stringify({ stamp: solve.stamp, answers: solve.answers })));
    if (solve) solve.changed = false;
  };

  const ask = async (command, args) => {
    server ??= startServer();
    if (loaded !== solve.key && command !== solve.command) {
      await server.call(solve.command, solve.args);
    }
    loaded = solve.key;
    return round(await server.call(command, args));
  };

  return {
    count,
    stamp,
    async call(command, args) {
      if (command === 'cancel_native_solve') return null;
      const isSolve = command.startsWith('solve_');
      if (isSolve) {
        flush();
        const key = createHash('sha256').update(command).update(JSON.stringify(args)).digest('hex').slice(0, 24);
        const file = join(DIR, `${key}.json.gz`);
        const kept = existsSync(file) ? JSON.parse(gunzipSync(readFileSync(file)).toString()) : null;
        // Old answers are still replayed when no server can replace them, and are counted as old.
        const use = kept && (kept.stamp === stamp || !env.SOLVE_SERVER) ? kept : null;
        if (use && use.stamp !== stamp) count.stale += 1;
        solve = { key, file, command, args, stamp: use?.stamp ?? stamp, answers: use?.answers ?? {}, changed: false };
      }
      const at = isSolve ? 'solve' : `${command}:${args.nodeId}`;
      if (at in solve.answers) {
        count.saved += 1;
        return solve.answers[at];
      }
      if (!env.SOLVE_SERVER) throw new Error(`not in the saved set: ${command} (run with SOLVE_SERVER to add it)`);
      count.solved += 1;
      const answer = await ask(command, args);
      solve.answers[at] = answer;
      solve.changed = true;
      return answer;
    },
    stop() {
      flush();
      server?.stop();
    },
  };
}

export function clearFaults() {
  if (env.FAULTS_OUT) writeFileSync(env.FAULTS_OUT, '');
}

export function keepFault(fault) {
  if (env.FAULTS_OUT) appendFileSync(env.FAULTS_OUT, `${JSON.stringify(fault)}\n`);
}
