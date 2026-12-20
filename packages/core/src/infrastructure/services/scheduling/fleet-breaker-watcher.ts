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

/** The part of an evaluation result the announcer needs. */
export interface BreakerTick<Trip extends { trippedAt: Date | string }> {
  recorded: boolean;
  openTrip?: Trip;
}

/**
 * Wrap the evaluation so this long-lived process announces a trip that
 * ANOTHER process recorded — exactly once per trip.
 *
 * A detached feature-agent worker usually records the trip first (it judges the
 * breaker before freeing its slot), but its in-process notification reaches no
 * listener: in-app toasts and browser notifications live in the daemon /
 * `shep ui` process. Remembering the last trip seen here keeps the ticks from
 * repeating it; a process restart announces a still-open trip once more.
 */
export function announceTripsRecordedElsewhere<Trip extends { trippedAt: Date | string }>(
  evaluate: () => Promise<BreakerTick<Trip>>,
  announce: (trip: Trip) => Promise<unknown>
): () => Promise<void> {
  let lastSeen: string | undefined;
  return async () => {
    const tick = await evaluate();
    const trip = tick.openTrip;
    if (!trip) return;
    const key = new Date(trip.trippedAt).toISOString();
    if (key === lastSeen) return;
    lastSeen = key;
    // The evaluator already announced a trip it recorded itself.
    if (!tick.recorded) await announce(trip);
  };
}

/**
 * Run `next` after `first` in the same tick (spec 155: the fleet controller
 * decides right after the breaker judged the fleet, never before it). An
 * error in `next` is reported and stays out of the tick, so the breaker keeps
 * its own error reporting; an error in `first` skips `next` — the controller
 * does not act on a fleet whose breaker state is unknown.
 */
export function thenRunIsolated(
  first: () => Promise<unknown>,
  next: () => Promise<unknown>,
  onNextError: (error: unknown) => void
): () => Promise<void> {
  return async () => {
    await first();
    try {
      await next();
    } catch (error) {
      onNextError(error);
    }
  };
}
