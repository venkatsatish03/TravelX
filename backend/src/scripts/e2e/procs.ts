import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';

const ROOT = process.cwd();
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
export const LOG_DIR = join(ROOT, 'logs', 'e2e');

const running = new Set<ChildProcess>();
let stopping = false;

function logFile(name: string): string {
  mkdirSync(LOG_DIR, { recursive: true });
  return join(LOG_DIR, `${name}.log`);
}

export const SYNTHETIC_RUNNER = 'dev/synthetic/run.ts';

function argsFor(script: string, env: NodeJS.ProcessEnv): string[] {
  return env['E2E_SYNTHETIC_PROVIDERS'] === 'true' && script.startsWith('src/') ? [SYNTHETIC_RUNNER, script] : [script];
}

function launch(name: string, script: string, env: NodeJS.ProcessEnv): ChildProcess {
  const out = createWriteStream(logFile(name), { flags: 'w' });
  const child = spawn(TSX, argsFor(script, env), { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
}

export function runOnce(name: string, script: string, env: NodeJS.ProcessEnv): Promise<void> {
  const child = launch(name, script, env);
  return new Promise((resolve, reject) => {
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}; see ${logFile(name)}`))));
  });
}

export function start(name: string, script: string, env: NodeJS.ProcessEnv): ChildProcess {
  const child = launch(name, script, env);
  child.on('exit', (code, signal) => {
    if (!stopping && code !== null && code !== 0) process.stderr.write(`${name} exited with ${code ?? signal}; see ${logFile(name)}\n`);
  });
  return child;
}

export function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

export async function waitForHttp(url: string, timeoutMs = 60000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`${url} did not come up within ${timeoutMs} ms`);
}

export async function stopAll(): Promise<void> {
  stopping = true;
  await Promise.all(
    [...running].map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null) return resolve();
          const force = setTimeout(() => child.kill('SIGKILL'), 5000);
          child.once('exit', () => {
            clearTimeout(force);
            resolve();
          });
          child.kill('SIGTERM');
        }),
    ),
  );
}

process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL');
});
