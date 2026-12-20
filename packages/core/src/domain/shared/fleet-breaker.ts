/**
 * Fleet circuit breaker rules (spec 111, made autonomous by spec 152).
 *
 * Pure: the judgement, the policy defaults and the "is a recorded trip still
 * open" predicate. The single automatic writer (`EvaluateFleetBreakerUseCase`)
 * and the read-only overview share these, so the two can never disagree about
 * whether the fleet has tripped or why.
 *
 * Relative imports inside `domain/` carry no file extension (see LESSONS).
 */

import { FleetBreakerTrigger } from '../generated/output';
import type { FleetBreakerTrip, FleetCircuitBreakerSettings, Settings } from '../generated/output';

/** Rolling window the circuit breaker inspects, in minutes. */
export const CIRCUIT_BREAKER_WINDOW_MINUTES = 15;

/**
 * Minimum number of finished runs in the window before the rolling failure
 * rate is meaningful. Without this floor a single failure out of one run
 * reads as a 100% failure rate and trips the breaker immediately.
 */
export const CIRCUIT_BREAKER_MIN_SAMPLE_SIZE = 4;

/**
 * Circuit breaker policy.
 *
 * The thresholds are not yet user-configurable (spec 111 follow-up).
 * `autoPauseQueue` ships **on** (spec 152): the web fleet bar, `shep fleet
 * resume` and the TUI console can all release a pause, so no surface is left
 * without a way out. It is the one field a user can choose
 * (`workflow.circuitBreakerAutoPauseQueue`).
 */
export const DEFAULT_CIRCUIT_BREAKER_SETTINGS: FleetCircuitBreakerSettings = {
  enabled: true,
  consecutiveFailureThreshold: 4,
  failureRateThresholdPercent: 25,
  autoPauseQueue: true,
};

/** The two numbers the breaker judges. `rate` is absent when it was not read. */
export interface FleetBreakerMetrics {
  consecutiveFailures: number;
  rate?: { totalCompleted: number; failureRatePercent: number };
}

/** The breaker's judgement of a set of metrics. */
export interface FleetBreakerVerdict {
  tripped: boolean;
  trigger?: FleetBreakerTrigger;
  reason?: string;
}

const NOT_TRIPPED: FleetBreakerVerdict = { tripped: false };

/**
 * The breaker policy for this install: the built-in bounds above, with the one
 * field a user can choose layered over them.
 *
 * An install that has never chosen (`undefined`, NULL in the column) gets the
 * default; an explicit `false` is respected.
 */
export function resolveCircuitBreakerSettings(
  settings: Pick<Settings, 'workflow'> | null | undefined
): FleetCircuitBreakerSettings {
  const chosen = settings?.workflow?.circuitBreakerAutoPauseQueue;
  return chosen === undefined || chosen === null
    ? DEFAULT_CIRCUIT_BREAKER_SETTINGS
    : { ...DEFAULT_CIRCUIT_BREAKER_SETTINGS, autoPauseQueue: chosen };
}

/** Would the consecutive-failure count alone trip the breaker? */
export function tripsOnConsecutiveFailures(
  consecutiveFailures: number,
  policy: FleetCircuitBreakerSettings
): boolean {
  return policy.enabled && consecutiveFailures >= policy.consecutiveFailureThreshold;
}

/**
 * Judge the breaker metrics against the policy.
 *
 * The consecutive-failure threshold wins when both would trip. The rate is
 * only judged once at least {@link CIRCUIT_BREAKER_MIN_SAMPLE_SIZE} runs have
 * finished in the window.
 */
export function judgeFleetBreaker(
  metrics: FleetBreakerMetrics,
  policy: FleetCircuitBreakerSettings
): FleetBreakerVerdict {
  if (!policy.enabled) return NOT_TRIPPED;

  if (tripsOnConsecutiveFailures(metrics.consecutiveFailures, policy)) {
    return {
      tripped: true,
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
      reason: `Consecutive failure threshold reached (${metrics.consecutiveFailures}/${policy.consecutiveFailureThreshold} runs failed in the last ${CIRCUIT_BREAKER_WINDOW_MINUTES}m)`,
    };
  }

  const rate = metrics.rate;
  if (
    rate &&
    rate.totalCompleted >= CIRCUIT_BREAKER_MIN_SAMPLE_SIZE &&
    rate.failureRatePercent >= policy.failureRateThresholdPercent
  ) {
    return {
      tripped: true,
      trigger: FleetBreakerTrigger.FailureRate,
      reason: `Failure rate threshold exceeded (${rate.failureRatePercent.toFixed(0)}% > ${policy.failureRateThresholdPercent}% across ${rate.totalCompleted} runs in the last ${CIRCUIT_BREAKER_WINDOW_MINUTES}m)`,
    };
  }

  return NOT_TRIPPED;
}

function toTime(value: Date | string | undefined | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  const time = (value instanceof Date ? value : new Date(String(value))).getTime();
  return Number.isNaN(time) ? undefined : time;
}

/** The recorded trip, or undefined when there is none (or it is unreadable). */
export function resolveBreakerTrip(
  settings: Pick<Settings, 'workflow'> | null | undefined
): FleetBreakerTrip | undefined {
  const trip = settings?.workflow?.breakerTrip ?? undefined;
  if (!trip || toTime(trip.trippedAt) === undefined) return undefined;
  return trip;
}

/**
 * Is a recorded trip still open — recorded after the last acknowledgement?
 *
 * `shep fleet resume` stamps the acknowledgement, which closes the trip
 * (`trippedAt <= breakerAcknowledgedAt`) without a separate "clear" path.
 */
export function isBreakerTripOpen(
  settings: Pick<Settings, 'workflow'> | null | undefined
): boolean {
  const trip = resolveBreakerTrip(settings);
  if (!trip) return false;
  const acknowledgedAt = toTime(settings?.workflow?.breakerAcknowledgedAt);
  if (acknowledgedAt === undefined) return true;
  return (toTime(trip.trippedAt) as number) > acknowledgedAt;
}
