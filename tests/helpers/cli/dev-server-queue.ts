/**
 * A first-come, first-served queue for the one `next dev` a project directory
 * allows (LESSONS: "A test that passes on retry is a bug report").
 *
 * Several e2e files start `shep ui` from source in parallel worker processes.
 * Next.js holds an exclusive lock under `.next/` for as long as a dev server
 * lives, so only one can run at a time. Polling for the lock is unfair: a file
 * that restarts its server immediately after stopping it (ui.test.ts starts
 * several in a row) wins every gap, and a waiter can spend its whole startup
 * budget losing — which is how the A2A test in feat-activity.test.ts timed out.
 *
 * Each start takes a ticket (a file named by arrival time) and runs when its
 * ticket is the oldest; the ticket is returned when that server stops. A ticket
 * whose process is gone is discarded, so a crashed run cannot block the queue.
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const POLL_MS = 200;
const TIME_WIDTH = 15;

function queueDir(projectRoot: string): string {
  const key = createHash('sha256').update(projectRoot).digest('hex').slice(0, 16);
  const dir = join(tmpdir(), 'shep-e2e-next-dev', key);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The oldest ticket whose owner is still running; stale ones are removed. */
function head(dir: string): string | undefined {
  for (const name of readdirSync(dir).sort()) {
    let pid = Number.NaN;
    try {
      pid = Number(readFileSync(join(dir, name), 'utf8'));
    } catch {
      continue;
    }
    if (Number.isInteger(pid) && alive(pid)) return name;
    rmSync(join(dir, name), { force: true });
  }
  return undefined;
}

/**
 * Wait for this process's turn to run a dev server. Resolves with the release
 * function, or rejects when `deadline` passes first (the ticket is returned).
 */
export async function takeDevServerTurn(
  projectRoot: string,
  deadline: number
): Promise<() => void> {
  const dir = queueDir(projectRoot);
  const ticket = `${String(Date.now()).padStart(TIME_WIDTH, '0')}-${process.pid}-${randomUUID()}`;
  const path = join(dir, ticket);
  writeFileSync(path, String(process.pid));
  const release = () => rmSync(path, { force: true });
  while (head(dir) !== ticket) {
    if (Date.now() + POLL_MS >= deadline) {
      release();
      throw new Error('Timed out waiting for another e2e file to stop its Next.js dev server.');
    }
    await new Promise((wait) => setTimeout(wait, POLL_MS));
  }
  return release;
}
