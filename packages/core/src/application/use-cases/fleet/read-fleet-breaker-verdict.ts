/**
 * Read the breaker metrics and judge them — the one read path shared by the
 * automatic writer (`EvaluateFleetBreakerUseCase`) and the read-only overview,
 * so both always agree about whether the fleet has tripped and why.
 *
 * The rolling rate is only read when the consecutive count alone does not
 * already trip the breaker.
 */

import type { FleetCircuitBreakerSettings, Settings } from '../../../domain/generated/output.js';
import type { IFleetRepository } from '../../ports/output/repositories/fleet-repository.interface.js';
import {
  CIRCUIT_BREAKER_WINDOW_MINUTES,
  judgeFleetBreaker,
  tripsOnConsecutiveFailures,
  type FleetBreakerVerdict,
} from '../../../domain/shared/fleet-breaker.js';
import { resolveBreakerAcknowledgedAt } from '../../../domain/shared/parallel-feature-limit.js';

export interface FleetBreakerReading {
  verdict: FleetBreakerVerdict;
  consecutiveFailures: number;
  /** The acknowledgement the metrics were scoped to (undefined = never acknowledged). */
  acknowledgedAt: Date | undefined;
}

export async function readFleetBreakerVerdict(
  fleetRepo: IFleetRepository,
  settings: Settings | null,
  policy: FleetCircuitBreakerSettings,
  repositoryPath?: string
): Promise<FleetBreakerReading> {
  // Only runs that finished after the user last acknowledged a trip can trip
  // the breaker again; without this `shep fleet resume` could never stick while
  // the same failures are still inside the window. Omitted entirely when there
  // is no acknowledgement.
  const acknowledgedAt = resolveBreakerAcknowledgedAt(settings);
  const window = acknowledgedAt ? { since: acknowledgedAt } : undefined;

  const consecutiveFailures = await fleetRepo.getConsecutiveFailures(
    repositoryPath,
    CIRCUIT_BREAKER_WINDOW_MINUTES,
    window
  );

  if (tripsOnConsecutiveFailures(consecutiveFailures, policy)) {
    return {
      verdict: judgeFleetBreaker({ consecutiveFailures }, policy),
      consecutiveFailures,
      acknowledgedAt,
    };
  }

  const rate = await fleetRepo.getRollingFailureRate(
    repositoryPath,
    CIRCUIT_BREAKER_WINDOW_MINUTES,
    window
  );
  return {
    verdict: judgeFleetBreaker({ consecutiveFailures, rate }, policy),
    consecutiveFailures,
    acknowledgedAt,
  };
}
