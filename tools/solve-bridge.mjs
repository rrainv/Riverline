// The Node side of the postflop sanity test: starts the `solve_server` example and writes faults.
// Settings come from the environment, so the test stays skipped unless a server is named.
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { env } from 'node:process';

export const settings = {
  server: env.SOLVE_SERVER,
  spots: Number(env.SPOTS ?? 30),
  seed: Number(env.SPOT_SEED ?? 1),
};

export function startServer() {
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

export function clearFaults() {
  if (env.FAULTS_OUT) writeFileSync(env.FAULTS_OUT, '');
}

export function keepFault(fault) {
  if (env.FAULTS_OUT) appendFileSync(env.FAULTS_OUT, `${JSON.stringify(fault)}\n`);
}
