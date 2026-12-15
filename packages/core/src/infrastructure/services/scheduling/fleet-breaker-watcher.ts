/**
 * Fleet breaker watcher (spec 152): the daemon's safety net for the fleet
 * circuit breaker.
 *
 * The failing worker judges the breaker itself before it frees its slot; this
 * tick catches every other writer of a failed run — the liveness sweep, resume
 * claims, a spawn that failed — well inside the breaker's 15-minute window.
 * IntervalTask never starts a tick while the previous one runs.
 */

import { IntervalTask } from './interval-task.js';

export const FLEET_BREAKER_TICK_MS = 60_000;

export function createFleetBreakerWatcher(
  run: () => Promise<unknown>,
  onError: (error: unknown) => void
): IntervalTask {
  return new IntervalTask(run, FLEET_BREAKER_TICK_MS, onError);
}
