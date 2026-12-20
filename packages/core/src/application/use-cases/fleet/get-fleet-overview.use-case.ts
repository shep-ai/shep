/**
 * Get Fleet Overview Use Case
 *
 * Aggregates overall health status across the fleet (cruising, queued, attention,
 * failed), judges the circuit breaker live, and reports the pause and the open
 * recorded trip.
 *
 * A pure read (spec 152): it never writes settings. Recording a trip and
 * parking the queue belong to `EvaluateFleetBreakerUseCase`, the single
 * automatic writer, which runs when a run fails and on the daemon's tick — not
 * only when someone happens to look.
 *
 * Following Clean Architecture:
 * - Application layer use case
 * - Port dependencies: IFleetRepository, ISettingsRepository
 */

import { injectable, inject } from 'tsyringe';
import type { FleetOverview } from '../../../domain/generated/output.js';
import type { IFleetRepository } from '../../ports/output/repositories/fleet-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import { resolveFleetQueuePause } from '../../../domain/shared/parallel-feature-limit.js';
import {
  isBreakerTripOpen,
  resolveBreakerTrip,
  resolveCircuitBreakerSettings,
} from '../../../domain/shared/fleet-breaker.js';
import { readFleetBreakerVerdict } from './read-fleet-breaker-verdict.js';

@injectable()
export class GetFleetOverviewUseCase {
  constructor(
    @inject('IFleetRepository')
    private readonly fleetRepo: IFleetRepository,
    @inject('ISettingsRepository')
    private readonly settingsRepository: ISettingsRepository
  ) {}

  /**
   * Retrieves the fleet overview with the live breaker judgement.
   *
   * A scoped read judges only that repository's runs, so `--repo` can say "this
   * repo would trip" without a fleet-wide trip being recorded.
   *
   * @param repositoryPath Optional repository path to scope the fleet
   */
  async execute(repositoryPath?: string): Promise<FleetOverview> {
    const overview = await this.fleetRepo.getOverview(repositoryPath);

    // Read once: it answers both "is the queue parked" and "which failures has
    // the user already seen".
    const settings = await this.settingsRepository.load();

    // Reported on every path, including the disabled-breaker one: "the queue is
    // parked" is true whether the breaker put it there or the user ran
    // `shep fleet pause`, and the user needs to see it either way.
    overview.queuePaused = resolveFleetQueuePause(settings);

    // The trip the single writer (EvaluateFleetBreakerUseCase) recorded, while
    // it is still open — shown on every surface until a human acknowledges it.
    const trip = resolveBreakerTrip(settings);
    if (trip && isBreakerTripOpen(settings)) {
      overview.breakerTrip = trip;
    }

    const config = resolveCircuitBreakerSettings(settings);
    if (!config.enabled) {
      return overview;
    }

    const { verdict, consecutiveFailures } = await readFleetBreakerVerdict(
      this.fleetRepo,
      settings,
      config,
      repositoryPath
    );
    overview.consecutiveFailures = consecutiveFailures;

    if (verdict.tripped) {
      overview.circuitBreakerTripped = true;
      overview.circuitBreakerReason = verdict.reason;
    }

    return overview;
  }
}
