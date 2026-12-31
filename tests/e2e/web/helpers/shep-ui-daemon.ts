/**
 * Start a separate `shep ui` for one e2e spec (spec 156), with its own
 * SHEP_HOME and environment, from the release build (`pnpm build:release`)
 * in production mode — Playwright's shared server already runs `next dev`
 * on the source tree, and Next refuses a second dev server on one directory.
 *
 * `stop()` waits for the process to exit and kills it if it will not, so no
 * daemon outlives the spec.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const CLI_ENTRY = join(ROOT, 'dist/src/presentation/cli/index.js');
const WEB_BUILD = join(ROOT, 'web/.next');
const READY_TIMEOUT_MS = 120_000;
const READY_POLL_MS = 500;
const STOP_GRACE_MS = 10_000;

export interface ShepUiDaemon {
  baseUrl: string;
  shepHome: string;
  /** Everything the daemon printed, for a failure message. */
  output(): string;
  stop(): Promise<void>;
}

function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => child.once('exit', () => done()));
}

async function waitUntilServing(baseUrl: string, child: ChildProcess, output: () => string) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`shep ui exited early:\n${output()}`);
    try {
      await fetch(baseUrl, { redirect: 'manual' });
      return;
    } catch {
      await new Promise((wait) => setTimeout(wait, READY_POLL_MS));
    }
  }
  throw new Error(`shep ui did not start within ${READY_TIMEOUT_MS} ms:\n${output()}`);
}

export async function startShepUi(options: {
  port: number;
  env: Record<string, string>;
}): Promise<ShepUiDaemon> {
  if (!existsSync(CLI_ENTRY) || !existsSync(WEB_BUILD)) {
    throw new Error('This spec runs the release build: run `pnpm build:release` first.');
  }
  const shepHome = mkdtempSync(join(tmpdir(), 'shep-e2e-ui-'));
  const baseUrl = `http://localhost:${options.port}`;
  let log = '';

  const child = spawn(
    process.execPath,
    [CLI_ENTRY, 'ui', '--port', String(options.port), '--no-open'],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        SHEP_HOME: shepHome,
        SHEP_TELEMETRY_DISABLED: '1',
        SHEP_MOCK_GATEWAY: '1',
        NODE_ENV: 'production',
        ...options.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }
  );
  child.stdout?.on('data', (chunk: Buffer) => (log += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (log += chunk.toString()));
  const output = () => log;

  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
      await exited(child);
      clearTimeout(timer);
    }
    rmSync(shepHome, { recursive: true, force: true });
  };

  try {
    await waitUntilServing(baseUrl, child, output);
  } catch (error) {
    await stop();
    throw error;
  }
  return { baseUrl, shepHome, output, stop };
}
